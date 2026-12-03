import { describe, expect, it } from 'vitest'
import { Rng } from '../src/core/rng'
import { BUSES, SilentAudio, attachAudio, audioSettings, audioSinkOf, audioSystem, defaultAudioSettings, effectiveVolume, requestBgm, requestSfx, setAudioBridge, setMuted, setVolume, type AudioSettings } from '../src/audio/audio'
import {
  MemoryStorage, PrefixStorage, analyzeAudio, atlasOverlaps, createPixels, encodeWav, fillPixels, getAlpha, getPixel, hashPixels, makePlaceholder, packAtlas, pixelsEqual, setPixel, sliceSheet,
  synthAudio, validateManifest, wavInfo, type AssetManifest, type AtlasRect,
} from '../src/assets/assets'
import { createWorld, defineScene, defineSystem } from '../src/world'

describe('audio', () => {
  it('BUSES / SilentAudio 日志 / effectiveVolume', () => {
    expect(BUSES).toEqual(['master', 'sfx', 'music'])
    const s = new SilentAudio()
    s.play('jump', 'sfx')
    s.play('jump', 'sfx')
    s.play('coin', 'music')
    s.bgm('theme')
    s.bgm(null)
    s.setVolume('sfx', 0.3)
    s.mute('master', true)
    expect(s.log.map((e) => e.op)).toEqual(['play', 'play', 'play', 'bgm', 'bgm', 'volume', 'mute'])
    expect([s.plays(), s.plays('jump'), s.plays('nope')]).toEqual([3, 2, 0])
    expect(s.entries('bgm').map((e) => e.key)).toEqual(['theme', undefined])
    expect(s.entries('mute')[0]).toEqual({ op: 'mute', bus: 'master', value: true })
    s.clear()
    expect(s.log).toHaveLength(0)
    const d = defaultAudioSettings()
    expect(effectiveVolume(d, 'sfx')).toBeCloseTo(0.8, 9)
    expect(effectiveVolume(d, 'music')).toBeCloseTo(0.5, 9)
    expect(effectiveVolume(d, 'master')).toBe(1)
    expect(effectiveVolume({ volume: { master: 2, sfx: 1, music: 1 }, muted: { master: false, sfx: false, music: false } }, 'sfx')).toBe(1) // 钳位
    expect(effectiveVolume({ volume: d.volume, muted: { master: true, sfx: false, music: false } }, 'music')).toBe(0)
    expect(effectiveVolume({ volume: d.volume, muted: { master: false, sfx: true, music: false } }, 'sfx')).toBe(0)
    expect(effectiveVolume({ volume: d.volume, muted: { master: false, sfx: true, music: false } }, 'music')).toBeCloseTo(0.5, 9)
  })

  it('audioSystem：手势解锁 / 音量与静音过滤 / bgm / 计数进哈希且 restore 回退 / attachAudio 同步设置', () => {
    const sink = new SilentAudio()
    const scene = defineScene({
      name: 'audio',
      systems: [
        defineSystem('sim', 'game', (world) => {
          if (world.tick % 5 === 0) requestSfx(world, 'tick') // world.tick 在 step 内 = 已步数
          if (world.input.pressed.a) requestSfx(world, 'jump')
          if (world.input.pressed.x) requestSfx(world, 'note', 'music')
        }),
        audioSystem(),
      ],
      setup(world) {
        attachAudio(world, sink, { volume: { sfx: 0.5 } })
      },
    })
    const w = createWorldAndRun(scene, sink)
    void w
  })
})

