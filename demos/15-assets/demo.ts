import {
  MemoryStorage, PrefixStorage, Rng, SilentAudio, Visual, analyzeAudio, atlasOverlaps, attachAudio, audioSystem, composeAtlas, defineScene, defineSystem, hashPixels, makePlaceholder, packAtlas,
  requestBgm, requestSfx, runForge, sliceSheet, synthAudio, validateManifest,
  type AtlasItem, type ForgeResult, type ForgeSpec, type PixelBuffer, type StorageBridge, type SynthOptions, type World,
} from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import type { ComponentDefBase } from '@neg/engine'
import { bots } from './bots'
import { generators } from './forge'
import { probes } from './probes'
import { view } from './view'
import type { ManifestData, SoundsData, TuningData } from './content'

/**
 * 15-assets —— 资产管线：
 * 锻造：data/forge.yaml → runForge（生成 → 探针 → 预算 → PNG / WAV 字节 → 哈希清单 → 联系表 / 波形图），与 `neg assets gen` 同一份代码；
 *   hero 由 forge.ts 的自定义生成器画（一个角色 = 一个生成器 = 一张图集），tiles 用内置生成器，音效走 ege 配方；
 *   bg 是外部文件资产（generator: file：人 / 生图模型交付 raw/bg.png）—— 无头跑时跳过并用占位符，页面从 assets/ 换入真文件（游戏代码只认 key）。
 * 清单校验（assets.json 故意带 3 个问题）→ 占位符（同 seed 同像素）→ 精灵表切片 → 货架打包 + 合成图集 → 合成音效 + 分析 + WAV → 带前缀的存档。
 * 像素 / 样本 / 图集 / 锻造结果放 blackboard 私有键（表现层读取上传纹理）；计数镜像到公开键（进哈希）。
 * 浏览器壳把 assets/ 里落盘的 PNG / WAV 与 manifest.json fetch 回来：文件 ↔ 清单、生成器 ↔ 清单 逐哈希核对（files N/N match），并用文件里的样本出声。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

export function forgeOf(world: World): ForgeResult {
  return world.blackboard.get('_forge') as ForgeResult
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

const db = (v: number): string => `${v >= 0 ? '' : ''}${v.toFixed(1)} dB`

export const scene = defineScene({
  name: '15-assets',
  systems: [
    defineSystem('sim', 'assetsView', (world) => {
      const st = world.blackboard.get('_row') as { frames: number[]; count: number }
      const cur = Math.floor(world.tick / 8) % st.count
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
    // 锻造出来的音效接入引擎：L0 只"请求"，audioSystem 决定交付（无头 = SilentAudio 日志，浏览器 = WebAudio）
    defineSystem('sim', 'sfx', (world) => {
      const inp = world.input
      if (inp.pressed.a) requestSfx(world, 'jump')
      if (inp.pressed.b) requestSfx(world, 'pickup')
      if (inp.pressed.x) requestSfx(world, 'explosion')
      if (inp.pressed.y) requestBgm(world, world.blackboard.get('bgm') === 'theme' ? null : 'theme')
    }),
    audioSystem(),
  ],
  setup(world) {
    const t = tuning(world)
    // 存档：内存存储 + 前缀（浏览器壳换成 localStorage 包装）
    world.blackboard.set('_storage', new PrefixStorage(new MemoryStorage(), t.storage.prefix))
    touchStorage(world)
    attachAudio(world, new SilentAudio())
    const pixels = new Map<string, PixelBuffer>()
    // 清单校验：assets.json 带 3 个预置问题；assets.fixed.json 是修好的版本
    const manifest = world.data.get<ManifestData>('assets')
    const files = world.data.get<string[]>('files')
    const issues = validateManifest(manifest, { files })
    const fixed = validateManifest(world.data.get<ManifestData>('assets.fixed'), { files })
    world.blackboard.set('manifestIssues', issues.map((i) => `${i.kind}:${i.key}`))
    world.blackboard.set('fixedIssues', fixed.length)
    // 占位符
    const hashes: Record<string, string> = {}
    t.placeholders.forEach((spec, i) => {
      const buf = makePlaceholder(spec, new Rng(t.seed + i))
      pixels.set(spec.key, buf)
      hashes[spec.key] = hashPixels(buf)
      world.spawnFrom('sprite', { Position: { x: t.layout.placeholders.x + i * t.layout.placeholders.gap, y: t.layout.placeholders.y }, Visual: { key: spec.key } })
    })
    world.blackboard.set('placeholderHashes', hashes)
    world.blackboard.set('placeholderCount', t.placeholders.length)
    // 锻造：forge.yaml → 生成 → 探针 → 预算（neg assets gen 落盘的就是这份输出）。
    // 无头场景没有文件系统：外部文件资产（generator: file）被跳过 → 用占位符顶上，浏览器壳再把 assets/ 里的真文件换进来
    const forge = runForge(world.data.get<ForgeSpec>('forge')!, { imageGens: generators, review: false })
    world.blackboard.set('_forge', forge)
    const fileAssets = forge.spec.images.filter((x) => x.generator === 'file').length + forge.spec.audio.filter((x) => x.generator === 'file').length
    world.blackboard.set('forgeAssets', forge.spec.images.length + forge.spec.audio.length)
    world.blackboard.set('forgeFiles', fileAssets)
    world.blackboard.set('forgeSkipped', forge.skipped.length)
    world.blackboard.set('forgeIssues', forge.issues.length)
    const heroSpec = forge.spec.images.find((s) => s.key === 'hero')!
    const hero = forge.images.find((i) => i.key === 'hero')!
    const heroFrames = sliceSheet(hero.buf, heroSpec.w, heroSpec.h)
    world.blackboard.set('_heroFrames', heroFrames)
    world.blackboard.set('heroHash', hero.hash)
    world.blackboard.set('heroPalette', hero.probe.paletteSize)
    world.blackboard.set('heroAlpha', Math.round(hero.probe.alphaRatio * 100) / 100)
    world.blackboard.set('heroMinDiff', Math.min(...hero.probe.frameDiffs))
    world.blackboard.set('frameCount', heroFrames.length)
    const row = heroFrames.map((f, i) => {
      pixels.set(`hero_${i}`, f)
      return world.spawnFrom('sprite', { Position: { x: t.layout.hero.x + i * t.layout.hero.gap, y: t.layout.hero.y }, Visual: { key: `hero_${i}` } })
    })
    world.blackboard.set('_row', { frames: row, count: heroFrames.length })
    // tiles（生成）/ bg（外部文件：无头时用棋盘占位，页面从 assets/bg.png 换入）
    const bgSpec = forge.spec.images.find((x) => x.key === 'bg')!
    const bgPixels = forge.images.find((i) => i.key === 'bg')?.buf ?? makePlaceholder({ w: bgSpec.w, h: bgSpec.h, kind: 'checker', colors: [0x1e293b, 0x334155], cell: 8 }, new Rng(1))
    for (const key of ['tiles', 'bg']) {
      const img = forge.images.find((i) => i.key === key)
      const buf = img?.buf ?? bgPixels
      pixels.set(key, buf)
      const w = key === 'tiles' ? 96 : 32
      world.spawnFrom('sprite', { Position: { x: t.layout.tiles.x + (key === 'tiles' ? w / 2 : 96 + 12 + w / 2), y: t.layout.tiles.y + w / 2 }, Visual: { key } })
    }
    world.blackboard.set('bgHandmade', forge.images.some((i) => i.key === 'bg'))
    const tiles = forge.images.find((i) => i.key === 'tiles')!
    world.blackboard.set('tilesPalette', tiles.probe.paletteSize)
    // 图集：hero 帧 + 占位符 + tiles → 货架打包 → 合成整张图集像素（表现层一次上传，再切子纹理）；外部文件资产不进图集（它单独显示）
    const items: AtlasItem[] = [
      ...heroFrames.map((_f, i) => ({ key: `hero_${i}`, w: heroSpec.w, h: heroSpec.h })),
      ...t.placeholders.map((p) => ({ key: p.key, w: p.w, h: p.h })),
      { key: 'tiles', w: tiles.w, h: tiles.h },
    ]
    const atlas = packAtlas(items, { maxW: t.atlas.maxW, maxH: t.atlas.maxH, padding: t.atlas.padding })
    world.blackboard.set('_atlas', atlas)
    const overlaps = atlasOverlaps(atlas.rects)
    const atlasBuf = composeAtlas(pixels, atlas)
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
    world.blackboard.set('_pixels', pixels)
    // 音频指标镜像（HUD / 约束）
    const audioDb: Record<string, number> = {}
    const audioSeam: Record<string, number> = {}
    for (const a of forge.audio) {
      audioDb[a.key] = Math.round(a.probe.rmsDb * 10) / 10
      audioSeam[a.key] = Math.round(a.probe.loopSeamJump * 1000) / 1000
    }
    world.blackboard.set('audioDb', audioDb)
    world.blackboard.set('audioSeam', audioSeam)
    // 运行时合成音效（sounds.yaml）：分析 + WAV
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
    const wav = forge.audio[0]!.wav
    world.blackboard.set('wavBytes', wav.length)
    world.blackboard.set('wavSampleRate', forge.audio[0]!.sampleRate)
    // 标签
    label(world, `manifest: ${issues.length} issues (fixed: ${fixed.length})`, t.layout.placeholders.y - 24, 0xfbbf24)
    label(world, `forge seed ${forge.spec.seed}: ${forge.spec.images.length + forge.spec.audio.length} assets (${fileAssets} 外部文件) · ${forge.issues.length} issues`, 160, 0xfbbf24)
    label(world, `hero ${hero.w}×${hero.h}×${hero.frames}: alpha ${world.blackboard.get('heroAlpha')} · palette ${hero.probe.paletteSize} · frame diffs ≥ ${world.blackboard.get('heroMinDiff')}`, 174, 0xcbd5e1)
    label(world, `tiles palette ${tiles.probe.paletteSize} · bg: 外部文件 raw/${bgSpec.file}（页面从 assets/ 加载）· atlas ${atlas.w}×${atlas.h}: ${atlas.rects.length} rects, ${overlaps.length} overlaps`, 188, 0xcbd5e1)
    label(world, `forged audio rms: ${forge.audio.map((a) => `${a.key} ${db(audioDb[a.key]!)}`).join('  ')}`, 202, 0xcbd5e1)
    label(world, `theme seam ${audioSeam['theme']} · jump.wav ${wav.length} B @ ${forge.audio[0]!.sampleRate} Hz`, 216, 0xcbd5e1)
    label(world, `placeholders seed ${t.seed}: ${Object.values(hashes).map((h) => h.slice(0, 4)).join(' ')}`, 230, 0xcbd5e1)
    label(world, `synth peaks: ${Object.entries(stats).map(([k, v]) => `${k} ${v.peak.toFixed(2)}`).join('  ')}`, 244, 0xcbd5e1)
    label(world, `a jump · b pickup · x explosion · y bgm · a 也记一次点击（存档）`, 258, 0x94a3b8)
    // BMFont 图集字体：字形来自 assets/tiny12.png（neg font import 登记的 file 资产）
    world.spawnFrom('label', { Position: { x: 300, y: 120 }, Visual: { key: 'bmText', z: 90 }, Text: { text: 'A中', size: 0, color: 0xfbbf24, dx: 0, dy: 0 }, Tag: { value: 'bmText' } })
  },
})

function label(world: World, text: string, y: number, color: number): void {
  world.spawnFrom('label', { Position: { x: 8, y }, Text: { text, size: 10, color, dx: 0, dy: 0 } })
}

/** 像素读取（探针 / 壳）：占位符 + hero 帧 + tiles / bg + 图集 */
export function pixelsOf(world: World, key: string): PixelBuffer | undefined {
  return (world.blackboard.get('_pixels') as Map<string, PixelBuffer>).get(key)
}

