import {
  MemoryStorage, PrefixStorage, Rng, Visual, analyzeAudio, atlasOverlaps, createPixels, defineScene, defineSystem, encodeWav, hashPixels, makePlaceholder,
  packAtlas, setPixel, sliceSheet, synthAudio, validateManifest, wavInfo, type AtlasItem, type PixelBuffer, type StorageBridge, type SynthOptions, type World,
} from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import type { ComponentDefBase } from '@neg/engine'
import { bots } from './bots'
import { probes } from './probes'
import { view } from './view'
import type { ManifestData, SoundsData, TuningData } from './content'

/**
 * 15-assets —— 资产管线（无头可测的那一半）：
 * 清单校验（assets.json 故意带 3 个问题）→ 占位符（同 seed 同像素）→ 精灵表切片 → 货架打包图集 → 合成音效 + 分析 + WAV → 带前缀的存档。
 * 像素 / 样本 / 图集放 blackboard 私有键（表现层读取上传纹理）；计数与哈希镜像到公开键（进哈希）。
 * 浏览器壳把 `_storage` 换成 localStorage 包装 → 刷新后 visits / clicks 仍在。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

interface SaveState {
  visits: number
  clicks: number
}

function storageOf(world: World): StorageBridge {
  return world.blackboard.get('_storage') as StorageBridge
}

export function readState(storage: StorageBridge): SaveState {
  const raw = storage.get('state')
  if (!raw) return { visits: 0, clicks: 0 }
  try {
    const v = JSON.parse(raw) as Partial<SaveState>
    return { visits: typeof v.visits === 'number' ? v.visits : 0, clicks: typeof v.clicks === 'number' ? v.clicks : 0 }
  } catch {
    return { visits: 0, clicks: 0 } // 损坏的存档 → 回到默认
  }
}

export function writeState(storage: StorageBridge, state: SaveState): void {
  storage.set('state', JSON.stringify(state))
}

/** 记一次访问（页面加载 / 新世界）：从存储读 → +1 → 写回 */
export function touchStorage(world: World): void {
  const s = readState(storageOf(world))
  s.visits++
  writeState(storageOf(world), s)
  world.blackboard.set('_save', s)
}

/** 帧调色板：每帧一个可区分的底色，中心一个白点 */
function frameColor(i: number): number {
  return (((0x30 + i * 12) & 0xff) << 16) | (((0x80 + i * 5) & 0xff) << 8) | ((0xc0 + i * 7) & 0xff)
}

function buildSheet(t: TuningData): PixelBuffer {
  const { cols, rows, frame, margin, spacing } = t.sheet
  const sheet = createPixels(margin * 2 + cols * frame + (cols - 1) * spacing, margin * 2 + rows * frame + (rows - 1) * spacing, 0x000000)
  let i = 0
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++, i++) {
      const x0 = margin + c * (frame + spacing)
      const y0 = margin + r * (frame + spacing)
      for (let y = 0; y < frame; y++) for (let x = 0; x < frame; x++) setPixel(sheet, x0 + x, y0 + y, frameColor(i))
      setPixel(sheet, x0 + (frame >> 1), y0 + (frame >> 1), 0xffffff)
    }
  }
  return sheet
}

