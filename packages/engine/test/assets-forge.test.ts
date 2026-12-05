import { describe, expect, it } from 'vitest'
import { Rng } from '../src/core/rng'
import {
  AUDIO_BUDGETS, AUDIO_GENERATORS, FORGE_GENERATORS, analyzeAudio, atlasOverlaps, checkAudioBudget, checkForgeManifest, checkImageBudget, composeAtlas, contactSheet, crc32, decodePng, decodeWav,
  deflateZlib, diffManifests, encodePng, encodeWav, fillPixels, filterLowpass, hashBytes, hashPixels, inflateZlib, makeSheet, mixAudio, normalizeAudio, packAtlas, pixelsEqual, probeImage, runForge,
  setPixel, sheetDiff, synthAudio, synthMelody, validateForgeSpec, waveformImage, wavInfo,
  type AudioAssetSpec, type ForgeSpec, type ImageAssetSpec, type PixelBuffer,
} from '../src/assets'

const noiseImage = (w: number, h: number, seed: number): PixelBuffer => {
  const rng = new Rng(seed)
  const buf = { w, h, data: new Uint8ClampedArray(w * h * 4) }
  for (let i = 0; i < buf.data.length; i++) buf.data[i] = rng.int(0, 255)
  return buf
}
const opaque = (w: number, h: number, color: number): PixelBuffer => {
  const buf = { w, h, data: new Uint8ClampedArray(w * h * 4) }
  fillPixels(buf, color)
  return buf
}
const px = (buf: PixelBuffer, x: number, y: number): number => ((buf.data[(y * buf.w + x) * 4]! << 16) | (buf.data[(y * buf.w + x) * 4 + 1]! << 8) | buf.data[(y * buf.w + x) * 4 + 2]!) >>> 0
const rd32 = (b: Uint8Array, o: number): number => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0

describe('png codec', () => {
  it('crc32 已知值；encode → decode 逐像素往返（纯色 / 棋盘 / 噪点 / 精灵表 / 1×1）', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
    const sheet = FORGE_GENERATORS['frames']!({ spec: { key: 'f', file: 'f.png', generator: 'frames', w: 16, h: 16, frames: 6 }, rng: new Rng(1) })
    const images = [
      opaque(64, 64, 0x3366ff),
      FORGE_GENERATORS['placeholder']!({ spec: { key: 'c', file: 'c.png', generator: 'placeholder', w: 24, h: 24, params: { kind: 'checker', colors: [0x1e3a8a, 0x60a5fa], cell: 4 } }, rng: new Rng(1) }),
      noiseImage(40, 30, 7),
      sheet,
      { w: 1, h: 1, data: new Uint8ClampedArray([200, 100, 50, 128]) },
    ]
    for (const img of images) {
      const png = encodePng(img)
      expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      expect(String.fromCharCode(png[12]!, png[13]!, png[14]!, png[15]!)).toBe('IHDR')
      expect([rd32(png, 16), rd32(png, 20), png[24], png[25]]).toEqual([img.w, img.h, 8, 6])
      expect(String.fromCharCode(png[png.length - 8]!, png[png.length - 7]!, png[png.length - 6]!, png[png.length - 5]!)).toBe('IEND')
      expect(rd32(png, 33)).toBe(png.length - 57) // IDAT 数据长度 = 总长 − 签名(8) − IHDR(25) − IDAT 头尾(12) − IEND(12)
      const back = decodePng(png)
      expect(pixelsEqual(back, img)).toBe(true)
      expect(hashPixels(back)).toBe(hashPixels(img))
    }
  })

  it('真的在压缩：64×64 纯色 PNG 远小于原始 16 KB；噪点图更大但合法', () => {
    const a = encodePng(opaque(64, 64, 0x3366ff)).length
    const b = encodePng(noiseImage(64, 64, 3)).length
    expect(a).toBeLessThan(2048)
    expect(b).toBeGreaterThan(a)
    expect(b).toBeLessThan(20000)
  })

  it('损坏 → 抛错：CRC、截断、签名', () => {
    const png = encodePng(noiseImage(8, 8, 1))
    const bad = png.slice()
    bad[60] = (bad[60]! + 1) & 0xff
    expect(() => decodePng(bad)).toThrow(/bad CRC/)
    expect(() => decodePng(png.subarray(0, png.length - 20))).toThrow()
    const sig = png.slice()
    sig[1] = 0
    expect(() => decodePng(sig)).toThrow(/signature/)
    expect(() => decodePng(new Uint8Array(3))).toThrow(/signature/)
  })

  it('zlib：stored / fixed 块都能解；任意字节 round-trip', () => {
    const rng = new Rng(9)
    const bytes = new Uint8Array(5000)
    for (let i = 0; i < bytes.length; i++) bytes[i] = i % 7 === 0 ? rng.int(0, 255) : i & 0xff
    const z = deflateZlib(bytes)
    expect([z[0], ((z[0]! << 8) | z[1]!) % 31]).toEqual([0x78, 0])
    expect(inflateZlib(z)).toEqual(bytes)
    expect(inflateZlib(deflateZlib(new Uint8Array(0))).length).toBe(0)
    expect([...inflateZlib(deflateZlib(new Uint8Array([0xab, 0xcd])))]).toEqual([0xab, 0xcd])
    // 手工 stored 块：0x78 0x01 | BFINAL=1 BTYPE=00 | LEN / NLEN | 原始字节 | adler32
    const raw = new TextEncoder().encode('hello stored block')
    let a = 1
    let b = 0
    for (const x of raw) {
      a = (a + x) % 65521
      b = (b + a) % 65521
    }
    const stored = new Uint8Array(7 + raw.length + 4)
    stored[0] = 0x78
    stored[1] = 0x01
    stored[2] = 0x01
    stored[3] = raw.length & 0xff
    stored[4] = raw.length >> 8
    stored[5] = (raw.length ^ 0xffff) & 0xff
    stored[6] = (raw.length ^ 0xffff) >> 8
    stored.set(raw, 7)
    new DataView(stored.buffer).setUint32(7 + raw.length, ((b << 16) | a) >>> 0)
    expect(new TextDecoder().decode(inflateZlib(stored))).toBe('hello stored block')
    stored[6] = 0
    expect(() => inflateZlib(stored)).toThrow(/stored block length/)
    expect(() => inflateZlib(new Uint8Array([0x78, 0x02, 0]))).toThrow(/zlib header/)
    expect(() => inflateZlib(new Uint8Array([0x78, 0x01, 0x07, 0]))).toThrow(/block type 3/)
  })
})

