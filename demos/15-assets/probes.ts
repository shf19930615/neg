import {
  AUDIO_BUDGETS, AUDIO_GENERATORS, FORGE_GENERATORS, INFLATE_MAX_OUTPUT, PNG_MAX_DIMENSION, PNG_MAX_PIXELS, MemoryStorage, PrefixStorage, Rng, SilentAudio, Visual, analyzeAudio, atlasOverlaps, attachAudio, audioSinkOf, audioSystem, defineProbe,
  checkAudioBudget, checkForgeManifest, checkImageBudget, composeAtlas, contactSheet, createPixels, crc32, decodePng, decodeWav, deflateZlib, diffManifests, encodePng, encodeWav, fadeEdges, FileSourceUnavailable,
  fillPixels, filterLowpass, forgeRng, getAlpha, getPixel, hashBytes, hashPixels, inflateZlib, keyColor, makePlaceholder, makeSheet, mergeAudioBudget, mixAudio, normalizeAudio, packAtlas, pixelsEqual, probeImage,
  bmFontToFont, fontAtlasRects, fontHasGlyph, fontTextPixels, fontTextSize, glyphAdvance, glyphTextureKey, parseBmFont, parseFontFile,
  quantizePalette, requestBgm, requestSfx, resampleAudio, runForge, scalePixels, setPixel, sheetDiff, sliceSheet, synthAudio, synthMelody, trimSilence, trimPixels, validateForgeSpec, validateManifest,
  waveformImage, wavInfo, type BitmapFont,
  Text,
  type AssetEntry, type AssetManifest, type Atlas, type AtlasItem, type AtlasRect, type AudioAnalysis, type AudioAssetSpec, type AudioBudget, type AudioGen, type ButtonName, type DecodedWav, type ForgeManifest,
  type AudioGenContext, type FileAudioParams, type FileImageParams, type ForgeManifestEntry, type ForgeOptions, type ForgeResult, type ForgeSpec, type GeneratedAudio, type GeneratedImage, type ImageAssetSpec,
  type ImageBudget, type ImageGen,
  type ImageGenContext, type ImageProbe, type ManifestDiff, type ManifestIssue, type ManifestIssueKind, type MelodyOptions, type QuantizeResult, type TrimResult,
  type NoteSpec, type PixelBuffer, type PlaceholderKind, type PlaceholderSpec, type Probe, type ScriptedInput, type StorageBridge, type SynthKind, type SynthOptions, type WavInfo, type World,
} from '@neg/engine'
import { findTagged } from '../_shared/kit'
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