export const scene = defineScene({
  name: '15-assets',
  systems: [
    defineSystem('sim', 'assetsView', (world) => {
      const st = world.blackboard.get('_row') as { frames: number[]; count: number }
      const cur = Math.floor(world.tick / 10) % st.count
      st.frames.forEach((id, i) => {
        const v = world.get(id, Visual)
        if (v) v.scale = i === cur ? 1.4 : 1
      })
      world.blackboard.set('currentFrame', cur)
      if (world.input.pressed.a) {
        const save = world.blackboard.get('_save') as SaveState
        save.clicks++
        writeState(storageOf(world), save)
      }
      world.blackboard.set('storageKeys', storageOf(world).keys?.().length ?? 0)
    }),
  ],
  setup(world) {
    const t = tuning(world)
    // 存档：内存存储 + 前缀（浏览器壳换成 localStorage 包装）
    world.blackboard.set('_storage', new PrefixStorage(new MemoryStorage(), t.storage.prefix))
    touchStorage(world)
    // 清单校验：assets.json 带 3 个预置问题；assets.fixed.json 是修好的版本
    const manifest = world.data.get<ManifestData>('assets')
    const files = world.data.get<string[]>('files')
    const issues = validateManifest(manifest, { files })
    const fixed = validateManifest(world.data.get<ManifestData>('assets.fixed'), { files })
    world.blackboard.set('manifestIssues', issues.map((i) => `${i.kind}:${i.key}`))
    world.blackboard.set('fixedIssues', fixed.length)
    // 占位符
    const pixels = new Map<string, PixelBuffer>()
    const hashes: Record<string, string> = {}
    t.placeholders.forEach((spec, i) => {
      const buf = makePlaceholder(spec, new Rng(t.seed + i))
      pixels.set(spec.key, buf)
      hashes[spec.key] = hashPixels(buf)
      world.spawnFrom('sprite', { Position: { x: t.layout.placeholders.x + i * t.layout.placeholders.gap, y: t.layout.placeholders.y }, Visual: { key: spec.key } })
    })
    world.blackboard.set('placeholderHashes', hashes)
    world.blackboard.set('placeholderCount', t.placeholders.length)
    // 精灵表 → 帧
    const sheet = buildSheet(t)
    pixels.set('sheet', sheet)
    const frames = sliceSheet(sheet, t.sheet.frame, t.sheet.frame, { margin: t.sheet.margin, spacing: t.sheet.spacing })
    world.blackboard.set('_frames', frames)
    world.blackboard.set('frameHashes', frames.map(hashPixels))
    world.blackboard.set('frameCount', frames.length)
    const row = frames.map((f, i) => {
      pixels.set(`frame_${i}`, f)
      return world.spawnFrom('sprite', { Position: { x: t.layout.frames.x + i * t.layout.frames.gap, y: t.layout.frames.y }, Visual: { key: `frame_${i}` } })
    })
    world.blackboard.set('_row', { frames: row, count: frames.length })
    world.blackboard.set('_pixels', pixels)
    // 图集：帧 + 占位符 → 货架打包 → 合成整张图集像素（表现层一次上传，再切子纹理）
    const items: AtlasItem[] = [...frames.map((_f, i) => ({ key: `frame_${i}`, w: t.sheet.frame, h: t.sheet.frame })), ...t.placeholders.map((p) => ({ key: p.key, w: p.w, h: p.h }))]
    const atlas = packAtlas(items, { maxW: t.atlas.maxW, maxH: t.atlas.maxH, padding: t.atlas.padding })
    world.blackboard.set('_atlas', atlas)
    const overlaps = atlasOverlaps(atlas.rects)
    const atlasBuf = createPixels(atlas.w, atlas.h)
    for (const r of atlas.rects) {
      const src = pixels.get(r.key)!
      for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) atlasBuf.data.set(src.data.subarray((y * r.w + x) * 4, (y * r.w + x) * 4 + 4), ((r.y + y) * atlas.w + r.x + x) * 4)
    }
    pixels.set('atlas', atlasBuf)
    world.blackboard.set('atlasBytes', atlasBuf.data.length)
    world.blackboard.set('atlasW', atlas.w)
    world.blackboard.set('atlasH', atlas.h)
    world.blackboard.set('atlasRects', atlas.rects.length)
    world.blackboard.set('atlasOverlaps', overlaps.length)
    world.blackboard.set('atlasOverflow', atlas.overflow)
    const ax = t.layout.atlas.x
    const ay = t.layout.atlas.y
    world.spawnFrom('box', { Position: { x: ax + atlas.w / 2, y: ay + atlas.h / 2 }, Visual: { key: 'atlasBg' }, UiRect: { interactive: false, ax: 0.5, ay: 0.5, ox: 0, oy: 0, w: atlas.w, h: atlas.h, disabled: false } })
    for (const r of atlas.rects) world.spawnFrom('sprite', { Position: { x: ax + r.x + r.w / 2, y: ay + r.y + r.h / 2 }, Visual: { key: r.key, z: 2 } })
    // 合成音效：分析 + WAV
    const sounds = world.data.get<SoundsData>('sounds')
    const stats: Record<string, { peak: number; clipped: number; seconds: number }> = {}
    const samples = new Map<string, Float32Array>()
    for (const [key, spec] of Object.entries(sounds)) {
      const s = synthAudio({ ...spec, sampleRate: t.wav.sampleRate } as SynthOptions, new Rng(1))
      samples.set(key, s)
      const a = analyzeAudio(s, t.wav.sampleRate)
      stats[key] = { peak: a.peak, clipped: a.clipped, seconds: a.seconds }
    }
    world.blackboard.set('_samples', samples)
    world.blackboard.set('audioStats', stats)
    const wav = encodeWav(synthAudio({ kind: 'sine', freq: 440, seconds: 0.25, sampleRate: t.wav.sampleRate }), t.wav.sampleRate)
    const info = wavInfo(wav)
    world.blackboard.set('_wav', wav)
    world.blackboard.set('wavBytes', wav.length)
    world.blackboard.set('wavSampleRate', info.sampleRate)
    world.blackboard.set('wavBits', info.bits)
    // 标签
    label(world, `manifest: ${issues.length} issues (fixed: ${fixed.length})`, t.layout.placeholders.y - 24, 0xfbbf24)
    label(world, `placeholders seed ${t.seed}: ${Object.values(hashes).map((h) => h.slice(0, 4)).join(' ')}`, t.layout.placeholders.y + 28, 0xcbd5e1)
    label(world, `sheet ${t.sheet.cols}×${t.sheet.rows} → ${frames.length} frames`, t.layout.frames.y - 22, 0xcbd5e1)
    label(world, `atlas ${atlas.w}×${atlas.h}: ${atlas.rects.length} rects, ${overlaps.length} overlaps, overflow ${atlas.overflow.length}`, ay - 16, 0xcbd5e1)
    label(world, `synth peaks: ${Object.entries(stats).map(([k, v]) => `${k} ${v.peak.toFixed(2)}`).join('  ')}`, 230, 0xcbd5e1)
    label(world, `wav ${wav.length} B · ${info.sampleRate} Hz · ${info.bits} bit`, 276, 0xcbd5e1)
  },
})