describe('image probe / budget / contact sheet / sheet diff', () => {
  const twoFrames = (same: boolean): PixelBuffer => {
    const buf = { w: 8, h: 4, data: new Uint8ClampedArray(128) }
    for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) setPixel(buf, x, y, x < 4 || same ? 0xff0000 : 0x0000ff)
    return buf
  }

  it('probeImage：透明占比 / 调色板 / 帧差 / 包围盒', () => {
    const p = probeImage(opaque(4, 4, 0x123456))
    expect([p.w, p.h, p.alphaRatio, p.paletteSize, p.frameDiffs, p.bbox]).toEqual([4, 4, 0, 1, [], { x: 0, y: 0, w: 4, h: 4 }])
    expect(probeImage(twoFrames(false), { frameW: 4 }).frameDiffs).toEqual([1])
    expect(probeImage(twoFrames(true), { frameW: 4 }).frameDiffs).toEqual([0])
    expect(probeImage(twoFrames(false)).frameDiffs).toEqual([]) // 没给 frameW
    expect(probeImage(twoFrames(false), { frameW: 3 }).frameDiffs).toEqual([]) // 不整除
    const sprite = { w: 8, h: 8, data: new Uint8ClampedArray(256) }
    setPixel(sprite, 3, 2, 0xffffff)
    setPixel(sprite, 5, 4, 0xffffff, 200)
    setPixel(sprite, 7, 7, 0xffffff, 100) // alpha < 128 算透明
    const s = probeImage(sprite)
    expect([s.alphaRatio, s.paletteSize, s.bbox]).toEqual([62 / 64, 4, { x: 3, y: 2, w: 3, h: 3 }]) // 调色板按 RGBA 计：透明 + 三个不同 alpha 的白
    expect(probeImage({ w: 2, h: 2, data: new Uint8ClampedArray(16) }).bbox).toBeNull()
  })

  it('checkImageBudget：默认阈值、铺满型声明、调色板 / 字节上限', () => {
    const p = probeImage(opaque(4, 4, 0x123456))
    expect(checkImageBudget(p)).toEqual([expect.stringContaining('alphaRatio 0.000 < 0.1')])
    expect(checkImageBudget(p, { alphaMin: 0 })).toEqual([])
    expect(checkImageBudget(p, { alphaMin: 0, paletteMax: 0, maxBytes: 9 }, 10)).toEqual(['paletteSize 1 > 0', 'png 10 B > maxBytes 9'])
    expect(checkImageBudget(p, { alphaMin: 0, maxBytes: 10 }, 10)).toEqual([])
    expect(checkImageBudget(p, { alphaMin: 0, maxBytes: 9 })).toEqual([]) // 不给 bytes 不查
    expect(checkImageBudget(probeImage(twoFrames(true), { frameW: 4 }), { alphaMin: 0 }).map((s) => s.slice(0, 14))).toEqual(['frameDiffs[0] '])
    expect(checkImageBudget(probeImage(twoFrames(true), { frameW: 4 }), { alphaMin: 0, frameDiffMin: 0 })).toEqual([])
    expect(checkImageBudget(probeImage({ w: 4, h: 4, data: new Uint8ClampedArray(64) }))).toEqual([expect.stringContaining('alphaRatio 1.000 > 0.9')])
  })

  it('contactSheet：尺寸公式、棋盘底、放大像素、序号、超 1100 抛错', () => {
    const frames = [opaque(4, 4, 0xff0000), opaque(4, 4, 0x00ff00), opaque(4, 4, 0x0000ff), opaque(4, 4, 0xffffff)]
    const sheet = contactSheet(frames, { scale: 3, cols: 2 })
    // cell = 4×3 + 1 = 13 宽；高 12 + 10（序号）+ 1 = 23 → W = 2×13 + 4 − 1 = 29，H = 2×23 + 4 − 1 = 49
    expect([sheet.w, sheet.h]).toEqual([29, 49])
    expect(px(sheet, 0, 0)).toBe(0xa0a0a0) // 棋盘底
    expect(px(sheet, 2 + 4, 2 + 8)).toBe(0xff0000) // 第 0 格：红
    expect(px(sheet, 2 + 13 + 4, 2 + 8)).toBe(0x00ff00)
    expect(px(sheet, 2 + 4, 2 + 23 + 8)).toBe(0x0000ff) // 第二行
    expect(px(sheet, 2 + 2, 2 + 12 + 1)).toBe(0x141414) // 序号 "0" 画在图像下方的带里
    expect(px(sheet, 2 + 1, 2 + 12 + 1)).toBe(0xc8c8c8) // 带的其余部分是棋盘底
    expect(contactSheet(frames, { scale: 3, cols: 2, labels: false }).h).toBe(29)
    expect(() => contactSheet([opaque(300, 10, 0)], { scale: 4 })).toThrow(/超 1100px/)
    expect(() => contactSheet([], {})).toThrow(/no images/)
  })

  it('sheetDiff：旧帧逐像素不变 → allIdentical；改了第 2 帧 → perFrame[1] > 0；尺寸不合法抛错', () => {
    const old = FORGE_GENERATORS['frames']!({ spec: { key: 'f', file: 'f.png', generator: 'frames', w: 8, h: 8, frames: 3 }, rng: new Rng(1) })
    const next = FORGE_GENERATORS['frames']!({ spec: { key: 'f', file: 'f.png', generator: 'frames', w: 8, h: 8, frames: 5 }, rng: new Rng(1) })
    expect(sheetDiff(old, next, { frameW: 8, frames: 3 })).toEqual({ perFrame: [0, 0, 0], allIdentical: true })
    setPixel(next, 9, 1, 0xffffff) // 第 1 帧
    const d = sheetDiff(old, next, { frameW: 8, frames: 3 })
    expect(d.allIdentical).toBe(false)
    expect(d.perFrame).toEqual([0, 1 / 64, 0])
    expect(() => sheetDiff(old, { w: 8, h: 9, data: new Uint8ClampedArray(288) }, { frameW: 8, frames: 1 })).toThrow(/高度不一致/)
    expect(() => sheetDiff(old, next, { frameW: 8, frames: 9 })).toThrow(/不足/)
    expect(() => sheetDiff(old, next, { frameW: 0, frames: 1 })).toThrow(/must be > 0/)
  })

  it('composeAtlas：按打包矩形合成；留白透明；缺源抛错', () => {
    const atlas = packAtlas([{ key: 'a', w: 4, h: 4 }, { key: 'b', w: 4, h: 4 }], { maxW: 16, maxH: 16, padding: 1 })
    const out = composeAtlas(new Map([['a', opaque(4, 4, 0xff0000)], ['b', opaque(4, 4, 0x00ff00)]]), atlas)
    expect([out.w, out.h, atlasOverlaps(atlas.rects)]).toEqual([10, 5, []])
    expect(px(out, 1, 1)).toBe(0xff0000) // a 在 (1,1)：四周有 padding
    expect(px(out, 6, 1)).toBe(0x00ff00)
    expect(out.data[3]).toBe(0)
    expect(() => composeAtlas(new Map([['a', opaque(4, 4, 0)]]), atlas)).toThrow(/missing source b/)
  })
})