/** 把"跑世界"的流程拆出来：方便逐步断言 */
function createWorldAndRun(scene: ReturnType<typeof defineScene>, sink: SilentAudio) {
  const w = createWorld(scene)
  const h0 = w.hash()
  // 未解锁：第 1 步（world.tick=0）请求 tick 被丢弃；之后 4 步无请求
  for (let i = 0; i < 5; i++) w.step()
  expect(w.blackboard.get('audioUnlocked')).toBe(false)
  expect([w.blackboard.get('audioPlayed'), w.blackboard.get('audioDropped')]).toEqual([0, 1])
  // 第 6 步（tick 5）按下 a：解锁 → jump 与本步的 tick 都播放（sfx 0.5 → 有效音量 0.5 > 0）
  w.setInput({ buttons: { a: true } })
  w.step()
  expect([w.blackboard.get('audioUnlocked'), w.blackboard.get('audioPlayed')]).toEqual([true, 2])
  expect([sink.plays('jump'), sink.plays('tick')]).toEqual([1, 1])
  w.setInput({ buttons: { a: false } })
  w.step()
  // bgm：解锁后立即交给 sink；重复请求不再交；null 停止
  requestBgm(w, 'theme')
  w.step()
  expect([w.blackboard.get('bgm'), sink.entries('bgm').length]).toEqual(['theme', 1])
  requestBgm(w, 'theme')
  w.step()
  expect(sink.entries('bgm').length).toBe(1)
  requestBgm(w, null)
  w.step()
  expect([w.blackboard.get('bgm'), sink.entries('bgm')[1]!.key]).toEqual([null, undefined])
  // music 总线：音量 0.5 → 播放；音量 0 → 丢弃
  w.setInput({ buttons: { x: true } })
  w.step()
  expect(sink.plays('note')).toBe(1)
  setVolume(w, 'music', 0)
  w.setInput({ buttons: { x: false } })
  w.step()
  w.setInput({ buttons: { x: true } })
  w.step()
  expect(sink.plays('note')).toBe(1)
  expect(w.blackboard.get('audioDropped')).toBe(2)
  // 静音 sfx：tick 与 jump 都丢弃；取消静音恢复
  setMuted(w, 'sfx', true)
  const before = Number(w.blackboard.get('audioDropped'))
  w.setInput({ buttons: { a: true } })
  w.step()
  expect(sink.plays('jump')).toBe(1)
  expect(Number(w.blackboard.get('audioDropped'))).toBe(before + 1)
  setMuted(w, 'sfx', false)
  w.setInput({ buttons: { a: false } })
  w.step()
  w.setInput({ buttons: { a: true } })
  w.step()
  expect(sink.plays('jump')).toBe(2)
  // master 静音：所有总线静音
  setMuted(w, 'master', true)
  w.setInput({ buttons: { a: false } })
  w.step()
  w.setInput({ buttons: { a: true } })
  w.step()
  expect(sink.plays('jump')).toBe(2)
  setMuted(w, 'master', false)
  // 设置 / 镜像
  const settings: AudioSettings = audioSettings(w)
  expect([settings.volume.sfx, settings.volume.music, settings.muted.master]).toEqual([0.5, 0, false])
  expect(w.blackboard.get('audioVolume')).toEqual(settings.volume)
  expect(w.blackboard.get('audioMuted')).toEqual(settings.muted)
  // 计数进哈希：restore 后回退，再跑同样步数 → 哈希与第一次一致
  const snap = w.snapshot()
  const hA = w.hash()
  for (let i = 0; i < 10; i++) w.step()
  const hB = w.hash()
  expect(hB).not.toBe(hA)
  const playedBefore = Number(w.blackboard.get('audioPlayed'))
  w.restore(snap)
  expect(w.blackboard.get('audioPlayed')).toBeLessThan(playedBefore)
  for (let i = 0; i < 10; i++) w.step()
  expect(w.hash()).toBe(hB)
  expect(h0).not.toBe(hA)
  // 换 sink
  const s2 = new SilentAudio()
  setAudioBridge(w, s2)
  expect(audioSinkOf(w)).toBe(s2)
  w.setInput({ buttons: { a: false } })
  w.step()
  w.setInput({ buttons: { a: true } })
  w.step()
  expect(s2.plays('jump')).toBe(1) // 之前的 a 一直按着：先松开再按才是新的 pressed 边沿
  return w
}