function label(world: World, text: string, y: number, color: number): void {
  world.spawnFrom('label', { Position: { x: 8, y }, Text: { text, size: 10, color, dx: 0, dy: 0 } })
}

/** 像素读取（探针 / 壳）：占位符 + 精灵表 + 帧 */
export function pixelsOf(world: World, key: string): PixelBuffer | undefined {
  return (world.blackboard.get('_pixels') as Map<string, PixelBuffer>).get(key)
}

export const components: ComponentDefBase[] = [] // Text / UiRect 是内置组件

export const demo: DemoDef = {
  id: '15-assets',
  title: 'Assets：清单校验 / 占位符 / 图集 / 合成音效 / 存储',
  modules: ['assets', '@neg/render-pixi'],
  components,
  scene,
  view,
  viewSize: { w: 400, h: 300 },
  background: 0x0f1115,
  bots,
  probes,
  // 平衡闭环标准参数：design/constraints.ts 的区间以 runs 5 × 600 tick 的报告为依据
  // 页面验收指南（壳渲染"应看到 / 试一试"，功能验收一键跑 probes）
  guide: {
    shouldSee: ['三个占位符（棋盘 / 噪点 / 圆形精灵）', '16 帧轮播（当前帧放大）', '右下图集：全部帧 + 占位符打包在一起（带外框）', 'HUD：manifest issues / 占位符哈希 / 帧数 / 图集 / wav / visits'],
    try: [
      {
        do: '点「运行 5 个 probe」',
        expect: '清单的 3 个预置问题被抓住、图集无重叠、合成音效无削波、存储往返',
      },
      {
        do: '按空格（按钮 a）后刷新页面',
        expect: 'HUD visits +1、clicks 保留（localStorage 前缀存储）',
      },
    ],
  },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 45, seed: 1 },
}