export const components: ComponentDefBase[] = [] // Text / UiRect 是内置组件

export const demo: DemoDef = {
  id: '15-assets',
  title: 'Assets：资产锻造（forge.yaml → PNG / WAV）/ 清单 / 图集 / 预算 / 存储',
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
    shouldSee: [
      '第一行：三个占位符（棋盘 / 噪点 / 圆形精灵）',
      '第二行：紫斗篷角色 6 帧（idle 2 + walk 4）轮播，当前帧放大 —— 这是 forge.ts 的字符画经 forge.yaml 生成的 hero.png',
      '第三行：6×2 瓦片集 tiles.png（第二行内凹变体）+ 32×32 背景 bg.png —— 外部文件资产：页面从 assets/ 换入美术稿（raw/bg.png 缩放 + 减 16 色），截图 / 无头时是棋盘占位',
      '右侧：合成图集（hero 帧 + 占位符 + tiles 货架打包，带外框；外部文件 bg 不进图集）',
      'HUD：forge 7 assets · 0 issues · files 7/7 match（浏览器把 assets/ 里的文件解码后对哈希）· 各音效 rms dB · theme 无缝',
    ],
    try: [
      { do: '按 空格(a) / X(b) / C(x)', expect: '分别播放锻造出的 jump / pickup / explosion（首次按键解锁音频）' },
      { do: '按 V(y) 再按一次', expect: 'chiptune BGM theme 开始 / 停止（4 秒无缝循环，频率吸附）' },
      { do: '按空格后刷新页面', expect: 'HUD visits +1、clicks 保留（localStorage 前缀存储）' },
      { do: '点「运行 probe」', expect: 'PNG 往返 / 图像探针与预算 / 音频预算 / 清单延续 / 清单的 3 个预置问题 / 存储往返 全 ✓' },
      { do: '终端：neg assets gen --demo 15-assets --pretty', expect: '7 个资产全 ✓ 并写出 assets/（bg 从 raw/bg.png 加工）；改 forge.yaml 把 hero 的 paletteMax 改成 3 再跑 → 预算拒绝、一个文件都不写' },
      { do: '终端：neg assets brief --demo 15-assets', expect: 'reports/assets/15-assets/brief/ 得到每个 key 的交付合同 + 参考图；外部文件缺 license 会被 check 点名' },
    ],
  },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 45, seed: 1 },
}