describe('assets', () => {
  it('validateManifest：合法 / 7 类问题', () => {
    const good: AssetManifest = {
      version: 1,
      images: [{ key: 'hero', file: 'hero.png', bytes: 120 }, { key: 'tiles/ground', file: 'tiles/ground.png' }],
      audio: [{ key: 'jump', file: 'jump.wav' }, { key: 'bgm/main', file: 'main.ogg' }],
    }
    const files = good.images.concat(good.audio).map((e) => e.file)
    expect(validateManifest(good, { files })).toEqual([])
    expect(validateManifest(good)).toEqual([]) // 不给 files → 不查存在
    expect(validateManifest({ ...good, version: 2 }).map((i) => i.kind)).toEqual([])
    const bad = validateManifest(
      {
        version: 0,
        images: [{ key: 'Bad Key', file: 'a.png' }, { key: 'hero', file: 'hero.jpg' }, { key: 'dup', file: 'd.png', bytes: -1 }],
        audio: [{ key: 'dup', file: 'd.wav' }, { key: 'ok', file: 'ok.wav' }],
      },
      { files: ['a.png', 'hero.jpg', 'd.png', 'd.wav'] },
    )
    expect(bad.map((i) => [i.kind, i.key])).toEqual([
      ['bad-version', ''],
      ['bad-key', 'Bad Key'],
      ['unknown-ext', 'hero'],
      ['bad-bytes', 'dup'],
      ['duplicate-key', 'dup'],
      ['missing-file', 'ok'],
    ])
    expect(() => validateManifest('nope')).toThrow(/object/)
    expect(validateManifest({ version: 1, images: 'x', audio: [] }).map((i) => i.message)).toEqual(['images 必须是数组'])
    expect(validateManifest({ version: 1.5, images: [], audio: [] })[0]!.kind).toBe('bad-version')
  })

  it('PixelBuffer：填充 / 读写 / 越界 / 哈希 / 相等', () => {
    const a = createPixels(2, 2, 0xff0000)
    expect([a.w, a.h, a.data.length]).toEqual([2, 2, 16])
    expect([getPixel(a, 0, 0), getPixel(a, 1, 1), getAlpha(a, 0, 0)]).toEqual([0xff0000, 0xff0000, 255])
    setPixel(a, 1, 1, 0x00ff00, 128)
    expect([getPixel(a, 1, 1), getAlpha(a, 1, 1)]).toEqual([0x00ff00, 128])
    setPixel(a, 5, 5, 0xffffff) // 越界忽略
    expect([getPixel(a, 5, 5), getPixel(a, -1, 0), getAlpha(a, 0, 2)]).toEqual([0, 0, 0])
    const h1 = hashPixels(a)
    expect(h1).toMatch(/^[0-9a-f]{8}$/)
    const b = createPixels(2, 2, 0xff0000)
    setPixel(b, 1, 1, 0x00ff00, 128)
    expect(hashPixels(b)).toBe(h1)
    expect(pixelsEqual(a, b)).toBe(true)
    setPixel(b, 0, 0, 0xff0001)
    expect(hashPixels(b)).not.toBe(h1)
    expect(pixelsEqual(a, b)).toBe(false)
    expect(pixelsEqual(a, createPixels(1, 1))).toBe(false)
    fillPixels(b, 0x0000ff)
    expect(getPixel(b, 1, 1)).toBe(0x0000ff)
    expect(() => createPixels(0, 1)).toThrow(/bad pixel size/)
  })

  it('makePlaceholder：checker 棋盘 / noise 同 seed 同哈希 / sprite 透明外圈', () => {
    const checker = makePlaceholder({ w: 4, h: 4, kind: 'checker', colors: [0x000000, 0xffffff], cell: 2 }, new Rng(1))
    expect([getPixel(checker, 0, 0), getPixel(checker, 2, 0), getPixel(checker, 0, 2), getPixel(checker, 2, 2), getPixel(checker, 1, 3)]).toEqual([0x000000, 0xffffff, 0xffffff, 0x000000, 0xffffff])
    const n1 = makePlaceholder({ w: 16, h: 16, kind: 'noise', colors: [0x111111, 0x222222] }, new Rng(7))
    const n2 = makePlaceholder({ w: 16, h: 16, kind: 'noise', colors: [0x111111, 0x222222] }, new Rng(7))
    const n3 = makePlaceholder({ w: 16, h: 16, kind: 'noise', colors: [0x111111, 0x222222] }, new Rng(8))
    expect(hashPixels(n1)).toBe(hashPixels(n2))
    expect(hashPixels(n1)).not.toBe(hashPixels(n3))
    const sprite = makePlaceholder({ w: 9, h: 9, kind: 'sprite', colors: [0x60a5fa, 0x1e3a8a] }, new Rng(1))
    expect([getPixel(sprite, 4, 4), getAlpha(sprite, 0, 0), getPixel(sprite, 4, 0), getAlpha(sprite, 4, 0)]).toEqual([0x60a5fa, 0, 0x1e3a8a, 255])
  })

  it('sliceSheet：网格切片（margin / spacing）与源像素一致', () => {
    // 4 列 × 2 行、帧 2×2、margin 1、spacing 1 → 13×7
    const sheet = createPixels(13, 7, 0x000000)
    for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) setPixel(sheet, 1 + c * 3, 1 + r * 3, 0x100000 + (r * 4 + c))
    const frames = sliceSheet(sheet, 2, 2, { margin: 1, spacing: 1 })
    expect(frames).toHaveLength(8) // cols = floor((13-2+1)/3) = 4，rows = floor((7-2+1)/3) = 2
    for (let i = 0; i < 8; i++) expect(getPixel(frames[i]!, 0, 0), String(i)).toBe(0x100000 + i)
    expect(sliceSheet(sheet, 2, 2)).toHaveLength(Math.floor(13 / 2) * Math.floor(7 / 2)) // 无 margin / spacing：6 × 3
    expect(sliceSheet(sheet, 20, 2)).toHaveLength(0)
    const again = sliceSheet(sheet, 2, 2, { margin: 1, spacing: 1 })
    expect(frames.map(hashPixels)).toEqual(again.map(hashPixels))
    expect(frames[0]!.w).toBe(2)
    expect(getPixel(frames[0]!, 0, 0)).toBe(0x100000)
    expect(() => sliceSheet(sheet, 0, 2)).toThrow(/frame/)
  })

  it('packAtlas：货架打包无重叠、不越界、overflow；atlasOverlaps', () => {
    const items = [
      { key: 'big', w: 64, h: 64 },
      { key: 'a', w: 16, h: 16 },
      { key: 'b', w: 16, h: 16 },
      { key: 'c', w: 32, h: 8 },
      { key: 'wide', w: 100, h: 20 },
      { key: 'huge', w: 300, h: 10 },
    ]
    const atlas = packAtlas(items, { maxW: 128, maxH: 128 })
    expect(atlas.overflow).toEqual(['huge'])
    expect(atlas.rects.map((r) => r.key)).toEqual(['a', 'b', 'big', 'c', 'wide']) // 码元序
    expect(atlasOverlaps(atlas.rects)).toEqual([])
    for (const r of atlas.rects) {
      expect(r.x >= 1 && r.y >= 1 && r.x + r.w <= 127 && r.y + r.h <= 127, r.key).toBe(true)
    }
    expect(atlas.w).toBeLessThanOrEqual(128)
    expect(atlas.h).toBeLessThanOrEqual(128)
    expect(atlas.h).toBeGreaterThan(0)
    // 确定性：同输入同输出
    expect(packAtlas(items, { maxW: 128, maxH: 128 })).toEqual(atlas)
    // 高度不够 → overflow
    const tall = Array.from({ length: 6 }, (_, i) => ({ key: `t${i}`, w: 100, h: 50 }))
    expect(packAtlas(tall, { maxW: 128, maxH: 128 }).overflow).toEqual(['t2', 't3', 't4', 't5'])
    const rects: AtlasRect[] = [
      { key: 'p', x: 0, y: 0, w: 10, h: 10 },
      { key: 'q', x: 10, y: 0, w: 10, h: 10 }, // 相邻不重叠
      { key: 'r', x: 5, y: 5, w: 10, h: 10 },
    ]
    expect(atlasOverlaps(rects)).toEqual([
      ['p', 'r'],
      ['q', 'r'],
    ])
    expect(packAtlas([])).toEqual({ w: 0, h: 0, rects: [], overflow: [] })
  })

  it('synthAudio / analyzeAudio / encodeWav / wavInfo', () => {
    const sine = synthAudio({ seconds: 0.5, kind: 'sine', freq: 440, sampleRate: 8000 })
    expect(sine.length).toBe(4000)
    const an = analyzeAudio(sine, 8000)
    expect([an.samples, an.seconds, an.clipped]).toEqual([4000, 0.5, 0])
    expect(an.peak).toBeLessThanOrEqual(0.8)
    expect(an.peak).toBeGreaterThan(0.7)
    expect(an.rms).toBeGreaterThan(0)
    const sq = synthAudio({ seconds: 0.1, kind: 'square', freq: 100, sampleRate: 8000, volume: 1 })
    expect(analyzeAudio(sq, 8000).peak).toBe(1)
    expect(analyzeAudio(sq, 8000).clipped).toBeGreaterThan(0) // volume 1 → 削波计数
const saw = synthAudio({ seconds: 0.1, kind: 'saw', freq: 100, sampleRate: 8000 })
    expect(saw[0]).toBe(0) // 从 0 开始线性上升（无 DC 突跳）
    expect(saw[1]!).toBeCloseTo(0.8 * (2 * 0.5125 - 1), 3) // t = 1/8000：相位 (100/8000 + 0.5) % 1 = 0.5125
    expect(() => synthAudio({ seconds: 0.1, kind: 'noise', freq: 0 })).toThrow(/rng/)
    const n1 = synthAudio({ seconds: 0.05, kind: 'noise', freq: 0, sampleRate: 8000 }, new Rng(3))
    const n2 = synthAudio({ seconds: 0.05, kind: 'noise', freq: 0, sampleRate: 8000 }, new Rng(3))
    expect(Array.from(n1)).toEqual(Array.from(n2))
    expect(synthAudio({ seconds: 0, kind: 'sine', freq: 1, sampleRate: 8000 }).length).toBe(0)
    const wav = encodeWav(sine, 8000)
    expect(wav.length).toBe(44 + 8000)
    expect(String.fromCharCode(...wav.slice(0, 4), ...wav.slice(8, 12))).toBe('RIFFWAVE')
    expect(wavInfo(wav)).toEqual({ sampleRate: 8000, channels: 1, bits: 16, dataBytes: 8000 })
    expect(() => wavInfo(new Uint8Array(10))).toThrow(/RIFF/)
    expect(() => wavInfo(new Uint8Array(44))).toThrow(/RIFF/)
  })

  it('MemoryStorage / PrefixStorage', () => {
    const m = new MemoryStorage()
    expect(m.get('a')).toBeNull()
    m.set('a', '1')
    m.set('b', '2')
    expect([m.get('a'), m.keys(), m.size]).toEqual(['1', ['a', 'b'], 2])
    m.remove('a')
    expect([m.get('a'), m.keys(), m.size]).toEqual([null, ['b'], 1])
    m.clear()
    expect(m.size).toBe(0)
    const inner = new MemoryStorage()
    const sa = new PrefixStorage(inner, 'slot-a/')
    const sb = new PrefixStorage(inner, 'slot-b/')
    sa.set('score', '10')
    sb.set('score', '99')
    expect([sa.get('score'), sb.get('score'), inner.keys()]).toEqual(['10', '99', ['slot-a/score', 'slot-b/score']])
    expect([sa.keys(), sb.keys()]).toEqual([['score'], ['score']])
    sa.remove('score')
    expect([sa.keys(), sb.get('score')]).toEqual([[], '99'])
    const noKeys = new PrefixStorage({ get: () => null, set: () => {}, remove: () => {} }, 'x:')
    expect(noKeys.keys()).toEqual([])
  })
})