/** 替身"美术稿"：64×64 的四块渐变（远超 16 色）+ 洋红边框 —— 探针里当 raw/bg.png 的文件内容 */
function sourceImage(): PixelBuffer {
  const buf = createPixels(64, 64)
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const edge = x < 2 || y < 2 || x >= 62 || y >= 62
      setPixel(buf, x, y, edge ? 0xff00ff : (((x * 4) & 0xff) << 16 | ((y * 4) & 0xff) << 8 | (((x + y) * 2) & 0xff)) >>> 0)
    }
  }
  return buf
}
/** 模拟 neg assets gen / check 的 loadFile：只认 raw/bg.png 与 raw/hit.wav（探针用） */
function sourceLoader(extra: Record<string, Uint8Array> = {}): (src: string) => Uint8Array {
  const files: Record<string, Uint8Array> = { 'raw/bg.png': encodePng(sourceImage()), ...extra }
  return (src) => {
    const b = files[src]
    if (!b) throw new Error('源文件不存在：' + src)
    return b
  }
}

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
      t.eq(s.forge.skipped, ['bg', 'tiny12'], '外部文件资产（bg、BMFont 图集 tiny12）没有 loadFile → 跳过（不是问题）')
      t.eq([t.world.blackboard.get('forgeIssues'), t.world.blackboard.get('forgeAssets'), t.world.blackboard.get('forgeFiles'), t.world.blackboard.get('forgeSkipped'), t.world.blackboard.get('bgHandmade')], [0, 8, 2, 2, false], 'HUD forgeIssues / forgeAssets / forgeFiles / forgeSkipped；无头时 bg 是占位符')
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
      // 解码上限（外部评审抓到）：IHDR 的 w / h 是任意 32 位数、inflate 的输出曾经没有上限 —— 文件来自外部交付，页面里也解码
      t.eq([PNG_MAX_DIMENSION, PNG_MAX_PIXELS, INFLATE_MAX_OUTPUT], [4096, 1 << 24, 64 << 20], '上限：单边 4096 px、共 1677 万像素、通用 zlib 解压 64 MiB')
      const msgOf = (fn: () => unknown): string => {
        try {
          fn()
          return 'no throw'
        } catch (e) {
          return (e as Error).message
        }
      }
      const withWidth = (w: number): Uint8Array => {
        const out = png.slice()
        new DataView(out.buffer).setUint32(16, w) // 签名 8 + 长度 4 + 类型 4 → IHDR 的 width
        new DataView(out.buffer).setUint32(29, crc32(out.subarray(12, 29))) // CRC 在尺寸检查之前校验 → 重算
        return out
      }
      t.truthy(msgOf(() => decodePng(withWidth(70000))).includes('too large 70000'), 'IHDR 宽 70000 → 一读完头部就拒绝，不等分配')
      // 解压炸弹：几十个字节的 zlib 流能解出 1000 字节；调用方只允许 300
      const bomb = deflateZlib(new Uint8Array(1000))
      t.lt(bomb.length, 100, '炸弹本体很小')
      t.truthy(msgOf(() => inflateZlib(bomb, 300)).includes('larger than 300'), '解压输出超过上限 → 抛错，不再无限翻倍')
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
      // 放大到放不下：先降放大倍数（20 → 11 仍 ≤ 1100）；倍数 1 还放不下（整张 UI 卡）就按比例最近邻缩小 —— 不再抛错
      const big = contactSheet(frames, { scale: 20 })
      t.eq([big.w, big.h], [1048, 441], 'scale 20 放不下 → 自动降到 13 倍（默认 5 列 2 行）：5 × (208 + 1) + 3 宽，2 × (208 + 11) + 3 高')
      const huge = contactSheet([createPixels(1000, 1600)], { scale: 1 })
      t.eq([huge.w, huge.h], [683, 1100], '1000×1600 的面板 1 倍也放不下 → 按比例缩到 683×1100（≤ 1100），不抛错')
      t.truthy(throws(() => contactSheet([])), '没有图片 → 抛错')
    },
  }),
  defineProbe({
    id: 'tiles_atlas_compose',
    ticks: 25,
    setup,
    expect: (s, t) => {
      const tt = tuning(t.world)
      const tiles = s.forge.images.find((i) => i.key === 'tiles')!
      // bg 是外部文件资产：无头跳过 → 页面用占位符（两色棋盘）；给了 loadFile（neg assets gen / check）才从 raw/bg.png 加工出来
      const bgSpec = s.forge.spec.images.find((x) => x.key === 'bg') as ImageAssetSpec
      const bgParams = bgSpec.params as unknown as FileImageParams
      const headlessBg = pixelsOf(t.world, 'bg')!
      t.eq([s.forge.images.some((i) => i.key === 'bg'), probeImage(headlessBg).paletteSize, bgSpec.generator, bgParams.src, bgSpec.license], [false, 2, 'file', 'raw/bg.png', 'CC0'], '无头：bg 是占位棋盘；规格说它是外部文件 raw/bg.png，license CC0')
      const withFiles = runForge(s.forge.spec, { imageGens: generators, loadFile: sourceLoader() })
      const bg: GeneratedImage = withFiles.images.find((i) => i.key === 'bg')!
      t.eq([withFiles.skipped, bg.source, bg.src, bg.author, bg.license], [[], 'file', 'raw/bg.png', bgSpec.author, 'CC0'], '有 loadFile：bg 从源文件加工，清单带来源 / 作者 / license')
      t.eq([tiles.w, tiles.h, tiles.probe.alphaRatio, bg.w, bg.h, bg.probe.alphaRatio], [96, 32, 0, 32, 32, 0], 'tiles.png 96×32、bg.png 32×32（源图 64×64 缩放）：铺满型')
      t.truthy(tiles.probe.paletteSize <= 32, `瓦片集 ${tiles.probe.paletteSize} 色 ≤ 32`)
      t.truthy(bg.probe.paletteSize <= 16 && bg.probe.paletteSize > 2, `美术稿减到 ${bg.probe.paletteSize} 色（预算 ≤ 16；占位符只有 2 色）`)
      t.eq(t.world.blackboard.get('tilesPalette'), tiles.probe.paletteSize, 'HUD tilesPalette')
      t.eq(checkImageBudget(tiles.probe, { alphaMin: 0 }, tiles.png.length), [], '铺满型声明 alphaMin 0 → 通过')
      t.eq(checkImageBudget(tiles.probe, {}, tiles.png.length).map((x) => x.slice(0, 11)), ['alphaRatio '], '不声明 → 默认预算拒绝"几乎铺满"')
      t.eq([tiles.issues, bg.issues, tiles.probe.frameDiffs], [[], [], []], '单图没有帧差、无预算问题（外部文件也过同一道预算）')
      t.eq(checkImageBudget(bg.probe, { alphaMin: 0, paletteMax: 8 }, bg.png.length), ['paletteSize ' + bg.probe.paletteSize + ' > 8'], '美术稿超预算 → 预算同样拒绝（check 会红）')
      // 内置生成器 + 每资产随机流 → 复现
      const tileSpec = s.forge.spec.images.find((x) => x.key === 'tiles') as ImageAssetSpec
      const tileGen: ImageGen = FORGE_GENERATORS['tileset']!
      const phGen: ImageGen = FORGE_GENERATORS['placeholder']!
      const tileCtx: ImageGenContext = { spec: tileSpec, rng: forgeRng(s.forge.spec.seed, 'tiles') }
      t.eq(hashPixels(tileGen(tileCtx)), tiles.hash, 'FORGE_GENERATORS.tileset + forgeRng(seed, key) 复现 tiles')
      t.eq(hashPixels(phGen({ spec: { key: 'c', file: 'c.png', generator: 'placeholder', w: 32, h: 32, params: { kind: 'checker', colors: [0x1e293b, 0x334155], cell: 8 } }, rng: new Rng(1) })), hashPixels(headlessBg), '占位符 = placeholder 生成器（Rng 1）')
      t.truthy(forgeRng(7, 'tiles').next() !== forgeRng(7, 'hero').next(), '不同 key 派生不同随机流')
      t.eq(forgeRng(7, 'tiles').next(), forgeRng(7, 'tiles').next(), '同 seed 同 key 同序列')
      // 图集 = composeAtlas（货架打包结果）；外部文件资产不进图集
      const atlas: Atlas = t.world.blackboard.get('_atlas') as Atlas
      const rects: AtlasRect[] = atlas.rects
      const atlasBuf = pixelsOf(t.world, 'atlas')!
      const items: AtlasItem[] = [...rects.map((r) => ({ key: r.key, w: r.w, h: r.h }))]
      t.eq(packAtlas(items, { maxW: tt.atlas.maxW, maxH: tt.atlas.maxH, padding: tt.atlas.padding }), atlas, '打包确定性')
      t.eq(atlasOverlaps(rects), [], '图集无重叠')
      t.eq([rects.length, atlas.overflow, rects.some((r) => r.key === 'bg'), t.world.blackboard.get('atlasRects'), t.world.blackboard.get('atlasOverlaps')], [10, [], false, 10, 0], 'hero 6 + 占位符 3 + tiles = 10 个矩形（bg 是外部文件，不进图集），无 overflow')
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
      t.eq([spec.version, spec.seed, spec.sampleRate, spec.images.map((x) => x.key), spec.audio.map((x) => x.key)], [1, 7, 22050, ['hero', 'tiles', 'bg', 'tiny12'], ['jump', 'pickup', 'explosion', 'theme']], '规格内容')
      // 确定性：再跑一遍 → 同哈希 / 同字节
      const opts: ForgeOptions = { imageGens: generators, review: true }
      const again = runForge(spec, opts)
      t.eq(again.images.map((i) => i.hash), s.forge.images.map((i) => i.hash), 'runForge 确定性（像素哈希）')
      t.eq(again.audio.map((a) => a.hash), s.forge.audio.map((a) => a.hash), 'runForge 确定性（PCM 哈希）')
      t.eq(hashBytes(again.images[0]!.png), hashBytes(s.forge.images[0]!.png), 'PNG 字节级一致')
      t.eq(hashBytes(again.audio[0]!.wav), hashBytes(s.forge.audio[0]!.wav), 'WAV 字节级一致')
      t.eq([again.ok, s.forge.images[0]!.review, again.images[0]!.review !== null], [true, null, true], 'review 开关：页面关（不需要），gen 开')
      t.eq(again.images.map((i) => [i.review!.w, i.review!.h]), [[777, 142], [292, 110]], '联系表尺寸：hero 6 格 8×、tiles 3×（bg 是外部文件，无头跳过）')
      t.eq(again.audio.map((a) => [a.review!.w, a.review!.h]), [[1024, 640], [1024, 640], [1024, 640], [1024, 640]], '每个音效一张波形图')
      // 清单
      const manifest: ForgeManifest = s.forge.manifest
      t.eq([manifest.version, manifest.seed, manifest.sampleRate], [1, 7, 22050], '清单头')
      t.eq(manifest.images.map((e) => [e.key, e.file, e.w, e.h, e.frames, e.bytes]), s.forge.images.map((i) => [i.key, i.file, i.w, i.h, i.frames, i.png.length]), '图像条目 = 尺寸 / 帧数 / PNG 字节数')
      t.eq(manifest.audio.map((e) => [e.key, e.file, e.seconds, e.loop]), [['jump', 'jump.wav', 0.15, false], ['pickup', 'pickup.wav', 0.2, false], ['explosion', 'explosion.wav', 0.4, false], ['theme', 'theme.wav', 4, true]], '音频条目（时长取毫秒）')
      t.truthy(manifest.images.every((e, i) => e.hash === s.forge.images[i]!.hash) && manifest.audio.every((e, i) => e.hash === s.forge.audio[i]!.hash), '清单哈希 = 生成结果哈希')
      const entry: ForgeManifestEntry = manifest.images[0]!
      t.eq([entry.key, entry.generator, entry.frames, entry.w, entry.h, entry.source, entry.labels], ['hero', 'hero', 6, 96, 16, 'generated', ['idle', 'idle', 'walk', 'walk', 'walk', 'walk']], '清单条目带生成器名 / 帧数 / 尺寸 / 来源 / 帧序语义（check 据此重跑生成器；brief 据此写合同）')
      // 外部文件资产：有 loadFile（gen / check）才产出；清单带 source / src / author / license
      const withFiles = runForge(spec, { ...opts, loadFile: sourceLoader() })
      const bgEntry: ForgeManifestEntry = withFiles.manifest.images.find((e) => e.key === 'bg')!
      t.eq([withFiles.skipped, withFiles.manifest.images.length, bgEntry.source, bgEntry.src, bgEntry.author, bgEntry.license, bgEntry.generator], [[], 3, 'file', 'raw/bg.png', 'neg 示例（替身美术稿：一次性脚本画的渐变山景）', 'CC0', 'file'], '有 loadFile：bg 进清单，来源 / 作者 / license 齐全（发布门禁靠它）')
      t.eq(withFiles.images.map((i) => [i.review!.w, i.review!.h]), [[777, 142], [292, 110], [260, 270]], 'gen 侧的联系表：bg 8×（给 AI 看美术稿有没有脏边）')
      const files = [...s.forge.images.map((i) => ({ key: i.key, hash: i.hash, bytes: i.png.length })), ...s.forge.audio.map((a) => ({ key: a.key, hash: a.hash, bytes: a.wav.length }))]
      t.eq(checkForgeManifest(manifest, files), [], 'checkForgeManifest：6 个文件全一致（无头清单没有 bg）')
      t.eq(checkForgeManifest(manifest, files.filter((f) => f.key !== 'theme')), ['theme: 文件缺失或未读取（theme.wav）'], '缺文件')
      t.eq(checkForgeManifest(manifest, files.map((f) => (f.key === 'hero' ? { ...f, hash: 'deadbeef' } : f))), [`hero: 文件哈希 deadbeef ≠ 清单 ${s.forge.images[0]!.hash}（文件被改过或没重新 gen）`], '哈希不符')
      t.eq(checkForgeManifest(manifest, files.map((f) => (f.key === 'hero' ? { ...f, bytes: 1 } : f))), [`hero: 文件 1 B ≠ 清单 ${s.forge.images[0]!.png.length} B`], '字节数不符')
      t.eq(checkForgeManifest(manifest, [...files, { key: 'stale', hash: '0', bytes: 0 }]), ['stale: 文件存在但清单里没有（重新 gen 或删掉）'], '多余文件')
      // 清单 diff：换 seed 只有吃 rng 的资产变
      const reseeded = runForge({ ...spec, seed: 8 }, { imageGens: generators, review: false })
      const diff: ManifestDiff = diffManifests(manifest, reseeded.manifest)
      t.eq(diff, { added: [], changed: ['image:tiles', 'audio:explosion', 'audio:theme'], removed: [], unchanged: ['image:hero', 'audio:jump', 'audio:pickup'] }, '换 seed：tiles 斑点 / explosion 噪声 / theme 鼓点变了，其余不变（外部文件不受 seed 影响）')
      t.eq(diffManifests(null, manifest).added.length, 6, '首版：全部 added')
      t.eq(diffManifests(withFiles.manifest, runForge({ ...spec, seed: 8 }, { ...opts, loadFile: sourceLoader() }).manifest), { added: [], changed: ['image:tiles', 'audio:explosion', 'audio:theme'], removed: [], unchanged: ['image:hero', 'image:bg', 'audio:jump', 'audio:pickup'] }, '换 seed 不动外部文件（bg 的哈希只取决于 raw/bg.png）')
      const dropped = runForge({ ...spec, audio: spec.audio.slice(0, 1) }, { imageGens: generators, review: false })
      t.eq([diffManifests(manifest, dropped.manifest).removed, diffManifests(dropped.manifest, manifest).added], [['audio:pickup', 'audio:explosion', 'audio:theme'], ['audio:pickup', 'audio:explosion', 'audio:theme']], '删 / 加资产')
      // 坏规格 / 未知生成器 / 预算失败 → ok=false，问题带 key
      const bad: ForgeSpec = { ...spec, images: [{ key: 'Bad', file: 'x.exe', generator: 'frames', w: 0, h: 16, frames: 2, keepFrames: 3 }], audio: [{ key: 'Bad', file: 'y.wav', generator: 'jump', seconds: 0 }] }
      t.eq(validateForgeSpec(bad), ['images: key 非法 "Bad"（小写字母 / 数字 / _ / -）', 'Bad: 文件名 x.exe 必须以 .png 结尾', 'Bad: w / h 必须为正', 'Bad: keepFrames 3 > frames 2', 'audio: key 非法 "Bad"（小写字母 / 数字 / _ / -）', 'Bad: seconds 必须为正'], 'validateForgeSpec 一次列出全部问题')
      // key 在 images / audio 各自内唯一：图片与音效可以同名（金币的图和音效都叫 coin）；同一类里重复仍然报错
      const dup: ForgeSpec = { ...spec, images: [{ key: 'coin', file: 'coin.png', generator: 'frames', w: 4, h: 4 }, { key: 'coin', file: 'coin2.png', generator: 'frames', w: 4, h: 4 }], audio: [{ key: 'coin', file: 'coin.wav', generator: 'jump', seconds: 0.1 }] }
      t.eq(validateForgeSpec(dup), ['images: key 重复 coin'], '同名只查同一类')
      t.eq(validateForgeSpec({ ...spec, images: [{ key: 'a', file: 'a.png', generator: 'frames', w: 4, h: 4, keepFrames: 1 }], audio: [] }), ['a: keepFrames 需要多帧精灵表（frames > 1）'], 'keepFrames 要多帧')
      t.eq(validateForgeSpec({ ...spec, images: [{ key: 'a', file: 'a.png', generator: 'frames', w: 4, h: 4, budget: { alphaMin: 0.9, alphaMax: 0.1 } }], audio: [] }), ['a: budget.alphaMin > alphaMax'], '预算区间矛盾')
      t.eq(validateForgeSpec({ version: 2, seed: 0, images: [], audio: [] } as unknown as ForgeSpec), ['version 必须是 1，得到 2'], '版本不对')
      const unknown = runForge({ ...spec, images: [{ key: 'x', file: 'x.png', generator: 'nope', w: 4, h: 4 }], audio: [{ key: 'y', file: 'y.wav', generator: 'nope', seconds: 0.1 }] }, { imageGens: generators, review: false })
      t.eq([unknown.ok, unknown.issues, unknown.images, unknown.audio], [false, ['x: unknown image generator "nope"', 'y: unknown audio generator "nope"'], [], []], '未知生成器')
      const tight = runForge({ ...spec, images: [{ key: 'hero', file: 'hero.png', generator: 'hero', w: 16, h: 16, frames: 6, budget: { paletteMax: 3 } }], audio: [] }, { imageGens: generators, review: false })
      t.eq([tight.ok, tight.issues], [false, ['hero: paletteSize 6 > 3']], '预算不过 → ok=false（gen 据此一个文件都不写）')
      const wrongSize: ImageGen = () => createPixels(5, 4)
      t.eq(runForge({ ...spec, images: [{ key: 'a', file: 'a.png', generator: 'mine', w: 4, h: 4, frames: 2 }], audio: [] }, { imageGens: { mine: wrongSize }, review: false }).issues[0], 'a: 精灵表尺寸 5x4 ≠ 2 × 4x4', '生成器返回尺寸不对')
      t.eq(Object.keys(FORGE_GENERATORS).sort(), ['file', 'frames', 'placeholder', 'tileset'], '内置图像生成器（file = 外部源文件）')
      t.eq(Object.keys(AUDIO_GENERATORS).sort(), ['bgm', 'explosion', 'file', 'hurt', 'jump', 'pickup'], '内置音频配方（file = 外部 WAV）')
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
    id: 'file_import_pipeline',
    ticks: 1,
    setup,
    expect: (s, t) => {
      // 像素整理：缩放（区域平均 + alpha 加权）/ 减色 / 抠底色 / 裁留白
      const quad = createPixels(4, 4)
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) setPixel(quad, x, y, x < 2 ? (y < 2 ? 0xff0000 : 0x0000ff) : y < 2 ? 0x00ff00 : 0xffffff)
      const half = scalePixels(quad, 2, 2)
      t.eq([getPixel(half, 0, 0), getPixel(half, 1, 0), getPixel(half, 0, 1), getPixel(half, 1, 1)], [0xff0000, 0x00ff00, 0x0000ff, 0xffffff], 'scalePixels 4×4 → 2×2：每块取平均')
      t.eq(getPixel(scalePixels(quad, 1, 1), 0, 0), 0x808080, '四色平均')
      const dirty = createPixels(2, 1)
      setPixel(dirty, 0, 0, 0xff0000)
      setPixel(dirty, 1, 0, 0x00ff00, 0)
      t.eq([getPixel(scalePixels(dirty, 1, 1), 0, 0), getAlpha(scalePixels(dirty, 1, 1), 0, 0)], [0xff0000, 128], '透明像素的脏 RGB 不渗入（alpha 加权）')
      t.eq([scalePixels(quad, 8, 8).w, getPixel(scalePixels(quad, 8, 8), 7, 7)], [8, 0xffffff], '整数放大 = 最近邻')
      t.truthy(throws(() => scalePixels(quad, 0, 4)) && throws(() => scalePixels(quad, 1.5, 4)), '尺寸必须为正整数')
      const art = sourceImage()
      const q: QuantizeResult = quantizePalette(art, 16)
      t.eq([q.palette.length, probeImage(q.buf).paletteSize <= 16], [16, true], '64×64 渐变稿中位切分到 16 色')
      t.eq([probeImage(quantizePalette(art, 2).buf).paletteSize, quantizePalette(createPixels(3, 3), 4).palette], [2, []], '减到 2 色 / 全透明 → 空调色板')
      t.truthy(throws(() => quantizePalette(art, 0)), 'colors 必须 ≥ 1')
      const keyed = keyColor(art, 0xff00ff)
      t.eq(probeImage(keyed).bbox, { x: 2, y: 2, w: 60, h: 60 }, '抠掉洋红边框')
      t.eq(getAlpha(keyColor(art, 0xff00ff, 4), 1, 1), 0, '容差内也抠')
      t.truthy(throws(() => keyColor(art, 0xff00ff, -1)), '容差必须 ≥ 0')
      const trimmed: TrimResult = trimPixels(keyed)
      t.eq([trimmed.x, trimmed.y, trimmed.w, trimmed.h, trimmed.buf.w, trimmed.buf.h], [2, 2, 60, 60, 60, 60], '裁到不透明包围盒')
      t.truthy(throws(() => trimPixels(createPixels(2, 2))), '全透明没有可裁的')
      // 音频整理：掐静音 / 淡入淡出
      const loud = new Float32Array(2000)
      for (let i = 600; i < 1400; i++) loud[i] = 0.5
      const ts = trimSilence(loud, -40, 0.001, 1000)
      t.eq([ts.length, ts[0], ts[1]], [800 + 2, 0, 0.5], '掐掉首尾静音，两端各留 1 ms')
      t.eq(trimSilence(new Float32Array(100), -40, 0, 1000).length, 0, '全静音 → 空')
      t.eq([...fadeEdges([1, 1, 1, 1], 0.002, 1000)].map((v) => +v.toFixed(3)), [0.333, 0.667, 0.667, 0.333], '首尾线性淡入淡出')
      // file 生成器：图像（抠底色 → 裁 → 缩放 → 减色）与音频（重采样 → 掐静音 → 淡 → 归一）都从 loadFile 读源
      const hitWav = encodeWav(loud, 11025)
      const loadFile = sourceLoader({ 'raw/hit.wav': hitWav })
      const spec: ForgeSpec = {
        version: 1,
        seed: 1,
        images: [{ key: 'icon', file: 'icon.png', generator: 'file', params: { src: 'raw/bg.png', key: 0xff00ff, trim: true, scale: true, quantize: 4 }, w: 30, h: 30, budget: { alphaMin: 0, paletteMax: 4 }, author: '美术', license: 'CC0' }],
        audio: [{ key: 'hit', file: 'hit.wav', generator: 'file', params: { src: 'raw/hit.wav', trimDb: -40, normalize: 0.5 }, seconds: 0.08, author: '音效师', license: 'CC-BY' }],
      }
      const ip = spec.images[0]!.params as unknown as FileImageParams
      const ap = spec.audio[0]!.params as unknown as FileAudioParams
      t.eq([ip.src, ip.key, ip.trim, ip.scale, ip.quantize, ap.src, ap.trimDb, ap.normalize], ['raw/bg.png', 0xff00ff, true, true, 4, 'raw/hit.wav', -40, 0.5], 'file 参数类型')
      const r = runForge(spec, { loadFile })
      t.eq([r.ok, r.issues, r.skipped], [true, [], []], '外部文件资产过同一道预算')
      const icon = r.images[0]!
      t.eq([icon.w, icon.h, icon.probe.alphaRatio, icon.probe.paletteSize, icon.source, icon.src, icon.author, icon.license], [30, 30, 0, 4, 'file', 'raw/bg.png', '美术', 'CC0'], 'icon：抠掉边框 → 裁 60×60 → 缩到 30×30 → 减到 4 色；来源信息进结果')
      const hit = r.audio[0]!
      t.eq([Math.abs(hit.samples.length - 2 * (800 + 44)) <= 2, hit.probe.peak, hit.source, hit.license], [true, 0.5, 'file', 'CC-BY'], 'hit：11025 → 22050 重采样、掐静音（≈ 2 × 844 样本）、归一到 0.5')
      const headless = runForge(spec)
      t.eq([headless.ok, headless.skipped, headless.manifest.images.length, headless.manifest.audio.length], [true, ['icon', 'hit'], 0, 0], '没有 loadFile：file 资产跳过（页面无头跑），不是问题')
      const boom = runForge(spec, { loadFile: () => { throw new Error('源文件不存在') } })
      t.eq([boom.ok, boom.issues], [false, ['icon: 生成器抛错（源文件不存在）', 'hit: 生成器抛错（源文件不存在）']], '缺源文件 → 带 key 的问题（gen 不落盘）')
      const ctx: ImageGenContext = { spec: spec.images[0]!, rng: new Rng(1) }
      let caught: unknown
      try {
        FORGE_GENERATORS['file']!(ctx)
      } catch (err) {
        caught = err
      }
      t.truthy(caught instanceof FileSourceUnavailable && (caught as FileSourceUnavailable).src === 'raw/bg.png', '内置 file 生成器没有 loadFile → FileSourceUnavailable（runForge 据此跳过）')
      t.eq(validateForgeSpec({ ...spec, images: [{ key: 'a', file: 'a.png', generator: 'file', w: 4, h: 4 }], audio: [] }), ['a: file 生成器需要 params.src（源文件路径）'], 'file 生成器必须给 src')
      t.eq(validateForgeSpec({ ...spec, images: [{ key: 'a', file: 'a.png', generator: 'frames', w: 4, h: 4, frames: 2, labels: ['idle'] }], audio: [] }), ['a: labels 有 1 项，但帧数是 2'], 'labels 数 = 帧数')
      t.eq(s.forge.spec.images.find((x) => x.key === 'bg')!.license, 'CC0', 'forge.yaml 的 bg 声明了 license（gen / check 的发布门禁）')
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

  // BMFont（.fnt 文本）→ 图集字体：neg font import 写进 data/fonts.yaml 的就是这份度量；字形纹理在页面上从 assets/tiny12.png 切出
  defineProbe({
    id: 'bmfont_atlas',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      const bm = parseBmFont('info face="x" size=10\ncommon lineHeight=12 base=9\npage id=0 file="p.png"\nchar id=66 x=1 y=2 width=3 height=4 xoffset=-1 yoffset=2 xadvance=5 page=0 chnl=0\nchar id=20013 x=10 y=0 width=10 height=10 xoffset=0 yoffset=1 xadvance=11 page=0 chnl=0\n')
      t.eq([bm.size, bm.lineHeight, bm.base, bm.pages], [10, 12, 9, ['p.png']], 'parseBmFont：info / common / page')
      t.eq(bm.glyphs['B'], { x: 1, y: 2, w: 3, h: 4, xoff: -1, yoff: 2, xadv: 5 }, 'parseBmFont：char 行的矩形 / 偏移 / 步进（id = 码点）')
      t.eq(bm.glyphs['中']?.w, 10, '中文按码点 20013 落到键 中')
      const font: BitmapFont = bmFontToFont('x', bm, 'xpage')
      t.eq(fontAtlasRects(font), [
        { key: 'xpage/B', x: 1, y: 2, w: 3, h: 4 },
        { key: 'xpage/中', x: 10, y: 0, w: 10, h: 10 },
      ], 'bmFontToFont → fontAtlasRects：键 = <纹理键>/<字符>（TextureStore.fromAtlas 用它注册）')
      t.eq([fontTextSize(font, 'B中'), fontTextSize(font, '中B中').w], [{ w: 16, h: 12, lines: 1 }, 27], '图集字体尺寸：xadv 求和（含最后一个）、行高 = lineHeight')
      t.eq([glyphAdvance(font, 'B'), glyphAdvance(font, '?'), glyphTextureKey(font, '中')], [5, 10, 'xpage/中'], '步进：字形 xadv / 缺字符 = w + gap；纹理键')
      t.eq([fontHasGlyph(font, '中'), fontHasGlyph(font, '?')], [true, false], 'fontHasGlyph 对图集字体看 glyphs 表')
      t.truthy(((() => { try { fontTextPixels(font, 'B'); return false } catch { return true } })()), 'fontTextPixels 对图集字体抛错（字形是纹理，没有可数的像素）')
      // 项目里的 tiny12（neg font import 生成）：data/fonts.yaml 经 FontFile schema 校验 → parseFontFile
      const ff = parseFontFile(w.data.get('fonts'))
      const tiny: BitmapFont = ff['tiny12']!
      t.eq([Object.keys(ff), tiny.atlas?.texture, tiny.atlas?.lineHeight, tiny.atlas?.base, Object.keys(tiny.atlas?.glyphs ?? {}).sort()], [['tiny12'], 'tiny12', 14, 12, ['A', '中']], 'data/fonts.yaml 的 tiny12：图集键 = 资产 key（assets/tiny12.png）')
      t.eq(fontAtlasRects(tiny).map((r) => [r.key, r.x, r.w]), [['tiny12/A', 0, 12], ['tiny12/中', 12, 12]], 'tiny12 的子矩形')
      t.eq([tiny.atlas?.glyphs['A']?.xoff, tiny.atlas?.glyphs['A']?.yoff, tiny.atlas?.glyphs['A']?.xadv], [0, 1, 13], 'BMFont 的笔尖偏移 / 步进（视图按它摆精灵）')
      const forge = w.blackboard.get('_forge') as { spec: { images: Array<{ key: string; generator: string; license?: string }> } }
      const entry = forge.spec.images.find((x) => x.key === 'tiny12')!
      t.eq([entry.generator, entry.license?.slice(0, 3)], ['file', 'CC0'], '页图片走资产管线：forge.yaml 的 generator: file + license')
      t.eq(w.get(findTagged(w, 'bmText'), Text)?.text, 'A中', '页面上的图集字体文字（纹理在 settle 里从 assets/tiny12.png 切出）')
    },
  }),
]

function fillWith(src: PixelBuffer, color: number): PixelBuffer {
  const out = createPixels(src.w, src.h)
  for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) if (getAlpha(src, x, y) > 0) setPixel(out, x, y, color)
  return out
}