describe('audio forge', () => {
  it('synthMelody：首尾包络归零、滑频、频率吸附、triangle、noise 需要 rng', () => {
    const sr = 22050
    const sine = synthMelody([{ freq: 440, seconds: 0.5, kind: 'sine', volume: 0.8 }], { sampleRate: sr })
    expect(sine.length).toBe(Math.round(0.5 * sr))
    expect(sine[0]).toBe(0)
    expect(Math.abs(sine[sine.length - 1]!)).toBeLessThan(0.01)
    for (let i = 1000; i < 2000; i++) expect(Math.abs(sine[i]! - 0.8 * Math.sin((2 * Math.PI * 440 * i) / sr))).toBeLessThan(1e-6)
    const ref = synthAudio({ kind: 'sine', freq: 440, seconds: 0.5, sampleRate: sr, decay: 0 })
    expect(Math.abs(ref[1500]! - sine[1500]!)).toBeLessThan(1e-6)
    const quarter = Math.round((0.25 / 220) * sr)
    expect(Math.abs(synthMelody([{ freq: 220, seconds: 0.1, kind: 'triangle' }], { sampleRate: sr, attack: 0, release: 0 })[quarter]! - 0.8)).toBeLessThan(0.05) // 默认音量 0.8
    expect(synthAudio({ kind: 'triangle', freq: 220, seconds: 0.1, sampleRate: sr, decay: 0 })[quarter]).toBeGreaterThan(0.75)
    const slide = synthMelody([{ freq: 100, slideTo: 1000, seconds: 0.3, kind: 'sine', volume: 0.5 }], { sampleRate: sr })
    const crossings = (t0: number, t1: number): number => {
      let c = 0
      for (let i = Math.round(t0 * sr); i < Math.round(t1 * sr); i++) if (slide[i - 1]! < 0 && slide[i]! >= 0) c++
      return c
    }
    expect(crossings(0.01, 0.03)).toBeLessThan(6) // 开头 ≈ 130–190 Hz
    expect(crossings(0.2, 0.22)).toBeGreaterThanOrEqual(10) // 末尾 ≈ 700–760 Hz
    // 频率吸附：循环 1 s → 441.3 Hz 吸到 441；循环 0.5 s → 440.6 吸到 440
    const snap1 = synthMelody([{ freq: 441.3, seconds: 1, kind: 'sine' }], { sampleRate: sr, loopSeconds: 1, attack: 0, release: 0 })
    const snap2 = synthMelody([{ freq: 440.6, seconds: 0.5, kind: 'sine' }], { sampleRate: sr, loopSeconds: 0.5, attack: 0, release: 0 })
    for (let i = 100; i < 110; i++) {
      expect(Math.abs(snap1[i]! - 0.8 * Math.sin((2 * Math.PI * 441 * i) / sr))).toBeLessThan(1e-6)
      expect(Math.abs(snap2[i]! - 0.8 * Math.sin((2 * Math.PI * 440 * i) / sr))).toBeLessThan(1e-6)
    }
    // loopSeconds 比音符总长长 → 补静音；比总长短 → 截断
    expect(synthMelody([{ freq: 440, seconds: 0.2, kind: 'sine' }], { sampleRate: sr, loopSeconds: 0.5 }).length).toBe(Math.round(0.5 * sr))
    expect(synthMelody([{ freq: 440, seconds: 0.2, kind: 'sine' }, { freq: 880, seconds: 0.2, kind: 'sine' }], { sampleRate: sr, loopSeconds: 0.3 }).length).toBe(Math.round(0.3 * sr))
    expect(() => synthMelody([{ freq: 0, seconds: 0.1, kind: 'noise' }], { sampleRate: sr })).toThrow(/need rng/)
    expect(() => synthMelody([], { sampleRate: sr, loopSeconds: 0 })).toThrow(/loopSeconds/)
    expect(synthMelody([], { sampleRate: sr }).length).toBe(1)
  })

  it('mix / normalize / lowpass / decodeWav / analyzeAudio 新字段', () => {
    expect([...mixAudio([Float32Array.from([0.5, -0.5, 0.25]), Float32Array.from([1, 1])], [0.5, 0.25])]).toEqual([0.5, 0, 0.125])
    expect(mixAudio([]).length).toBe(0)
    expect([...normalizeAudio([0.1, -0.4, 0.2])].map((v) => v.toFixed(3))).toEqual(['0.200', '-0.800', '0.400'])
    expect([...normalizeAudio([0, 0], 0.5)]).toEqual([0, 0])
    expect([...filterLowpass([1, 1, 1, 1], 0.5)].map((v) => v.toFixed(4))).toEqual(['0.5000', '0.7500', '0.8750', '0.9375'])
    expect([...filterLowpass([1, 0], 5)]).toEqual([1, 0])
    const sr = 8000
    const sine = synthAudio({ kind: 'sine', freq: 440, seconds: 0.1, sampleRate: sr, decay: 0, volume: 0.9 })
    const wav = encodeWav(sine, sr)
    const dec = decodeWav(wav)
    expect(dec.info).toEqual({ ...wavInfo(wav), dataBytes: sine.length * 2 })
    expect(dec.data.length).toBe(sine.length * 2)
    for (let i = 0; i < sine.length; i++) expect(Math.abs(dec.samples[i]! - sine[i]!)).toBeLessThan(2 / 32768) // 正半轴按 32767 量化：误差 < 1.6 LSB
    expect(hashBytes(dec.data)).toBe(hashBytes(wav.subarray(44)))
    // 带额外 LIST 块的 WAV 也能按块遍历找到 data
    const extra = new Uint8Array(54 + sine.length * 2)
    extra.set(wav.subarray(0, 36), 0)
    extra.set(new TextEncoder().encode('LIST'), 36)
    new DataView(extra.buffer).setUint32(40, 2, true)
    extra.set(wav.subarray(36), 46)
    expect(decodeWav(extra).samples.length).toBe(sine.length)
    expect(() => decodeWav(new Uint8Array(8))).toThrow(/RIFF/)
    const bad = wav.slice()
    bad[34] = 8
    expect(() => decodeWav(bad)).toThrow(/16-bit/)
    const nodata = wav.slice()
    nodata.set(new TextEncoder().encode('junk'), 36)
    expect(() => decodeWav(nodata)).toThrow(/no data/)
    const an = analyzeAudio([0.5, 0.5, -0.5, 0.5], 1)
    expect([an.samples, an.seconds, an.peak, an.clipped, an.silenceRatio, an.loopSeamJump]).toEqual([4, 4, 0.5, 0, 0, 0])
    expect(an.rmsDb).toBeCloseTo(20 * Math.log10(0.5), 9)
    expect(analyzeAudio([1, 0.0001, -0.9, 0.3], 2)).toMatchObject({ clipped: 1, silenceRatio: 0.25, loopSeamJump: 0.7, seconds: 2 })
    expect(analyzeAudio([], 1).rmsDb).toBe(-Infinity)
    expect(analyzeAudio([0.7], 1).loopSeamJump).toBe(0)
  })

  it('预算表：内置配方全部通过各自的预算；违规样本被拒', () => {
    const sr = 22050
    const spec = (key: string, seconds: number, loop = false): AudioAssetSpec => ({ key, file: `${key}.wav`, generator: key, seconds, loop })
    const gens: Array<[string, number, boolean]> = [
      ['jump', 0.15, false],
      ['pickup', 0.2, false],
      ['explosion', 0.4, false],
      ['hurt', 0.25, false],
      ['bgm', 4, true],
    ]
    for (const [key, seconds, loop] of gens) {
      const samples = AUDIO_GENERATORS[key]!({ spec: spec(key, seconds, loop), rng: new Rng(1), sampleRate: sr })
      const a = analyzeAudio(samples, sr)
      expect(checkAudioBudget(a, { ...(loop ? AUDIO_BUDGETS.bgm : AUDIO_BUDGETS.sfx), seconds }, samples.length * 2 + 44), key).toEqual([])
    }
    const theme = AUDIO_GENERATORS['bgm']!({ spec: spec('bgm', 4, true), rng: new Rng(1), sampleRate: sr })
    const ta = analyzeAudio(theme, sr)
    expect(ta.loopSeamJump).toBeLessThan(0.02)
    expect(ta.peak).toBeCloseTo(0.7, 6)
    expect(hashBytes(AUDIO_GENERATORS['bgm']!({ spec: spec('bgm', 4, true), rng: new Rng(1), sampleRate: sr }))).toBe(hashBytes(theme)) // 噪声鼓点走 rng
    const jump = analyzeAudio(AUDIO_GENERATORS['jump']!({ spec: spec('jump', 0.15), rng: new Rng(1), sampleRate: sr }), sr)
    expect(checkAudioBudget(jump, AUDIO_BUDGETS.sfx)).toEqual([])
    expect(checkAudioBudget(jump, { ...AUDIO_BUDGETS.sfx, silenceMax: 0 })).toEqual([expect.stringContaining('silenceRatio')])
    expect(checkAudioBudget(jump, { ...AUDIO_BUDGETS.sfx, seconds: 0.15, secondsTol: 0.1 })).toEqual([])
    expect(checkAudioBudget(jump, { ...AUDIO_BUDGETS.sfx, seconds: 0.3 })).toEqual([expect.stringContaining('duration')])
    expect(checkAudioBudget(jump, { maxBytes: 100 }, 2000)).toEqual(['wav 2000 B > maxBytes 100'])
    expect(checkAudioBudget(analyzeAudio([1, 1, 1], 1), AUDIO_BUDGETS.sfx).map((s) => s.split(' ')[0])).toEqual(['clipped', 'peak', 'rmsDb'])
    expect(checkAudioBudget(analyzeAudio([0.9, -0.9, 0.9], 1), { rmsDbMax: -6 })).toEqual([expect.stringContaining('rmsDb')])
    expect(checkAudioBudget(analyzeAudio([0.5, -0.5, 0], 1), { loopSeamMax: 0.1 })).toEqual([expect.stringContaining('loopSeamJump')])
  })

  it('waveformImage：尺寸、白底、波形像素、频谱区留白、上限抛错', () => {
    const sine = synthAudio({ kind: 'square', freq: 440, seconds: 0.2, sampleRate: 22050 })
    const img = waveformImage(sine, { width: 300, height: 150 })
    expect([img.w, img.h]).toEqual([300, 150])
    expect(px(img, 0, 0)).toBe(0xffffff)
    expect(px(img, 150, 24)).toBe(0x1e3278) // 该列窗口 max 0.535 → 顶 = 50 − round(0.535 × 48) = 24
    expect([px(img, 150, 30), px(img, 150, 50), px(img, 150, 76)]).toEqual([0x1e3278, 0x1e3278, 0xffffff]) // 从中线向上填充到 max（该列是正半周平台：下半是空白，不是空心轮廓）
    let wavePixels = 0
    for (let i = 0; i < 300 * 100; i++) if (img.data[i * 4] === 0x1e && img.data[i * 4 + 3] === 255) wavePixels++
    expect(wavePixels).toBeGreaterThan(3000)
    expect(px(img, 0, 149)).toBe(0xffffff) // 频谱区底部留白
    const big = waveformImage(sine)
    expect([big.w, big.h]).toEqual([1024, 640])
    expect(() => waveformImage(sine, { width: 1200 })).toThrow(/1100/)
    expect(() => waveformImage([], {})).toThrow(/no samples/)
  })
})

