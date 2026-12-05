import {
  AUDIO_BUDGETS, AUDIO_GENERATORS, FORGE_GENERATORS, MemoryStorage, PrefixStorage, Rng, SilentAudio, Visual, analyzeAudio, atlasOverlaps, attachAudio, audioSinkOf, audioSystem, defineProbe,
  checkAudioBudget, checkForgeManifest, checkImageBudget, composeAtlas, contactSheet, createPixels, crc32, decodePng, decodeWav, deflateZlib, diffManifests, encodePng, encodeWav, fillPixels,
  filterLowpass, forgeRng, getAlpha, getPixel, hashBytes, hashPixels, inflateZlib, makePlaceholder, makeSheet, mergeAudioBudget, mixAudio, normalizeAudio, packAtlas, pixelsEqual, probeImage,
  requestBgm, requestSfx, resampleAudio, runForge, setPixel, sheetDiff, sliceSheet, synthAudio, synthMelody, validateForgeSpec, validateManifest, waveformImage, wavInfo,
  type AssetEntry, type AssetManifest, type Atlas, type AtlasItem, type AtlasRect, type AudioAnalysis, type AudioAssetSpec, type AudioBudget, type AudioGen, type ButtonName, type DecodedWav, type ForgeManifest,
  type AudioGenContext, type ForgeManifestEntry, type ForgeOptions, type ForgeResult, type ForgeSpec, type GeneratedAudio, type GeneratedImage, type ImageAssetSpec, type ImageBudget, type ImageGen,
  type ImageGenContext, type ImageProbe, type ManifestDiff, type ManifestIssue, type ManifestIssueKind, type MelodyOptions,
  type NoteSpec, type PixelBuffer, type PlaceholderKind, type PlaceholderSpec, type Probe, type ScriptedInput, type StorageBridge, type SynthKind, type SynthOptions, type WavInfo, type World,
} from '@neg/engine'
import { forgeOf, pixelsOf, readState, touchStorage, tuning, writeState } from './demo'
import { generators } from './forge'
import type { ManifestData, SoundsData } from './content'

interface S {
  forge: ForgeResult
}

const setup = (world: World): S => ({ forge: forgeOf(world) })

