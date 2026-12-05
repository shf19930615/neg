import {
  MemoryStorage, PrefixStorage, Rng, Visual, analyzeAudio, atlasOverlaps, createPixels, defineProbe, encodeWav, fillPixels, getAlpha, getPixel, hashPixels, makePlaceholder, packAtlas,
  pixelsEqual, setPixel, sliceSheet, synthAudio, validateManifest, wavInfo,
  type AssetEntry, type AssetManifest, type Atlas, type AtlasItem, type AtlasRect, type AudioAnalysis, type ManifestIssue, type ManifestIssueKind, type PixelBuffer, type PlaceholderKind, type PlaceholderSpec, type Probe,
  type SynthKind, type SynthOptions, type StorageBridge, type WavInfo, type World,
} from '@neg/engine'
import { pixelsOf, readState, touchStorage, tuning, writeState } from './demo'
import type { ManifestData, SoundsData } from './content'

interface S {
  sheet: PixelBuffer
  frames: PixelBuffer[]
}

const setup = (world: World): S => ({ sheet: pixelsOf(world, 'sheet')!, frames: world.blackboard.get('_frames') as PixelBuffer[] })

export const probes: Probe<S>[] = [
  defineProbe({
    id: 'manifest_three_issues',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const manifest: AssetManifest = t.world.data.get<ManifestData>('assets')
      const files = t.world.data.get<string[]>('files')
      const issues = validateManifest(manifest, { files })
      const kinds: ManifestIssueKind[] = issues.map((i) => i.kind)
      t.eq(kinds, ['bad-key', 'duplicate-key', 'missing-file'], '预置 3 个问题：大写键 / 跨列表重复 / 文件不存在')
      t.eq(issues.map((i) => i.key), ['BadKey', 'hero', 'ghost'], '问题条目')
      const first: ManifestIssue = issues[0]!
      t.truthy(first.message.includes('BadKey'), `问题带可读信息：${first.message}`)
      t.eq(t.world.blackboard.get('manifestIssues'), ['bad-key:BadKey', 'duplicate-key:hero', 'missing-file:ghost'], 'HUD 镜像')
      const entry: AssetEntry = manifest.images[0]!
      t.eq([entry.key, entry.file, entry.bytes], ['hero', 'images/hero.png', 2048], '合法条目')
      const fixed = validateManifest(t.world.data.get<ManifestData>('assets.fixed'), { files })
      t.eq(fixed, [], '修好的清单 0 问题')
      t.eq(t.world.blackboard.get('fixedIssues'), 0, 'HUD fixedIssues')
      t.eq(validateManifest(manifest).map((i) => i.kind), ['bad-key', 'duplicate-key'], '不给 files → 不查存在性，剩 2 个问题')
      t.eq(validateManifest({}).map((i) => i.kind), ['bad-version', 'bad-version', 'bad-version'], '空对象：version / images / audio 三处')
      t.truthy((() => { try { validateManifest('x'); return false } catch { return true } })(), '非对象抛错')
      t.eq(validateManifest({ version: 1, images: [{ key: 'a', file: 'a.png', bytes: -1 }], audio: [] }).map((i) => i.kind), ['bad-bytes'], 'bytes 负数')
      t.eq(validateManifest({ version: 1, images: [], audio: [{ key: 'a', file: 'a.exe' }] }).map((i) => i.kind), ['unknown-ext'], '音频不支持 exe')
    },
  }),
  defineProbe({
    id: 'placeholder_determinism',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const tt = tuning(t.world)
      const hashes = t.world.blackboard.get('placeholderHashes') as Record<string, string>
      t.eq(Object.keys(hashes), tt.placeholders.map((p) => p.key), '三个占位符都有哈希')
      tt.placeholders.forEach((spec, i) => {
        const kind: PlaceholderKind = spec.kind
        const again: PlaceholderSpec = { ...spec }
        const buf = makePlaceholder(again, new Rng(tt.seed + i))
        t.eq(hashPixels(buf), hashes[spec.key], `${kind}：同 seed 同哈希`)
        t.truthy(pixelsEqual(buf, pixelsOf(t.world, spec.key)!), `${kind}：逐像素相等`)
        t.eq([buf.w, buf.h], [spec.w, spec.h], '尺寸')
      })
      const noise = tt.placeholders.find((p) => p.kind === 'noise')!
      t.truthy(hashPixels(makePlaceholder(noise, new Rng(tt.seed + 1 + 1))) !== hashes[noise.key], 'noise：不同 seed 不同哈希')
      const checker = pixelsOf(t.world, 'phChecker')!
      t.eq([getPixel(checker, 0, 0), getPixel(checker, 4, 0), getPixel(checker, 0, 4)], [tt.placeholders[0]!.colors[0], tt.placeholders[0]!.colors[1], tt.placeholders[0]!.colors[1]], 'checker 交替（cell 4）')
      const sprite = pixelsOf(t.world, 'phSprite')!
      t.eq([getAlpha(sprite, 0, 0), getAlpha(sprite, 12, 12), getPixel(sprite, 12, 12)], [0, 255, tt.placeholders[2]!.colors[0]], 'sprite 外圈透明、中心主体色')
      t.eq(getPixel(sprite, 12, 1), tt.placeholders[2]!.colors[1], 'sprite 边框色')
      t.eq(t.world.blackboard.get('placeholderCount'), 3, 'HUD count')
      // 像素工具
      const px = createPixels(3, 2)
      t.eq([px.data.length, getAlpha(px, 0, 0)], [24, 0], '新建全透明')
      fillPixels(px, 0x102030)
      setPixel(px, 2, 1, 0xffffff, 128)
      t.eq([getPixel(px, 0, 0), getPixel(px, 2, 1), getAlpha(px, 2, 1), getPixel(px, 9, 9)], [0x102030, 0xffffff, 128, 0], 'fill / set / 越界')
      t.eq(hashPixels(px), hashPixels(px), '哈希稳定')
    },
  }),
  defineProbe({
    id: 'sheet_and_atlas',
    ticks: 25,
    setup,
    expect: (s, t) => {
      const tt = tuning(t.world)
      const frames = s.frames
      t.eq(frames.length, tt.sheet.cols * tt.sheet.rows, '4×4 → 16 帧')
      t.eq(new Set(frames.map(hashPixels)).size, 16, '每帧哈希不同')
      t.eq(t.world.blackboard.get('frameHashes'), frames.map(hashPixels), 'HUD 帧哈希镜像')
      t.eq(t.world.blackboard.get('frameCount'), 16, 'HUD frameCount')
      const sheet: PixelBuffer = s.sheet
      t.eq([sheet.w, sheet.h], [1 + 4 * 16 + 3 + 1, 1 + 4 * 16 + 3 + 1], '精灵表尺寸（含 margin / spacing）')
      const resliced = sliceSheet(sheet, tt.sheet.frame, tt.sheet.frame, { margin: tt.sheet.margin, spacing: tt.sheet.spacing })
      t.eq(resliced.map(hashPixels), frames.map(hashPixels), '重新切片结果一致')
      frames.forEach((f, i) => {
        t.eq([getPixel(f, 0, 0), getPixel(f, 8, 8)], [(((0x30 + i * 12) & 0xff) << 16) | (((0x80 + i * 5) & 0xff) << 8) | ((0xc0 + i * 7) & 0xff), 0xffffff], `第 ${i} 帧：底色 + 中心白点`)
      })
      t.eq(sliceSheet(sheet, 100, 16).length, 0, '帧比表大 → 0 帧')
      // 图集
      const atlas: Atlas = t.world.blackboard.get('_atlas') as Atlas
      const rects: AtlasRect[] = atlas.rects
      const items: AtlasItem[] = [...frames.map((_f, i) => ({ key: `frame_${i}`, w: 16, h: 16 })), ...tt.placeholders.map((p) => ({ key: p.key, w: p.w, h: p.h }))]
      t.eq(packAtlas(items, { maxW: tt.atlas.maxW, maxH: tt.atlas.maxH, padding: tt.atlas.padding }), atlas, '打包确定性')
      t.eq(atlasOverlaps(atlas.rects), [], '图集无重叠')
      t.eq(t.world.blackboard.get('atlasOverlaps'), 0, 'HUD overlaps')
      t.eq([atlas.rects.length, atlas.overflow], [items.length, []], '全部放下')
      t.truthy(rects.every((r) => r.x >= 1 && r.y >= 1 && r.x + r.w <= atlas.w && r.y + r.h <= atlas.h), '矩形都在图集范围内')
      t.truthy(atlas.w <= tt.atlas.maxW && atlas.h <= tt.atlas.maxH, '图集不超上限')
      t.eq([t.world.blackboard.get('atlasW'), t.world.blackboard.get('atlasH'), t.world.blackboard.get('atlasRects')], [atlas.w, atlas.h, items.length], 'HUD 镜像')
      t.eq(packAtlas(items, { maxW: 16, maxH: 16 }).overflow.length, items.length, 'maxW 16 + padding 1：16×16 与 24×24 都放不下 → 全部 overflow')
      t.eq(packAtlas([{ key: 'huge', w: 300, h: 10 }], { maxW: 128, maxH: 128 }).overflow, ['huge'], '超大项 → overflow')
      // 合成的图集像素：每个矩形左上 / 中心的像素 = 源缓冲的对应像素
      const atlasBuf = pixelsOf(t.world, 'atlas')!
      t.eq([atlasBuf.w, atlasBuf.h, t.world.blackboard.get('atlasBytes')], [atlas.w, atlas.h, atlas.w * atlas.h * 4], '图集像素尺寸 / 字节数')
      for (const r of atlas.rects) {
        const src = pixelsOf(t.world, r.key)!
        t.eq([getPixel(atlasBuf, r.x, r.y), getPixel(atlasBuf, r.x + (r.w >> 1), r.y + (r.h >> 1))], [getPixel(src, 0, 0), getPixel(src, r.w >> 1, r.h >> 1)], `${r.key} 已画进图集 @(${r.x},${r.y})`)
      }
      // 帧 "动画"：当前帧每 10 tick 前进
      t.eq(t.world.blackboard.get('currentFrame'), Math.floor(25 / 10) % 16, 'HUD currentFrame（25 tick → 2）')
      const row = t.world.blackboard.get('_row') as { frames: number[] }
      const scales = row.frames.map((id) => t.world.get(id, Visual)!.scale)
      t.eq(scales.filter((v) => v > 1).length, 1, '恰有一帧放大')
    },
  }),
  defineProbe({
    id: 'synth_wav',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const tt = tuning(t.world)
      const sounds = t.world.data.get<SoundsData>('sounds')
      const stats = t.world.blackboard.get('audioStats') as Record<string, { peak: number; clipped: number; seconds: number }>
      t.eq(Object.keys(stats).sort(), Object.keys(sounds).sort(), '每个音效都有分析')
      for (const [key, spec] of Object.entries(sounds)) {
        const opts: SynthOptions = { ...spec, sampleRate: tt.wav.sampleRate }
        const samples = synthAudio(opts, new Rng(1))
        const a: AudioAnalysis = analyzeAudio(samples, tt.wav.sampleRate)
        t.lte(a.peak, (spec.volume ?? 0.8) + 1e-6, `${key}：peak ≤ 音量上限（Float32 存储，容差 1e-6；无削波）`)
        t.gt(a.peak, 0.05, `${key}：有声`)
        t.eq([a.clipped, a.samples], [0, Math.round(spec.seconds * tt.wav.sampleRate)], `${key}：0 削波 / 样本数`)
        t.near(a.seconds, spec.seconds, 1 / tt.wav.sampleRate, `${key}：时长（样本数 / 采样率，误差 < 1 采样）`)
        t.near(stats[key]!.peak, a.peak, 1e-9, `${key}：HUD 峰值`)
        t.gt(a.rms, 0, `${key}：rms > 0`)
        const kind: SynthKind = spec.kind
        t.truthy(['sine', 'square', 'saw', 'noise'].includes(kind), `${key}：合成种类`)
      }
      const sine = synthAudio({ kind: 'sine', freq: 440, seconds: 0.25, sampleRate: tt.wav.sampleRate })
      const wav = encodeWav(sine, tt.wav.sampleRate)
      const info: WavInfo = wavInfo(wav)
      t.eq(wav.length, 44 + sine.length * 2, 'WAV = 44 字节头 + 16 位样本')
      t.eq([String.fromCharCode(wav[0]!, wav[1]!, wav[2]!, wav[3]!), String.fromCharCode(wav[8]!, wav[9]!, wav[10]!, wav[11]!)], ['RIFF', 'WAVE'], 'RIFF/WAVE 头')
      t.eq(info, { sampleRate: tt.wav.sampleRate, channels: 1, bits: 16, dataBytes: sine.length * 2 }, 'wavInfo')
      t.eq([t.world.blackboard.get('wavBytes'), t.world.blackboard.get('wavSampleRate'), t.world.blackboard.get('wavBits')], [wav.length, info.sampleRate, 16], 'HUD WAV 镜像')
      t.truthy(analyzeAudio([0.5, 1, -1, 0], 1).clipped === 2, 'analyzeAudio 数 |s| ≥ 1 的样本')
      t.truthy((() => { try { wavInfo(new Uint8Array(8)); return false } catch { return true } })(), '非 WAV 抛错')
    },
  }),
  defineProbe({
    id: 'storage_roundtrip',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const tt = tuning(t.world)
      const storage = t.world.blackboard.get('_storage') as PrefixStorage
      t.truthy(storage instanceof PrefixStorage, 'demo 用前缀存储')
      t.eq([storage.prefix, readState(storage)], [tt.storage.prefix, { visits: 1, clicks: 0 }], '首次访问 visits = 1')
      t.eq(storage.keys(), ['state'], '前缀下的键')
      touchStorage(t.world)
      t.eq(readState(storage).visits, 2, '再访问 → 2')
      writeState(storage, { visits: 41, clicks: 7 })
      t.eq(readState(storage), { visits: 41, clicks: 7 }, '写读往返')
      storage.set('state', '{not json')
      t.eq(readState(storage), { visits: 0, clicks: 0 }, '损坏的 JSON → 默认值')
      // 换成预置 41 次访问的存储 → touch → 42；另一个前缀看不到
      const inner = new MemoryStorage()
      inner.set(`${tt.storage.prefix}state`, JSON.stringify({ visits: 41, clicks: 3 }))
      const slotted = new PrefixStorage(inner, tt.storage.prefix)
      t.world.blackboard.set('_storage', slotted)
      touchStorage(t.world)
      t.eq(readState(slotted), { visits: 42, clicks: 3 }, '持久化的访问数 +1')
      t.eq(new PrefixStorage(inner, 'other/').keys(), [], '别的前缀看不到')
      t.eq(inner.keys(), [`${tt.storage.prefix}state`], '底层键带前缀')
      t.eq([inner.size, slotted.keys()], [1, ['state']], 'MemoryStorage.size / keys')
      // 按 a → clicks +1 写回
      t.world.setInput({ buttons: { a: true } })
      t.world.step()
      t.eq(readState(slotted).clicks, 4, '按 a → clicks 写回')
      t.eq(t.world.blackboard.get('storageKeys'), 1, 'HUD storageKeys')
      const like: StorageBridge = new MemoryStorage()
      like.set('k', 'v')
      t.eq([like.get('k'), new PrefixStorage({ get: () => null, set: () => {}, remove: () => {} }, 'p:').keys()], ['v', []], 'StorageBridge 结构兼容；无 keys 的底层返回空')
      inner.clear()
      t.eq(inner.size, 0, 'clear')
    },
  }),
]