describe('runForge', () => {
  const spec: ForgeSpec = {
    version: 1,
    seed: 7,
    images: [
      { key: 'hero', file: 'hero.png', generator: 'frames', w: 16, h: 16, frames: 6, keepFrames: 2, budget: { alphaMin: 0, paletteMax: 16 } },
      { key: 'tiles', file: 'tiles.png', generator: 'tileset', w: 16, h: 16, params: { cols: 6, rows: 2 }, budget: { alphaMin: 0 } },
      { key: 'bg', file: 'bg.png', generator: 'placeholder', w: 32, h: 32, params: { kind: 'checker', colors: [0x1e293b, 0x334155], cell: 8 }, budget: { alphaMin: 0, paletteMax: 2 } },
    ],
    audio: [
      { key: 'jump', file: 'jump.wav', generator: 'jump', seconds: 0.15 },
      { key: 'theme', file: 'theme.wav', generator: 'bgm', seconds: 2, loop: true, budget: { maxBytes: 100000 } },
    ],
  }

  it('确定性、预算全过、清单 / 联系表 / 波形图 / 像素哈希', () => {
    const a = runForge(spec)
    const b = runForge(spec)
    expect(a.issues).toEqual([])
    expect(a.ok).toBe(true)
    expect(a.images.map((i) => [i.key, i.w, i.h, i.frames])).toEqual([
      ['hero', 96, 16, 6],
      ['tiles', 96, 32, 1],
      ['bg', 32, 32, 1],
    ])
    expect(a.images.map((i) => i.hash)).toEqual(b.images.map((i) => i.hash))
    expect(a.audio.map((x) => x.hash)).toEqual(b.audio.map((x) => x.hash))
    expect(a.images[0]!.png).toEqual(b.images[0]!.png)
    expect(a.audio[0]!.wav).toEqual(b.audio[0]!.wav)
    expect(a.images[0]!.probe.frameDiffs.length).toBe(5)
    expect(a.images[0]!.probe.frameDiffs.every((d) => d > 0)).toBe(true)
    expect(a.images[1]!.probe.alphaRatio).toBe(0)
    expect(a.images[2]!.probe.paletteSize).toBe(2)
    expect(a.images.map((i) => [i.review!.w, i.review!.h])).toEqual([
      [777, 142],
      [292, 110],
      [260, 270],
    ])
    expect(a.audio.map((x) => [x.review!.w, x.review!.h])).toEqual([
      [1024, 640],
      [1024, 640],
    ])
    expect(a.audio.map((x) => [x.seconds, x.loop, x.sampleRate])).toEqual([
      [Math.round(0.15 * 22050) / 22050, false, 22050],
      [2, true, 22050],
    ])
    expect(a.manifest).toEqual({
      version: 1,
      seed: 7,
      sampleRate: 22050,
      images: a.images.map((i) => ({ key: i.key, file: i.file, generator: i.generator, hash: i.hash, bytes: i.png.length, w: i.w, h: i.h, frames: i.frames })),
      audio: a.audio.map((x) => ({ key: x.key, file: x.file, generator: x.generator, hash: x.hash, bytes: x.wav.length, seconds: Math.round(x.seconds * 1000) / 1000, loop: x.loop })), // 清单里的时长取毫秒
    })
    const files = [...a.images.map((i) => ({ key: i.key, hash: i.hash, bytes: i.png.length })), ...a.audio.map((x) => ({ key: x.key, hash: x.hash, bytes: x.wav.length }))]
    expect(checkForgeManifest(a.manifest, files)).toEqual([])
    expect(checkForgeManifest(a.manifest, [{ key: 'hero', hash: 'deadbeef', bytes: 1 }])).toEqual(['hero: 文件哈希 deadbeef ≠ 清单 ' + a.images[0]!.hash + '（文件被改过或没重新 gen）', 'tiles: 文件缺失或未读取（tiles.png）', 'bg: 文件缺失或未读取（bg.png）', 'jump: 文件缺失或未读取（jump.wav）', 'theme: 文件缺失或未读取（theme.wav）'])
    expect(checkForgeManifest(a.manifest, [{ key: 'hero', hash: a.images[0]!.hash, bytes: 1 }])).toEqual(['hero: 文件 1 B ≠ 清单 ' + a.images[0]!.png.length + ' B', 'tiles: 文件缺失或未读取（tiles.png）', 'bg: 文件缺失或未读取（bg.png）', 'jump: 文件缺失或未读取（jump.wav）', 'theme: 文件缺失或未读取（theme.wav）'])
    expect(checkForgeManifest(a.manifest, [...files, { key: 'zzz', hash: 'x', bytes: 0 }])).toEqual(['zzz: 文件存在但清单里没有（重新 gen 或删掉）'])
    const changed = runForge({ ...spec, seed: 8 })
    expect(diffManifests(a.manifest, changed.manifest)).toEqual({ added: [], changed: ['image:tiles', 'audio:theme'], removed: [], unchanged: ['image:hero', 'image:bg', 'audio:jump'] })
    expect(diffManifests(null, a.manifest)).toMatchObject({ added: expect.arrayContaining(['image:hero', 'audio:theme']), unchanged: [] })
    const removed = { ...a.manifest, audio: a.manifest.audio.slice(0, 1), images: [...a.manifest.images, { key: 'extra', file: 'extra.png', generator: 'frames', hash: 'x', bytes: 1 }] }
    expect(diffManifests(removed, a.manifest)).toMatchObject({ added: ['audio:theme'], removed: ['image:extra'], unchanged: expect.arrayContaining(['image:hero']) })
  })

  it('自定义生成器覆盖内置；未知生成器 / 坏规格 / 尺寸不符 → ok=false 且问题带 key', () => {
    const custom = runForge(spec, {
      imageGens: { frames: ({ spec: s }) => makeSheet(Array.from({ length: s.frames ?? 1 }, (_, i) => opaque(s.w, s.h, ((i + 1) * 0x010101) >>> 0))) },
      audioGens: { jump: () => new Float32Array([0.5, 0.25]) },
    })
    expect(custom.images[0]!.probe.paletteSize).toBe(6)
    expect(custom.audio[0]!.issues).toEqual([expect.stringContaining('duration')])
    expect(custom.ok).toBe(false)
    const bad = runForge({ ...spec, images: [{ key: 'x', file: 'x.png', generator: 'nope', w: 4, h: 4 }], audio: [{ key: 'y', file: 'y.wav', generator: 'nope', seconds: 0.1 }] })
    expect(bad.ok).toBe(false)
    expect(bad.issues).toEqual(['x: unknown image generator "nope"', 'y: unknown audio generator "nope"'])
    expect(bad.images).toEqual([])
    expect(validateForgeSpec({ ...spec, images: [{ key: 'Bad', file: 'a.exe', generator: 'frames', w: 4, h: 0, frames: 2, keepFrames: 3 }], audio: [{ key: 'Bad', file: 'b.wav', generator: 'jump', seconds: 0 }] })).toEqual([
      'images: key 非法 "Bad"（小写字母 / 数字 / _ / -）',
      'Bad: 文件名 a.exe 必须以 .png 结尾',
      'Bad: w / h 必须为正',
      'Bad: keepFrames 3 > frames 2',
      'audio: key 非法 "Bad"（小写字母 / 数字 / _ / -）',
      'audio: key 重复 Bad',
      'Bad: seconds 必须为正',
    ])
    expect(validateForgeSpec({ version: 2, seed: 0, images: [], audio: [] } as unknown as ForgeSpec)).toEqual(['version 必须是 1，得到 2'])
    expect(validateForgeSpec({ ...spec, images: [{ key: 'a', file: 'a.png', generator: 'frames', w: 4, h: 4, keepFrames: 1 }], audio: [] })).toEqual(['a: keepFrames 需要多帧精灵表（frames > 1）'])
    expect(validateForgeSpec({ ...spec, images: [{ key: 'a', file: 'a.png', generator: 'frames', w: 4, h: 4, budget: { alphaMin: 0.9, alphaMax: 0.1 } }], audio: [] })).toEqual(['a: budget.alphaMin > alphaMax'])
    expect(validateForgeSpec({ version: 1, seed: 0, images: null, audio: [] } as unknown as ForgeSpec)).toEqual(['images / audio 必须是数组'])
    expect(runForge(spec, { review: false }).images.every((i) => i.review === null)).toBe(true)
    const wrong = runForge({ ...spec, images: [{ key: 'a', file: 'a.png', generator: 'mine', w: 4, h: 4, frames: 2 }], audio: [] }, { imageGens: { mine: () => ({ w: 5, h: 4, data: new Uint8ClampedArray(80) }) } })
    expect(wrong.issues).toEqual(['a: 精灵表尺寸 5x4 ≠ 2 × 4x4', 'a: alphaRatio 1.000 > 0.9（几乎全透明）'])
    expect(() => makeSheet([{ w: 2, h: 2, data: new Uint8ClampedArray(16) }, { w: 3, h: 2, data: new Uint8ClampedArray(24) }])).toThrow(/尺寸/)
    expect(() => makeSheet([])).toThrow(/no frames/)
    expect(hashPixels(FORGE_GENERATORS['placeholder']!({ spec: { key: 'a', file: 'a.png', generator: 'placeholder', w: 8, h: 8, params: { kind: 'noise' } }, rng: new Rng(1) }))).toBe(hashPixels(FORGE_GENERATORS['placeholder']!({ spec: { key: 'a', file: 'a.png', generator: 'placeholder', w: 8, h: 8, params: { kind: 'noise' } } as ImageAssetSpec, rng: new Rng(1) })))
    const tileset = FORGE_GENERATORS['tileset']!({ spec: { key: 't', file: 't.png', generator: 'tileset', w: 4, h: 4, params: { cols: 6, rows: 2 } }, rng: new Rng(2) })
    expect([tileset.w, tileset.h, probeImage(tileset).paletteSize <= 24]).toEqual([24, 8, true]) // 12 格共享 6 色 × 4 色阶
  })
})