const throws = (fn: () => unknown): boolean => {
  try {
    fn()
    return false
  } catch {
    return true
  }
}
const bytes = (f: Float32Array): Uint8Array => new Uint8Array(f.buffer, f.byteOffset, f.byteLength)
const key = (f: number, button: ButtonName, phase: 'down' | 'up'): ScriptedInput => ({ f, type: 'key', button, phase })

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
      t.truthy(throws(() => validateManifest('x')), '非对象抛错')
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
      t.truthy(hashPixels(makePlaceholder(noise, new Rng(tt.seed + 2))) !== hashes[noise.key], 'noise：不同 seed 不同哈希')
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
      t.eq([hashPixels(px), hashBytes(px.data)], [hashBytes(px.data), hashPixels(px)], 'hashPixels 就是 hashBytes(data)')
      t.eq(hashBytes([1, 2, 3]), hashBytes([1, 2, 3]), 'hashBytes 稳定')
    },
  }),
  defineProbe({
    id: 'forge_hero_png',
    ticks: 1,
    setup,
    expect: (s, t) => {
      const hero: GeneratedImage = s.forge.images.find((i) => i.key === 'hero')!
      const heroSpec = s.forge.spec.images.find((x) => x.key === 'hero') as ImageAssetSpec
      t.eq([hero.w, hero.h, hero.frames, hero.file, hero.generator, heroSpec.keepFrames], [96, 16, 6, 'hero.png', 'hero', 2], 'hero.png = 6 帧横排 96×16，前 2 帧锁定')
      t.eq(s.forge.issues, [], '7 个资产预算全过')
      t.eq([t.world.blackboard.get('forgeIssues'), t.world.blackboard.get('forgeAssets')], [0, 7], 'HUD forgeIssues / forgeAssets')
      const p: ImageProbe = hero.probe
      t.between(p.alphaRatio, 0.3, 0.8, 'alphaRatio ∈ (0.3, 0.8)：有留白也有内容')
      t.eq(p.paletteSize, 6, '5 色（斗篷 ×2 / 皮肤 / 眼睛 / 靴子）+ 透明')
      t.eq([t.world.blackboard.get('heroPalette'), t.world.blackboard.get('heroAlpha'), t.world.blackboard.get('heroHash')], [6, Math.round(p.alphaRatio * 100) / 100, hero.hash], 'HUD 镜像')
      t.eq(p.frameDiffs.length, 5, '5 对相邻帧')
      t.truthy(p.frameDiffs.every((d) => d > 0), '帧帧有别（没有复制帧）')
      t.near(t.world.blackboard.get('heroMinDiff') as number, Math.min(...p.frameDiffs), 1e-12, 'HUD heroMinDiff')
      t.eq(p.bbox, { x: 3, y: 0, w: 90, h: 16 }, '包围盒：肩宽从第 3 列到第 12 列；起伏让整张图集占满 16 行')
      const budget: ImageBudget = { paletteMax: 8 }
      t.eq(checkImageBudget(p, budget, hero.png.length), [], 'checkImageBudget 通过')
      t.eq(checkImageBudget(p, { ...budget, paletteMax: 3 }, hero.png.length), ['paletteSize 6 > 3'], 'paletteMax 3 → 拒绝')
      t.eq(checkImageBudget(p, { ...budget, frameDiffMin: 0.5 }).length, 5, 'frameDiffMin 0.5 → 5 对帧全不够')
      t.eq(checkImageBudget(p, { ...budget, maxBytes: 100 }, hero.png.length), [`png ${hero.png.length} B > maxBytes 100`], 'maxBytes 100 → 拒绝')
      // PNG 往返
      const png = hero.png
      t.eq([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'PNG 签名')
      const back = decodePng(png)
      t.truthy(pixelsEqual(back, hero.buf), 'encodePng → decodePng 逐像素相等')
      t.eq(hashPixels(back), hero.hash, '解码后哈希一致')
      t.eq(hashBytes(encodePng(back)), hashBytes(png), 'encodePng 确定性：重编码字节一致')
      t.eq(probeImage(back, { frameW: heroSpec.w }), p, 'probeImage(decodePng(png)) 与原像素的探针相同')
      t.eq(crc32(new Uint8Array([49, 50, 51, 52, 53, 54, 55, 56, 57])), 0xcbf43926, 'CRC-32("123456789") 已知值')
      const bad = png.slice()
      bad[bad.length - 20] = (bad[bad.length - 20]! + 1) & 0xff
      t.truthy(throws(() => decodePng(bad)), '损坏一个字节 → CRC 校验抛错')
      t.truthy(throws(() => decodePng(png.subarray(0, 20))), '截断 → 抛错')
      // zlib 通用字节 round-trip
      const raw = new Uint8Array(hero.buf.data)
      t.eq(hashBytes(inflateZlib(deflateZlib(raw))), hashBytes(raw), 'deflateZlib → inflateZlib 字节一致')
      t.truthy(throws(() => inflateZlib(new Uint8Array([0x78, 0x02, 0]))), '坏 zlib 头抛错')
      // 延续：追加帧不动旧帧
      const frames = sliceSheet(hero.buf, heroSpec.w, heroSpec.h)
      t.eq(frames.map(hashPixels), [...frames.map(hashPixels)], '切片稳定')
      t.eq(t.world.blackboard.get('frameCount'), 6, 'HUD frameCount')
      const mirrored = createPixels(16, 16)
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) setPixel(mirrored, 15 - x, y, getPixel(frames[2]!, x, y), getAlpha(frames[2]!, x, y))
      const d = sheetDiff(hero.buf, makeSheet([...frames, mirrored]), { frameW: 16, frames: 2 })
      t.eq(d, { perFrame: [0, 0], allIdentical: true }, '追加第 7 帧：前 2 帧（keepFrames）逐像素不变')
      const touched = frames.map((f, i) => (i === 1 ? fillWith(f, 0xff00ff) : f))
      const td = sheetDiff(hero.buf, makeSheet(touched), { frameW: 16, frames: 2 })
      t.falsy(td.allIdentical, '改了第 1 帧 → 不再 allIdentical（gen 会拒绝）')
      t.eq(td.perFrame[0], 0, '第 0 帧没动')
      t.gt(td.perFrame[1]!, 0, '第 1 帧有差异')
      t.truthy(throws(() => sheetDiff(hero.buf, makeSheet(touched), { frameW: 16, frames: 7 })), '帧数超过新图集 → 抛错')
      // 联系表（给 AI Read 的放大拼版）
      const sheet = contactSheet(frames, { scale: 8, cols: 6 })
      t.eq([sheet.w, sheet.h], [777, 142], '6 格 × (128 + 1) + 3 宽；(128 + 10 + 1) + 3 高')
      t.eq(getPixel(sheet, 2 + 9 * 8, 2 + 6 * 8), getPixel(frames[0]!, 9, 6), '第 0 帧 (9,6) 放大 8× 后的像素相等')
      t.truthy(throws(() => contactSheet(frames, { scale: 20 })), '超 1100px 抛错')
    },
  }),
  defineProbe({
    id: 'tiles_atlas_compose',
    ticks: 25,
    setup,
    expect: (s, t) => {
      const tt = tuning(t.world)
      const tiles = s.forge.images.find((i) => i.key === 'tiles')!
      const bg: GeneratedImage = s.forge.images.find((i) => i.key === 'bg')!
      t.eq([tiles.w, tiles.h, tiles.probe.alphaRatio, bg.probe.alphaRatio], [96, 32, 0, 0], 'tiles.png 96×32、bg.png 32×32：铺满型')
      t.truthy(tiles.probe.paletteSize <= 32, `瓦片集 ${tiles.probe.paletteSize} 色 ≤ 32`)
      t.eq([bg.probe.paletteSize, t.world.blackboard.get('tilesPalette')], [2, tiles.probe.paletteSize], 'bg 两色棋盘；HUD tilesPalette')
      t.eq(checkImageBudget(tiles.probe, { alphaMin: 0 }, tiles.png.length), [], '铺满型声明 alphaMin 0 → 通过')
      t.eq(checkImageBudget(tiles.probe, {}, tiles.png.length).map((x) => x.slice(0, 11)), ['alphaRatio '], '不声明 → 默认预算拒绝"几乎铺满"')
      t.eq([tiles.issues, bg.issues, tiles.probe.frameDiffs], [[], [], []], '单图没有帧差、无预算问题')
      // 内置生成器 + 每资产随机流 → 复现
      const tileSpec = s.forge.spec.images.find((x) => x.key === 'tiles') as ImageAssetSpec
      const bgSpec = s.forge.spec.images.find((x) => x.key === 'bg') as ImageAssetSpec
      const tileGen: ImageGen = FORGE_GENERATORS['tileset']!
      const phGen: ImageGen = FORGE_GENERATORS['placeholder']!
      const tileCtx: ImageGenContext = { spec: tileSpec, rng: forgeRng(s.forge.spec.seed, 'tiles') }
      t.eq(hashPixels(tileGen(tileCtx)), tiles.hash, 'FORGE_GENERATORS.tileset + forgeRng(seed, key) 复现 tiles')
      t.eq(hashPixels(phGen({ spec: bgSpec, rng: forgeRng(s.forge.spec.seed, 'bg') })), bg.hash, 'placeholder 生成器复现 bg')
      t.truthy(forgeRng(7, 'tiles').next() !== forgeRng(7, 'bg').next(), '不同 key 派生不同随机流')
      t.eq(forgeRng(7, 'tiles').next(), forgeRng(7, 'tiles').next(), '同 seed 同 key 同序列')
      // 图集 = composeAtlas（货架打包结果）
      const atlas: Atlas = t.world.blackboard.get('_atlas') as Atlas
      const rects: AtlasRect[] = atlas.rects
      const atlasBuf = pixelsOf(t.world, 'atlas')!
      const items: AtlasItem[] = [...rects.map((r) => ({ key: r.key, w: r.w, h: r.h }))]
      t.eq(packAtlas(items, { maxW: tt.atlas.maxW, maxH: tt.atlas.maxH, padding: tt.atlas.padding }), atlas, '打包确定性')
      t.eq(atlasOverlaps(rects), [], '图集无重叠')
      t.eq([rects.length, atlas.overflow, t.world.blackboard.get('atlasRects'), t.world.blackboard.get('atlasOverlaps')], [11, [], 11, 0], 'hero 6 + 占位符 3 + tiles + bg = 11 个矩形，无 overflow')
      t.truthy(rects.every((r) => r.x >= 1 && r.y >= 1 && r.x + r.w <= atlas.w && r.y + r.h <= atlas.h), '矩形都在图集范围内')
      t.truthy(atlas.w <= tt.atlas.maxW && atlas.h <= tt.atlas.maxH, '图集不超上限 128×128')
      t.truthy(pixelsEqual(atlasBuf, composeAtlas(t.world.blackboard.get('_pixels') as Map<string, PixelBuffer>, atlas)), '图集像素 = composeAtlas(源像素, 打包结果)')
      for (const r of rects) {
        const src = pixelsOf(t.world, r.key)!
        t.eq([getPixel(atlasBuf, r.x, r.y), getPixel(atlasBuf, r.x + r.w - 1, r.y + r.h - 1), getAlpha(atlasBuf, r.x, r.y)], [getPixel(src, 0, 0), getPixel(src, r.w - 1, r.h - 1), getAlpha(src, 0, 0)], `${r.key} 已画进图集 @(${r.x},${r.y})`)
      }
      t.truthy(throws(() => composeAtlas(new Map(), atlas)), '缺源像素 → 抛错')
      t.eq([t.world.blackboard.get('atlasW'), t.world.blackboard.get('atlasH'), t.world.blackboard.get('atlasBytes')], [atlas.w, atlas.h, atlas.w * atlas.h * 4], 'HUD 镜像')
      t.eq(getAlpha(atlasBuf, 0, 0), 0, '留白透明')
      // 帧"动画"：当前帧每 8 tick 前进
      t.eq(t.world.blackboard.get('currentFrame'), Math.floor(25 / 8) % 6, 'HUD currentFrame（25 tick → 3）')
      const row = t.world.blackboard.get('_row') as { frames: number[] }
      const scales = row.frames.map((id) => t.world.get(id, Visual)!.scale)
      t.eq(scales.filter((v) => v > 1).length, 1, '恰有一帧放大')
      t.eq(scales.indexOf(1.4), Math.floor(25 / 8) % 6, '放大的是当前帧')
    },
  }),
  defineProbe({
    id: 'audio_forge_budgets',
    ticks: 1,
    setup,
    expect: (s, t) => {
      const tt = tuning(t.world)
      const sr = s.forge.spec.sampleRate!
      const specOf = (key: string): AudioAssetSpec => s.forge.spec.audio.find((x) => x.key === key) as AudioAssetSpec
      const db = t.world.blackboard.get('audioDb') as Record<string, number>
      const seam = t.world.blackboard.get('audioSeam') as Record<string, number>
      for (const a of s.forge.audio) {
        const role = a.loop ? 'bgm' : 'sfx'
        const base: AudioBudget = AUDIO_BUDGETS[role]
        const spec = specOf(a.key)
        t.eq(a.issues, [], `${a.key}: ${role} 预算通过`)
        t.eq(checkAudioBudget(a.probe, mergeAudioBudget(base, { ...spec.budget, seconds: spec.seconds }), a.wav.length), [], `${a.key}: checkAudioBudget（mergeAudioBudget 合并 spec 预算）`)
        t.eq(checkAudioBudget(a.probe, { ...base, silenceMax: 0 }).map((x) => x.slice(0, 12)), ['silenceRatio'], `${a.key}: silenceMax 0 → 拒绝`)
        t.eq(checkAudioBudget(a.probe, { maxBytes: 10 }, a.wav.length), [`wav ${a.wav.length} B > maxBytes 10`], `${a.key}: 字节上限`)
        t.lte(a.probe.peak, 0.98, `${a.key}: peak ≤ 0.98`)
        t.eq(a.probe.clipped, 0, `${a.key}: 0 削波`)
        t.gt(a.probe.rmsDb, -23, `${a.key}: rmsDb 在区间内`)
        t.lt(a.probe.silenceRatio, 0.3, `${a.key}: 静音占比低`)
        t.near(a.probe.seconds, spec.seconds, 0.5 / sr + 1e-9, `${a.key}: 时长 = 规格（误差 < 1 采样）`)
        t.eq([db[a.key], seam[a.key]], [Math.round(a.probe.rmsDb * 10) / 10, Math.round(a.probe.loopSeamJump * 1000) / 1000], `${a.key}: HUD 镜像`)
        t.eq(a.sampleRate, sr, `${a.key}: 22050 Hz`)
      }
      const theme: GeneratedAudio = s.forge.audio.find((a) => a.key === 'theme')!
      t.lt(theme.probe.loopSeamJump, 0.02, 'theme 无缝：loopSeamJump < 0.02')
      t.lt(theme.probe.silenceRatio, 0.1, 'theme：bgm 预算的静音上限 0.1')
      t.eq(theme.samples[0], 0, '首样本 0（attack 从 0 起）')
      t.lt(Math.abs(theme.samples[theme.samples.length - 1]!), 0.001, '末样本 ≈ 0（release 归零）→ 回绕无跳变')
      t.eq([t.world.blackboard.get('wavBytes'), t.world.blackboard.get('wavSampleRate')], [s.forge.audio[0]!.wav.length, sr], 'HUD jump.wav 字节数 / 采样率')
      // 配方复现：AUDIO_GENERATORS + 每资产随机流
      const jumpGen: AudioGen = AUDIO_GENERATORS['jump']!
      const jump = s.forge.audio.find((a) => a.key === 'jump')!
      const jumpCtx: AudioGenContext = { spec: specOf('jump'), rng: forgeRng(7, 'jump'), sampleRate: sr }
      t.eq(hashBytes(encodeWav(jumpGen(jumpCtx), sr).subarray(44)), jump.hash, '内置配方 jump 复现 jump.wav 的 PCM 哈希')
      const bgmGen: AudioGen = AUDIO_GENERATORS['bgm']!
      t.eq(hashBytes(bytes(bgmGen({ spec: specOf('theme'), rng: forgeRng(7, 'theme'), sampleRate: sr }))), hashBytes(bytes(theme.samples)), '噪声鼓点走 rng：同 seed 同样本')
      t.truthy(hashBytes(bytes(bgmGen({ spec: specOf('theme'), rng: forgeRng(8, 'theme'), sampleRate: sr }))) !== hashBytes(bytes(theme.samples)), '换 seed → 鼓点不同')
      // 频率吸附：441.3 Hz 在 1 s 循环网格上吸到 441
      const snap = (freq: number, loop: boolean): string => {
        const mo: MelodyOptions = { sampleRate: sr, loopSeconds: loop ? 1 : undefined, attack: 0, release: 0 }
        return hashBytes(bytes(synthMelody([{ freq, seconds: 1, kind: 'square', volume: 0.5 }], mo)))
      }
      t.eq(snap(441.3, true), snap(441, true), 'loopSeconds 1：441.3 → 441')
      t.truthy(snap(441.3, false) !== snap(441, false), '不吸附时 441.3 ≠ 441')
      t.truthy(throws(() => synthMelody([{ freq: 440, seconds: 1, kind: 'sine' }], { sampleRate: sr, loopSeconds: 0 })), 'loopSeconds 0 抛错')
      // 音序：滑频 + 噪声（需要 rng）+ 衰减
      const notes: NoteSpec[] = [
        { freq: 100, slideTo: 900, seconds: 0.1, kind: 'square', volume: 0.5 },
        { freq: 0, seconds: 0.05, kind: 'noise', volume: 0.5, decay: 20 },
      ]
      const mel = synthMelody(notes, { sampleRate: sr }, new Rng(3))
      t.eq(mel.length, Math.round(0.15 * sr), '总长 = 音符之和')
      t.eq(mel[0], 0, '首样本 0（attack）')
      t.truthy(throws(() => synthMelody(notes, { sampleRate: sr })), 'noise 音符没有 rng → 抛错')
      t.eq(synthMelody([], { sampleRate: sr }).length, 1, '空音序 → 1 个样本')
      t.eq(synthMelody([{ freq: 440, seconds: 0.2, kind: 'sine' }, { freq: 880, seconds: 0.2, kind: 'sine' }], { sampleRate: sr, loopSeconds: 0.3 }).length, Math.round(0.3 * sr), 'loopSeconds 比总长短 → 截断')
      // 混音 / 归一 / 低通
      t.eq([...mixAudio([Float32Array.from([0.5, -0.5, 0.25]), Float32Array.from([1, 1])], [0.5, 0.25])].map((v) => Math.round(v * 1000)), [500, 0, 125], 'mixAudio 按 gain 叠加')
      t.eq(mixAudio([]).length, 0, '空混音')
      t.eq([...normalizeAudio([0.1, -0.4, 0.2])].map((v) => +v.toFixed(3)), [0.2, -0.8, 0.4], 'normalizeAudio 峰值 0.8')
      t.eq([...normalizeAudio([0, 0], 0.5)].length, 2, '全静音归一：原样')
      t.eq([...filterLowpass([1, 1, 1, 1], 0.5)].map((v) => +v.toFixed(4)), [0.5, 0.75, 0.875, 0.9375], '一阶低通 y += a·(x − y)')
      t.eq([...filterLowpass([1, 0], 9)], [1, 0], '系数钳到 1 = 直通')
      // 重采样：22050 → 48000（AudioContext）长度翻 2.18 倍，内容线性插值
      const rs = resampleAudio([0, 0.5, 1, 0.5, 0], 2, 4)
      t.eq([...rs].map((v) => +v.toFixed(3)), [0, 0.25, 0.5, 0.75, 1, 0.75, 0.5, 0.25, 0, 0], 'resampleAudio 2 → 4 Hz：每两个样本之间插一个')
      t.eq(resampleAudio([1, 2, 3], 48000, 48000).length, 3, '同采样率原样')
      t.truthy(throws(() => resampleAudio([1], 0, 1)), '采样率必须为正')
      // WAV 编解码往返
      const sine = synthAudio({ kind: 'triangle', freq: 440, seconds: 0.25, sampleRate: tt.wav.sampleRate })
      const wav = encodeWav(sine, tt.wav.sampleRate)
      const info: WavInfo = wavInfo(wav)
      t.eq(resampleAudio(sine, tt.wav.sampleRate, 48000).length, Math.round((sine.length * 48000) / tt.wav.sampleRate), '浏览器壳用它把 11025 / 22050 的样本送到 48000 的 AudioContext（WebAudio.load）')
      const dec: DecodedWav = decodeWav(wav)
      t.eq(dec.info, { ...info, dataBytes: sine.length * 2 }, 'decodeWav.info 与 wavInfo 一致')
      t.eq([dec.samples.length, dec.data.length, wav.length], [sine.length, sine.length * 2, 44 + sine.length * 2], '样本 / PCM 字节 / 文件长度')
      let maxErr = 0
      for (let i = 0; i < sine.length; i++) maxErr = Math.max(maxErr, Math.abs(dec.samples[i]! - sine[i]!))
      t.lt(maxErr, 2 / 32768, '样本往返误差 < 2 LSB')
      t.eq(hashBytes(dec.data), hashBytes(wav.subarray(44)), 'PCM 字节哈希 = 清单里的哈希')
      t.truthy(throws(() => decodeWav(new Uint8Array(8))), '非 WAV 抛错')
      const notPcm = wav.slice()
      notPcm[34] = 8
      t.truthy(throws(() => decodeWav(notPcm)), '8 位 WAV 抛错')
      // 波形图
      const wave = waveformImage(theme.samples)
      t.eq([wave.w, wave.h, getPixel(wave, 0, 0)], [1024, 640, 0xffffff], '波形图 1024×640 白底')
      t.eq(waveformImage(theme.samples, { width: 300, height: 150 }).w, 300, '可指定尺寸')
      t.truthy(throws(() => waveformImage(theme.samples, { width: 1200 })), '超 1100px 抛错')
      t.truthy(throws(() => waveformImage([], {})), '空样本抛错')
      // 运行时合成音效（sounds.yaml）：四种波形 + triangle
      const sounds = t.world.data.get<SoundsData>('sounds')
      const stats = t.world.blackboard.get('audioStats') as Record<string, { peak: number; clipped: number; seconds: number }>
      t.eq(Object.keys(stats).sort(), Object.keys(sounds).sort(), '每个音效都有分析')
      for (const [k, spec] of Object.entries(sounds)) {
        const opts: SynthOptions = { ...spec, sampleRate: tt.wav.sampleRate }
        const a: AudioAnalysis = analyzeAudio(synthAudio(opts, new Rng(1)), tt.wav.sampleRate)
        t.lte(a.peak, (spec.volume ?? 0.8) + 1e-6, `${k}: peak ≤ 音量上限`)
        t.eq([a.clipped, a.samples, a.silenceRatio < 0.5], [0, Math.round(spec.seconds * tt.wav.sampleRate), true], `${k}: 0 削波 / 样本数 / 不是静音`)
        const kind: SynthKind = spec.kind
        t.truthy(['sine', 'square', 'saw', 'triangle', 'noise'].includes(kind), `${k}: ${kind}`)
      }
      t.eq(analyzeAudio([0.5, 1, -1, 0], 1).clipped, 2, 'analyzeAudio 数 |s| ≥ 1 的样本')
      t.truthy(throws(() => wavInfo(new Uint8Array(8))), 'wavInfo 非 WAV 抛错')
    },
  }),
  defineProbe({
    id: 'forge_manifest_continuity',
    ticks: 1,
    setup,
    expect: (s, t) => {
      const spec: ForgeSpec = s.forge.spec
      t.eq(validateForgeSpec(spec), [], 'forge.yaml 规格合法')
      t.eq([spec.version, spec.seed, spec.sampleRate, spec.images.map((x) => x.key), spec.audio.map((x) => x.key)], [1, 7, 22050, ['hero', 'tiles', 'bg'], ['jump', 'pickup', 'explosion', 'theme']], '规格内容')
      // 确定性：再跑一遍 → 同哈希 / 同字节
      const opts: ForgeOptions = { imageGens: generators, review: true }
      const again = runForge(spec, opts)
      t.eq(again.images.map((i) => i.hash), s.forge.images.map((i) => i.hash), 'runForge 确定性（像素哈希）')
      t.eq(again.audio.map((a) => a.hash), s.forge.audio.map((a) => a.hash), 'runForge 确定性（PCM 哈希）')
      t.eq(hashBytes(again.images[0]!.png), hashBytes(s.forge.images[0]!.png), 'PNG 字节级一致')
      t.eq(hashBytes(again.audio[0]!.wav), hashBytes(s.forge.audio[0]!.wav), 'WAV 字节级一致')
      t.eq([again.ok, s.forge.images[0]!.review, again.images[0]!.review !== null], [true, null, true], 'review 开关：页面关（不需要），gen 开')
      t.eq(again.images.map((i) => [i.review!.w, i.review!.h]), [[777, 142], [292, 110], [260, 270]], '联系表尺寸：hero 6 格 8×、tiles 3×、bg 8×')
      t.eq(again.audio.map((a) => [a.review!.w, a.review!.h]), [[1024, 640], [1024, 640], [1024, 640], [1024, 640]], '每个音效一张波形图')
      // 清单
      const manifest: ForgeManifest = s.forge.manifest
      t.eq([manifest.version, manifest.seed, manifest.sampleRate], [1, 7, 22050], '清单头')
      t.eq(manifest.images.map((e) => [e.key, e.file, e.w, e.h, e.frames, e.bytes]), s.forge.images.map((i) => [i.key, i.file, i.w, i.h, i.frames, i.png.length]), '图像条目 = 尺寸 / 帧数 / PNG 字节数')
      t.eq(manifest.audio.map((e) => [e.key, e.file, e.seconds, e.loop]), [['jump', 'jump.wav', 0.15, false], ['pickup', 'pickup.wav', 0.2, false], ['explosion', 'explosion.wav', 0.4, false], ['theme', 'theme.wav', 4, true]], '音频条目（时长取毫秒）')
      t.truthy(manifest.images.every((e, i) => e.hash === s.forge.images[i]!.hash) && manifest.audio.every((e, i) => e.hash === s.forge.audio[i]!.hash), '清单哈希 = 生成结果哈希')
      const entry: ForgeManifestEntry = manifest.images[0]!
      t.eq([entry.key, entry.generator, entry.frames, entry.w, entry.h], ['hero', 'hero', 6, 96, 16], '清单条目带生成器名 / 帧数 / 尺寸（check 据此重跑生成器）')
      const files = [...s.forge.images.map((i) => ({ key: i.key, hash: i.hash, bytes: i.png.length })), ...s.forge.audio.map((a) => ({ key: a.key, hash: a.hash, bytes: a.wav.length }))]
      t.eq(checkForgeManifest(manifest, files), [], 'checkForgeManifest：7 个文件全一致')
      t.eq(checkForgeManifest(manifest, files.filter((f) => f.key !== 'theme')), ['theme: 文件缺失或未读取（theme.wav）'], '缺文件')
      t.eq(checkForgeManifest(manifest, files.map((f) => (f.key === 'hero' ? { ...f, hash: 'deadbeef' } : f))), [`hero: 文件哈希 deadbeef ≠ 清单 ${s.forge.images[0]!.hash}（文件被改过或没重新 gen）`], '哈希不符')
      t.eq(checkForgeManifest(manifest, files.map((f) => (f.key === 'hero' ? { ...f, bytes: 1 } : f))), [`hero: 文件 1 B ≠ 清单 ${s.forge.images[0]!.png.length} B`], '字节数不符')
      t.eq(checkForgeManifest(manifest, [...files, { key: 'stale', hash: '0', bytes: 0 }]), ['stale: 文件存在但清单里没有（重新 gen 或删掉）'], '多余文件')
      // 清单 diff：换 seed 只有吃 rng 的资产变
      const reseeded = runForge({ ...spec, seed: 8 }, { imageGens: generators, review: false })
      const diff: ManifestDiff = diffManifests(manifest, reseeded.manifest)
      t.eq(diff, { added: [], changed: ['image:tiles', 'audio:explosion', 'audio:theme'], removed: [], unchanged: ['image:hero', 'image:bg', 'audio:jump', 'audio:pickup'] }, '换 seed：tiles 斑点 / explosion 噪声 / theme 鼓点变了，其余不变')
      t.eq(diffManifests(null, manifest).added.length, 7, '首版：全部 added')
      const dropped = runForge({ ...spec, audio: spec.audio.slice(0, 1) }, { imageGens: generators, review: false })
      t.eq([diffManifests(manifest, dropped.manifest).removed, diffManifests(dropped.manifest, manifest).added], [['audio:pickup', 'audio:explosion', 'audio:theme'], ['audio:pickup', 'audio:explosion', 'audio:theme']], '删 / 加资产')
      // 坏规格 / 未知生成器 / 预算失败 → ok=false，问题带 key
      const bad: ForgeSpec = { ...spec, images: [{ key: 'Bad', file: 'x.exe', generator: 'frames', w: 0, h: 16, frames: 2, keepFrames: 3 }], audio: [{ key: 'Bad', file: 'y.wav', generator: 'jump', seconds: 0 }] }
      t.eq(validateForgeSpec(bad), ['images: key 非法 "Bad"（小写字母 / 数字 / _ / -）', 'Bad: 文件名 x.exe 必须以 .png 结尾', 'Bad: w / h 必须为正', 'Bad: keepFrames 3 > frames 2', 'audio: key 非法 "Bad"（小写字母 / 数字 / _ / -）', 'audio: key 重复 Bad', 'Bad: seconds 必须为正'], 'validateForgeSpec 一次列出全部问题')
      t.eq(validateForgeSpec({ ...spec, images: [{ key: 'a', file: 'a.png', generator: 'frames', w: 4, h: 4, keepFrames: 1 }], audio: [] }), ['a: keepFrames 需要多帧精灵表（frames > 1）'], 'keepFrames 要多帧')
      t.eq(validateForgeSpec({ ...spec, images: [{ key: 'a', file: 'a.png', generator: 'frames', w: 4, h: 4, budget: { alphaMin: 0.9, alphaMax: 0.1 } }], audio: [] }), ['a: budget.alphaMin > alphaMax'], '预算区间矛盾')
      t.eq(validateForgeSpec({ version: 2, seed: 0, images: [], audio: [] } as unknown as ForgeSpec), ['version 必须是 1，得到 2'], '版本不对')
      const unknown = runForge({ ...spec, images: [{ key: 'x', file: 'x.png', generator: 'nope', w: 4, h: 4 }], audio: [{ key: 'y', file: 'y.wav', generator: 'nope', seconds: 0.1 }] }, { imageGens: generators, review: false })
      t.eq([unknown.ok, unknown.issues, unknown.images, unknown.audio], [false, ['x: unknown image generator "nope"', 'y: unknown audio generator "nope"'], [], []], '未知生成器')
      const tight = runForge({ ...spec, images: [{ key: 'hero', file: 'hero.png', generator: 'hero', w: 16, h: 16, frames: 6, budget: { paletteMax: 3 } }], audio: [] }, { imageGens: generators, review: false })
      t.eq([tight.ok, tight.issues], [false, ['hero: paletteSize 6 > 3']], '预算不过 → ok=false（gen 据此一个文件都不写）')
      const wrongSize: ImageGen = () => createPixels(5, 4)
      t.eq(runForge({ ...spec, images: [{ key: 'a', file: 'a.png', generator: 'mine', w: 4, h: 4, frames: 2 }], audio: [] }, { imageGens: { mine: wrongSize }, review: false }).issues[0], 'a: 精灵表尺寸 5x4 ≠ 2 × 4x4', '生成器返回尺寸不对')
      t.eq(Object.keys(FORGE_GENERATORS).sort(), ['frames', 'placeholder', 'tileset'], '内置图像生成器')
      t.eq(Object.keys(AUDIO_GENERATORS).sort(), ['bgm', 'explosion', 'hurt', 'jump', 'pickup'], '内置音频配方')
      t.eq(Object.keys(generators), ['hero'], '项目自定义生成器在 forge.ts')
      t.truthy(throws(() => makeSheet([createPixels(2, 2), createPixels(3, 2)])) && throws(() => makeSheet([])), 'makeSheet：帧尺寸不一致 / 空帧抛错')
    },
  }),
  defineProbe({
    id: 'sfx_playthrough',
    ticks: 14,
    inputs: [key(1, 'a', 'down'), key(2, 'a', 'up'), key(3, 'b', 'down'), key(4, 'b', 'up'), key(5, 'x', 'down'), key(6, 'x', 'up'), key(7, 'y', 'down'), key(8, 'y', 'up'), key(11, 'y', 'down'), key(12, 'y', 'up')],
    setup,
    expect: (_s, t) => {
      const sink = audioSinkOf(t.world) as SilentAudio
      t.truthy(sink instanceof SilentAudio, '无头 sink = SilentAudio')
      t.eq([t.world.blackboard.get('audioPlayed'), t.world.blackboard.get('audioDropped'), t.world.blackboard.get('audioUnlocked')], [3, 0, true], 'jump / pickup / explosion 各播一次，首次按键解锁')
      t.eq([sink.plays('jump'), sink.plays('pickup'), sink.plays('explosion')], [1, 1, 1], 'sink 日志按 key 计数')
      t.eq(sink.entries('bgm').map((e) => e.key ?? null), ['theme', null], 'BGM：y 开 → 再按 y 停')
      t.eq(t.world.blackboard.get('bgm'), null, '停了')
      requestSfx(t.world, 'jump', 'music')
      requestBgm(t.world, 'theme')
      t.world.step()
      t.eq([t.world.blackboard.get('audioPlayed'), sink.plays('jump'), t.world.blackboard.get('bgm')], [4, 2, 'theme'], '直接 requestSfx / requestBgm 也走同一条队列')
      t.eq(sink.entries('bgm').length, 3, 'bgm 变化才交给 sink')
      requestBgm(t.world, 'theme')
      t.world.step()
      t.eq(sink.entries('bgm').length, 3, '同一首 bgm 不重复下发')
      attachAudio(t.world, new SilentAudio(), { volume: { sfx: 0 } })
      t.eq([t.world.blackboard.get('audioDropped'), t.world.blackboard.get('audioVolume')], [0, { master: 1, sfx: 0, music: 0.5 }], 'attachAudio 换 sink 并同步设置')
      requestSfx(t.world, 'jump')
      t.world.step()
      t.eq(t.world.blackboard.get('audioDropped'), 1, 'sfx 音量 0 → 丢弃')
      t.eq((audioSinkOf(t.world) as SilentAudio).plays('jump'), 0, '新 sink 没播过')
      t.eq(audioSystem().name, 'audio', 'audioSystem 在场景里（最后一个 sim 系统）')
      t.eq(t.world.data.get<SoundsData>('sounds') !== undefined, true, 'sounds.yaml 仍在')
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

function fillWith(src: PixelBuffer, color: number): PixelBuffer {
  const out = createPixels(src.w, src.h)
  for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) if (getAlpha(src, x, y) > 0) setPixel(out, x, y, color)
  return out
}
