#!/usr/bin/env node
// 新建游戏脚手架 —— 同一套模板，两种落点：
//   仓库内：pnpm new <name> "<标题>"（或 node tools/gen-game.mjs <name> "<标题>"）→ games/<name>/，壳走 games/_shared（demos 的壳）
//   仓库外：neg init <dir> "<标题>"（或 node tools/gen-game.mjs <name> "<标题>" --out <dir> --engine <引擎仓库>）
//           → <dir>/ 是一个独立的 pnpm 项目：package.json（引擎包用 pnpm link: 指回引擎仓库）、vite.config.ts、tsconfig ×3、
//             vitest / eslint 配置 —— 分层（tsconfig 无 DOM + eslint 规则本体来自 @neg/tools/lint）与确定性纪律随脚手架带出去
// 生成：demo.ts（场景 + 指南）/ bots.ts / probes.ts / view.ts / content.ts / forge.ts / design/constraints.ts / data/*.yaml /
//       web/main.ts / index.html / test/README.md / FRICTION.md（适合度测试的摩擦记录）
// 之后（仓库内）：pnpm install（首次）→ neg assets gen --game <name> → neg probe --game <name> → neg simulate --game <name> →
//                neg validate --game <name> --write-gate → neg screenshot --games --demo <name> → neg stress --games --demo <name> → neg ship --games
// 之后（仓库外）：<dir> 里 pnpm install → pnpm validate → pnpm dev / pnpm check
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, join, resolve } from 'node:path'

// ── 参数 ──────────────────────────────────────────────────────────────────────
const flags = {}
const pos = []
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i]
  if (a === '--root' || a === '--out' || a === '--engine') flags[a.slice(2)] = process.argv[++i]
  else pos.push(a)
}
const mode = flags.out ? 'project' : 'repo'
const id = String(pos[0] ?? '').toLowerCase()
const title = pos.slice(1).join(' ') || pos[0] || ''
const ENGINE = resolve(flags.engine ?? resolve(import.meta.dirname, '..'))
if (!id || !/^[a-z][a-z0-9-]*$/.test(id)) {
  console.error(`usage:\n  pnpm new <name> "<title>"                    # 仓库内 games/<name>/   (name: 小写字母 / 数字 / -)\n  neg init <dir> "<title>"                      # 仓库外的独立项目（目录名 = id）`)
  process.exit(1)
}
if (mode === 'repo' && !existsSync(join(ENGINE, 'games', '_shared'))) {
  console.error(`not an engine repo: ${ENGINE}（games/ 不存在；--root 指向 neg 仓库）`)
  process.exit(1)
}
if (mode === 'project' && !existsSync(join(ENGINE, 'packages', 'shell', 'dist', 'index.js'))) {
  console.error(`engine not built: ${ENGINE}（缺 packages/shell/dist —— 先在引擎仓库里 pnpm build）`)
  process.exit(1)
}
const root = flags.root ? resolve(flags.root) : ENGINE
const dir = mode === 'repo' ? join(root, 'games', id) : resolve(flags.out)
if (id !== basename(dir).toLowerCase() && mode === 'project') console.error(`note: id 取目录名 ${id}（目录是 "${basename(dir)}"）`)
if (existsSync(join(dir, 'demo.ts'))) {
  console.error(`game "${id}" already exists: ${dir}`)
  process.exit(1)
}
for (const d of ['data', 'web', 'test', 'design']) mkdirSync(join(dir, d), { recursive: true })
const write = (file, content) => writeFileSync(join(dir, file), content.trimStart())
const T = JSON.stringify(title)
const fwd = (p) => p.replace(/\\/g, '/')

// 仓库外项目：依赖版本钉死成引擎仓库正在用的（离线 install 能成、两边同一份）；packageManager 同样
const engineReq = createRequire(join(ENGINE, 'package.json'))
const versionOf = (name, fallback) => {
  for (const base of ['', 'demos', 'packages/tools', 'packages/core-api', 'packages/content', 'packages/shell', 'packages/render-pixi']) {
    try {
      return JSON.parse(readFileSync(engineReq.resolve(`${name}/package.json`, { paths: [join(ENGINE, base)] }), 'utf8')).version
    } catch {
      /* 下一个位置 */
    }
  }
  return fallback
}
const enginePackage = JSON.parse(readFileSync(join(ENGINE, 'package.json'), 'utf8'))
const link = (name) => `link:${fwd(join(ENGINE, 'packages', name))}`

write('demo.ts', `
import { Position, SilentAudio, Tag, Visual, attachAudio, audioSystem, clamp, defineScene, defineSystem, requestSfx, runForge, sliceSheet, type ForgeSpec, type PixelBuffer, type World } from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { bots } from './bots'
import { generators } from './forge'
import { probes } from './probes'
import { view } from './view'
import type { TuningData } from './content'

/**
 * ${id} —— ${title}
 * 脚手架：方向键 / AD 移动玩家去吃金币（空格播放锻造出的 pickup 音效）。
 * 把它改成你的游戏：系统在 demo.ts，数值在 data/tuning.yaml，美术 / 音效走 data/forge.yaml（neg assets gen）。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

/** 像素读取（探针 / 壳）：forge 产出的 player / coin */
export function pixelsOf(world: World, key: string): PixelBuffer | undefined {
  return (world.blackboard.get('_pixels') as Map<string, PixelBuffer>).get(key)
}

export const scene = defineScene({
  name: '${id}',
  systems: [
    defineSystem('sim', 'player', (world, dt) => {
      const t = tuning(world)
      world.query(Position, Tag, (_id, p, tag) => {
        if (tag.value !== 'player') return
        p.x = clamp(p.x + world.input.axes.x * t.player.speed * dt, 12, t.view.w - 12)
        if (world.input.pressed.a) requestSfx(world, 'pickup')
      })
    }),
    defineSystem('post', 'coins', (world) => {
      // 吃金币：玩家与金币重叠 → despawn + 计数（先收集再销毁：query 回调里不 despawn）
      const t = tuning(world)
      const eaten: number[] = []
      world.query(Position, Tag, (_pid, p, tag) => {
        if (tag.value !== 'player') return
        world.query(Position, Tag, (cid, c, ctag) => {
          if (ctag.value === 'coin' && Math.hypot(c.x - p.x, c.y - p.y) < t.player.radius + t.coin.radius) {
            eaten.push(cid)
            requestSfx(world, 'pickup')
          }
        })
      })
      for (const id of eaten) world.despawn(id)
      world.blackboard.set('score', Number(world.blackboard.get('score') ?? 0) + eaten.length)
    }),
    // 两帧眨眼：每 30 tick 换一帧（表现态：Visual.key 由 tick 决定，确定性）
    defineSystem('sim', 'animate', (world) => {
      const frame = Math.floor(world.tick / 30) % 2
      world.query(Position, Tag, (id, _p, tag) => {
        if (tag.value === 'player') {
          const v = world.get(id, Visual)
          if (v) v.key = 'player_' + frame
        }
      })
    }),
    defineSystem('cleanup', 'stats', (world) => {
      world.query(Position, Tag, (_id, p, tag) => {
        if (tag.value === 'player') world.blackboard.set('x', Math.round(p.x * 1000) / 1000)
      })
      world.blackboard.set('coinsLeft', (world.blackboard.get('_coinIds') as number[]).filter((id) => world.alive(id)).length)
    }),
    // 音频：L0 只请求（requestSfx），audioSystem 决定交付（无头 = SilentAudio 日志；浏览器壳换成 WebAudio）；首次按键解锁
    audioSystem(),
  ],
  isOver: (world) => world.blackboard.get('score') === 3,
  setup(world) {
    const t = tuning(world)
    attachAudio(world, new SilentAudio())
    // 资产：forge.yaml → 生成 → 探针 / 预算（neg assets gen 落盘的就是这份输出；页面从 assets/ 换入）
    const forge = runForge(world.data.get<ForgeSpec>('forge')!, { imageGens: generators, review: false })
    world.blackboard.set('_forge', forge)
    const pixels = new Map<string, PixelBuffer>()
    for (const img of forge.images) {
      // 多帧精灵表切成单帧（player_0 / player_1）：Visual.key 按 tick 切换；单图（coin）原样
      if (img.frames > 1) sliceSheet(img.buf, img.w / img.frames, img.h).forEach((f, i) => pixels.set(img.key + '_' + i, f))
      else pixels.set(img.key, img.buf)
    }
    world.blackboard.set('_pixels', pixels)
    world.blackboard.set('forgeAssets', forge.images.length + forge.audio.length)
    world.blackboard.set('forgeIssues', forge.issues.length)
    // 场景装饰：地面 + 标题 + 一排星星（画面不空白：截图健康检查要求色数 ≥ 8、墨水比 ≥ 0.5%）
    world.spawnFrom('ground', { Position: { x: t.view.w / 2, y: t.view.h - 10 } })
    world.spawnFrom('label', { Position: { x: 8, y: 16 }, Text: { text: '${title}', size: 11, color: 0xcbd5e1, dx: 0, dy: 0 } })
    t.stars.forEach(([x, y], i) => world.spawnFrom('star', { Position: { x, y }, Visual: { key: i % 2 ? 'star' : 'starWarm' } }))
    world.spawnFrom('player', { Position: { x: t.player.x, y: t.view.h / 2 } })
    const coinIds = t.coins.map(([x, y]) => world.spawnFrom('coin', { Position: { x, y }, Visual: { key: 'coin' } }))
    world.blackboard.set('_coinIds', coinIds)
    world.blackboard.set('score', 0)
  },
})

export const components = [] // 只用内置组件（Position / Visual / Tag）

export const demo: DemoDef = {
  id: '${id}',
  title: ${T},
  modules: [], // 游戏不认领引擎模块（那是 demo 的职责）
  components,
  scene,
  view,
  viewSize: { w: 400, h: 300 },
  background: 0x0f1115,
  bots,
  probes,
  guide: {
    shouldSee: ['玩家（两帧眨眼的小人）在左侧（起点 x=40，垂直居中）', '三枚金币在同一高度排成一排', 'HUD：score / x / forge 资产数'],
    try: [
      { do: '按 → 或 D 往右走，碰到金币', expect: '金币消失，HUD score +1，播放 pickup 音效（首次按键解锁音频）' },
      { do: '按空格', expect: '播放 pickup 音效（演示 requestSfx）' },
      { do: '点「运行 probe」', expect: '移动 / 吃金币 / 快照回滚 全 ✓' },
    ],
  },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 120, seed: 1, bot: 'runner' },
}
`)

write('bots.ts', `
import type { Bot } from '@neg/core-api'

/** bot 的随机只用 ctx.rng；松开 / 归零要显式给（PartialInput 是合并语义） */
export const bots: Record<string, Bot> = {
  idle: { name: 'idle', skill: 0, decide: () => ({ axes: { x: 0 } }) },
  /** 一直往右走：吃完所有金币（场景结束） */
  runner: { name: 'runner', skill: 0.8, decide: () => ({ axes: { x: 1 } }) },
}
`)

write('probes.ts', `
import { Position, Tag, defineProbe, type Probe, type World } from '@neg/engine'
import { tuning } from './demo'

interface S {
  x: number
}

const setup = (world: World): S => {
  let x = 0
  world.query(Position, Tag, (_id, p, tag) => {
    if (tag.value === 'player') x = p.x
  })
  return { x }
}

const key = (f: number, button: 'right' | 'a', phase: 'down' | 'up') => ({ f, type: 'key' as const, button, phase })

export const probes: Probe<S>[] = [
  defineProbe({
    id: 'moves_right',
    ticks: 120,
    inputs: [key(1, 'right', 'down')],
    setup,
    expect: (s, t) => {
      const speed = tuning(t.world).player.speed
      t.near(Number(t.world.blackboard.get('x')), Math.min(s.x + speed * 2, 388), 1.5, '按住 → 2 s：x ≈ 起点 + speed × 2（钳在右墙）')
    },
  }),
  defineProbe({
    id: 'coin_pickup',
    ticks: 600,
    inputs: [key(1, 'right', 'down')],
    setup,
    expect: (_s, t) => {
      t.eq(t.world.blackboard.get('score'), 3, '一直往右走吃完 3 枚金币（isOver：第 143 tick 结束）')
      t.eq((t.world.blackboard.get('_coinIds') as number[]).filter((id) => t.world.alive(id)).length, 0, '金币全部 despawn')
      t.world.step() // 最后一次拾取的请求还在队列里：audioSystem 下一个 tick 才交付
      t.eq(Number(t.world.blackboard.get('audioPlayed')), 3, '每次拾取播放一次 pickup（首次按键解锁）')
    },
  }),
  defineProbe({
    id: 'snapshot_rollback',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      const snap = w.snapshot()
      const h0 = w.hash()
      w.setInput({ axes: { x: 1 } })
      w.step()
      w.step()
      t.truthy(w.hash() !== h0, '往前走了两步：哈希变了')
      w.restore(snap)
      t.eq(w.hash(), h0, 'restore 后哈希回到快照值')
    },
  }),
  defineProbe({
    id: 'forge_budget',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      t.eq(t.world.blackboard.get('forgeIssues'), 0, 'forge.yaml 的资产预算全过')
      t.eq(t.world.blackboard.get('forgeAssets'), 3, 'player / coin 两张图 + pickup 一个音效')
    },
  }),
]
`)

write('view.ts', `
import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

/** 纹理由壳用 TextureStore.fromAtlas 上传（key = Visual.key = forge.yaml 的 key） */
const player_0: VisualSpec = { type: 'sprite', w: 16, h: 16 }
const player_1: VisualSpec = { type: 'sprite', w: 16, h: 16 }
const coin: VisualSpec = { type: 'sprite', w: 12, h: 12 }
const ground: VisualSpec = { type: 'rect', color: 0x1f2937, stroke: 0x374151, strokeWidth: 1 } // 尺寸 = UiRect
const star: VisualSpec = { type: 'circle', color: 0xe2e8f0, radius: 1.5 }
const starWarm: VisualSpec = { type: 'circle', color: 0xfbbf24, radius: 2 }
const label: VisualSpec = { type: 'text', font: 'monospace', anchor: 0 }

export const view: VisualRegistry = { player_0, player_1, coin, ground, star, starWarm, label }
`)

write('content.ts', `
import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

const PosInt = z.number().int().positive()
const Key = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, '资产 key：小写字母 / 数字 / _ / -（例如 bulb_on）')

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  player: z.object({ x: z.number(), speed: z.number().positive(), radius: z.number().positive() }),
  coin: z.object({ radius: z.number().positive() }),
  coins: z.array(z.tuple([z.number(), z.number()])),
  stars: z.array(z.tuple([z.number(), z.number()])),
})

const ImageBudget = z.object({ alphaMin: z.number().optional(), alphaMax: z.number().optional(), paletteMax: z.number().optional(), frameDiffMin: z.number().optional(), maxBytes: PosInt.optional() })
const AudioBudget = z.object({ peakMax: z.number().optional(), rmsDbMin: z.number().optional(), rmsDbMax: z.number().optional(), silenceMax: z.number().optional(), loopSeamMax: z.number().optional(), seconds: z.number().positive().optional(), secondsTol: z.number().optional(), maxBytes: PosInt.optional() })

/** 资产规格（与 @neg/engine 的 ForgeSpec 同构；外部文件资产必须 license） */
export const Forge = z.object({
  version: z.literal(1),
  seed: z.number().int(),
  sampleRate: PosInt.optional(),
  images: z.array(z.object({ key: Key, file: z.string(), generator: z.string(), w: PosInt, h: PosInt, frames: PosInt.optional(), params: z.record(z.unknown()).optional(), budget: ImageBudget.optional(), keepFrames: PosInt.optional(), labels: z.array(z.string()).optional(), author: z.string().optional(), license: z.string().optional() })),
  audio: z.array(z.object({ key: Key, file: z.string(), generator: z.string(), seconds: z.number().positive(), loop: z.boolean().optional(), role: z.enum(['sfx', 'bgm']).optional(), params: z.record(z.unknown()).optional(), budget: AudioBudget.optional(), author: z.string().optional(), license: z.string().optional() })),
})

export const schemas: SchemaMap = { tuning: Tuning, forge: Forge }
export type TuningData = z.infer<typeof Tuning>
`)

write('forge.ts', `
import { createPixels, makeSheet, setPixel, type ImageGen } from '@neg/engine'

/**
 * 自定义生成器（人做资源接入后改成 generator: file + raw/ 源文件；游戏代码只认 key）。
 * player：16×16 的两帧小人（眨眼），只能经 rng 取随机 → 同 seed 同像素。
 */
const playerFrames: ImageGen = ({ spec }) =>
  makeSheet(
    [0, 1].map((f) => {
      const buf = createPixels(spec.w, spec.h)
      const c = (x: number, y: number, color: number) => setPixel(buf, x, y, color)
      for (let y = 2; y < 8; y++) for (let x = 4; x < 12; x++) c(x, y, 0xfcd9a8) // 头
      for (let y = 8; y < 15; y++) for (let x = 3; x < 13; x++) c(x, y, 0x2563eb) // 身体
      const eye = (x: number) => (f === 0 ? c(x, 5, 0x1f2937) : c(x, 5, 0xfcd9a8)) // 第 2 帧眨眼
      eye(6)
      eye(9)
      return buf
    }),
  )

export const generators: Record<string, ImageGen> = { player: playerFrames }
`)

const assetsCmd = mode === 'project' ? 'pnpm neg assets gen --project .' : `neg assets gen --game ${id}`
write('data/tuning.yaml', `
view: { w: 400, h: 300 }
player: { x: 40, speed: 120, radius: 8 }
coin: { radius: 7 }
coins: [[140, 150], [240, 150], [340, 150]]   # x, y（与玩家同一高度：一直往右就能吃完）
stars: [[60, 50], [130, 80], [210, 40], [290, 70], [360, 45], [100, 230], [250, 250], [380, 200]]
`)

write('data/entities.yaml', `
player:
  components:
    Position: { x: 0, y: 0 }
    Visual: { key: player_0 }
    Tag: { value: player }
coin:
  components:
    Position: { x: 0, y: 0 }
    Visual: { key: coin }
    Tag: { value: coin }
ground:
  components:
    Position: { x: 0, y: 0 }
    Visual: { key: ground, z: -1 }
    UiRect: { interactive: false, ax: 0.5, ay: 0.5, ox: 0, oy: 0, w: 400, h: 20, disabled: false }
star:
  components:
    Position: { x: 0, y: 0 }
    Visual: { key: star, z: -2 }
label:
  components:
    Position: { x: 0, y: 0 }
    Visual: { key: label, z: 5 }
    Text: { text: '', size: 11, color: 0xcbd5e1, dx: 0, dy: 0 }
`)

write('data/forge.yaml', `
# 资产规格（${assetsCmd}）：player 来自 forge.ts，coin 用内置占位符，pickup 用内置配方
version: 1
seed: 3
images:
  - key: player
    file: player.png
    generator: player          # 自定义：forge.ts（两帧横排）
    w: 16
    h: 16
    frames: 2
    budget: { paletteMax: 8 }
  - key: coin
    file: coin.png
    generator: placeholder     # 内置：圆形精灵，透明底
    w: 12
    h: 12
    params: { kind: sprite, colors: [0xfbbf24, 0xb45309] }
audio:
  - { key: pickup, file: pickup.wav, generator: pickup, seconds: 0.2 }
`)

const simCmd = mode === 'project' ? 'pnpm simulate' : `neg simulate --game ${id}`
write('design/constraints.ts', `
import { defineConstraints } from '@neg/core-api'

/** 依据：${simCmd}（脚手架：runner 吃满 3 枚、停在 x ≈ 326；idle 原地 40）。改成你的游戏后按真实报告重写区间 */
export const constraints = defineConstraints('${id}', (c) => {
  c('score_mean', { bot: 'runner', note: '一直往右走吃完 3 枚金币（报告 3）' }).between(2, 3)
  c('x_mean', { bot: 'runner', note: '吃完第三枚金币时在 x ≈ 326（报告 326；isOver 后不再走）' }).between(310, 340)
  c('x_mean', { bot: 'idle', note: '不按键 → 原地（报告 40）' }).below(41)
  c('score_mean', { bot: 'idle', note: '不吃金币（报告 0）' }).below(1)
})
`)

// 壳：仓库内走 games/_shared（demos 的壳的别名）；仓库外直接用 @neg/shell 包（样式也从包里引）
const shellImport = mode === 'project' ? "import { mountGame, type HudRow, type Shell } from '@neg/shell'\nimport '@neg/shell/style.css'" : "import { mountGame, type HudRow, type Shell } from '../../_shared/web/game'"
write('web/main.ts', `
import { setAudioBridge, type PixelBuffer } from '@neg/engine'
${shellImport}
import { demo } from '../demo'
import { view } from '../view'
import entitiesJson from '../data/entities.yaml'
import forgeJson from '../data/forge.yaml'
import tuningJson from '../data/tuning.yaml'

const shell: Shell = mountGame(demo, view, {
  data: { tuning: tuningJson, entities: entitiesJson, forge: forgeJson }, // entities = 实体模板（spawnFrom）
  hud: (world): HudRow[] => [
    ['score', String(world.blackboard.get('score'))],
    ['x', String(world.blackboard.get('x'))],
    ['forge', \`\${String(world.blackboard.get('forgeAssets'))} assets · \${String(world.blackboard.get('forgeIssues'))} issues\`],
    ['keys', '← → / A D 移动 · 空格 = pickup 音效'],
  ],
})

// 纹理：forge 产出的像素上传（接人做资源后改为 fetch assets/*.png → decodePng → 对清单哈希 → fromPixels，见 15-assets）
void shell.game.ready.then(() => {
  const world = shell.game.world
  const pixels = world.blackboard.get('_pixels') as Map<string, PixelBuffer>
  for (const [key, buf] of pixels) shell.textures.fromPixels(key, buf)
  shell.renderer.refresh() // 首帧已用品红占位画过一次：纹理就位后重建视图
  // 音频：setup 里接的是 SilentAudio（无头 = 记日志，探针据此断言）；浏览器换成平台的 WebAudio，
  // 再按真实采样率注册 forge 产出的样本（首次按键 / 按下后上下文解锁，之后出声）。
  // 曾漏了 setAudioBridge：样本注册到了 WebAudio，世界却还在对 SilentAudio 说话 —— 脚手架出的游戏全是哑的
  const forge = world.blackboard.get('_forge') as { audio: Array<{ key: string; samples: Float32Array; sampleRate: number }> }
  setAudioBridge(world, shell.platform.audio)
  for (const a of forge.audio) shell.platform.audio.load(a.key, a.samples, a.sampleRate)
})
`)

const cssLink = mode === 'project' ? '' : '    <link rel="stylesheet" href="../_shared/web/style.css" />\n'
const hubLink = mode === 'project' ? '' : '      <div><a href="../index.html">← games</a></div>\n'
const viewport = mode === 'project' ? '    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />\n' : ''
write('index.html', `
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
${viewport}${cssLink}    <title>${title}</title>
  </head>
  <body>
    <!-- neg 契约：canvas#game + window.__neg.{isReady, stepTo}；样式由 @neg/shell/style.css 提供 -->
    <canvas id="game" width="400" height="300"></canvas>
    <aside>
      <h1>${id} <small id="subtitle" style="color:#8a91a0">game</small></h1>
${hubLink}      <div id="hud"></div>
    </aside>
    <script type="module" src="./web/main.ts"></script>
  </body>
</html>
`)

write('test/probes.test.ts', `
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadProject, runDemoProbes } from '@neg/core-api'

const DIR = fileURLToPath(new URL('..', import.meta.url))

describe('${id} probes', () => {
  it('全部 probe 通过且两次哈希一致', async () => {
    const p = await loadProject(DIR)
    const report = runDemoProbes(p.demo!, { data: p.content, components: p.components })
    expect(report.ok, JSON.stringify(report.probes.map((r) => ({ id: r.a.id, assertions: r.a.assertions, errors: r.a.errors })))).toBe(true)
  })
})
`)

write('FRICTION.md', `
# ${id} — 引擎适合度记录

规则：做游戏**不改引擎源码**（packages/、demos/）。每次"不得不改"或"别扭"记一行；这就是引擎的真实分数。

| # | 阶段 | 类型（bug / 别扭 / 缺能力 / 文档） | 发生了什么 | 绕过方式 | 建议 |
|---|---|---|---|---|---|
| 1 | 脚手架 | — | 第一行是示例，删掉 | — | — |

## 统计（由做游戏的会话填写）
- 首次可玩耗时：
- 引擎源码改动次数（目标 0）：
- 门禁第一次就绿：probe ☐ simulate ☐ validate ☐ screenshot ☐ stress ☐ ship ☐
- 真人试玩 10 分钟发现的 bug 数（引擎导致的 / 游戏导致的）：
`)

if (mode === 'repo') {
  write('README.md', `
# ${id} — ${title}

用 neg 做的游戏（\`pnpm new\` 脚手架）。

- 浏览器：\`corepack pnpm neg dev --games\` → http://127.0.0.1:5174/${id}/
- 无头：\`corepack pnpm neg probe --game ${id}\` / \`neg simulate --game ${id}\` / \`neg validate --game ${id} --write-gate\`
- 资产：\`corepack pnpm neg assets gen --game ${id} --pretty\`（data/forge.yaml + forge.ts → assets/；换人做资源：\`neg assets import\`）
- 门禁：\`neg screenshot --games --demo ${id}\` · \`neg stress --games --demo ${id}\` · \`neg ship --games\`
- 适合度记录：FRICTION.md（造游戏时引擎哪里别扭 —— 这是引擎改进的依据）
`)
  console.log(`✓ games/${id}  (${title})
下一步：
  corepack pnpm install                         # 首次加 games/ 工作区时
  corepack pnpm neg assets gen --game ${id} --pretty
  corepack pnpm neg probe --game ${id}
  corepack pnpm neg simulate --game ${id} && corepack pnpm neg validate --game ${id} --write-gate
  corepack pnpm neg dev --games                  # http://127.0.0.1:5174/${id}/
`)
  process.exit(0)
}

// ── 仓库外项目：自己的 package.json / vite / tsconfig / vitest / eslint ─────────────────────
const pkg = {
  name: id,
  private: true,
  type: 'module',
  description: `${title} —— 用 neg 做的独立项目（neg init 脚手架）`,
  packageManager: enginePackage.packageManager ?? 'pnpm@12',
  scripts: {
    neg: 'neg --project .',
    dev: 'neg --project . dev',
    build: 'neg --project . ship --no-smoke',
    typecheck: 'tsc -p tsconfig.json && tsc -p tsconfig.web.json && tsc -p tsconfig.test.json',
    lint: 'eslint .',
    test: 'vitest run',
    probe: 'neg --project . probe',
    simulate: 'neg --project . simulate',
    validate: 'neg --project . simulate && neg --project . validate --write-gate',
    screenshot: 'neg --project . screenshot',
    stress: 'neg --project . stress',
    ship: 'neg --project . ship',
    // 链式脚本用 corepack pnpm run（与本仓库一致：pnpm 不一定在 PATH 上）；validate 放在 test 之前 —— test/gate.test.ts 对账 design/validate.json，首次 check 时它要由 validate --write-gate 先写出来（cube-hop FRICTION #1 / #2）
    check: 'corepack pnpm run typecheck && corepack pnpm run lint && corepack pnpm run validate && corepack pnpm run test && corepack pnpm run probe && corepack pnpm run screenshot && corepack pnpm run ship',
  },
  dependencies: {
    '@neg/content': link('content'),
    '@neg/core-api': link('core-api'),
    '@neg/engine': link('engine'),
    '@neg/platform': link('platform'),
    '@neg/render-pixi': link('render-pixi'),
    '@neg/shell': link('shell'),
    zod: versionOf('zod', '^3.25'),
  },
  devDependencies: {
    '@eslint/js': versionOf('@eslint/js', '^9'),
    '@neg/tools': link('tools'),
    '@types/node': versionOf('@types/node', '^24'),
    eslint: versionOf('eslint', '^9'),
    tsx: versionOf('tsx', '^4'),
    typescript: versionOf('typescript', '^5.9'),
    'typescript-eslint': versionOf('typescript-eslint', '^8'),
    vite: versionOf('vite', '^7'),
    vitest: versionOf('vitest', '^3'),
  },
}
write('package.json', JSON.stringify(pkg, null, 2) + '\n')
// tsconfig.base.json：与引擎仓库同一份（生成时拷贝；引擎改了严格选项就在这里同步）
write('tsconfig.base.json', readFileSync(join(ENGINE, 'tsconfig.base.json'), 'utf8'))

write('tsconfig.json', `
{
  "extends": "./tsconfig.base.json",
  // 逻辑层 = L0：没有 DOM、没有 node 类型 —— demo.ts / bots.ts / probes.ts / view.ts / content.ts / forge.ts / design/
  "compilerOptions": {
    "lib": ["ES2022"],
    "types": [],
    "resolveJsonModule": true
  },
  "include": ["*.ts", "design/**/*.ts"],
  "exclude": ["web/**", "test/**", "vite.config.ts", "vitest.config.ts"]
}
`)

write('tsconfig.web.json', `
{
  "extends": "./tsconfig.base.json",
  // web 入口 + vite 配置：只有这里能碰 DOM
  "compilerOptions": {
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "types": ["node", "vite/client"],
    "resolveJsonModule": true
  },
  "include": ["web/**/*.ts", "vite.config.ts"]
}
`)

write('tsconfig.test.json', `
{
  "extends": "./tsconfig.json",
  // 测试允许 Node（所以不能与逻辑层同在一个 project 里：@types/node 会泄漏进 L0）
  "compilerOptions": {
    "types": ["node"]
  },
  "include": ["*.ts", "design/**/*.ts", "test/**/*.ts", "vitest.config.ts"]
}
`)

write('web/vite-env.d.ts', `
/// <reference types="vite/client" />

declare module '*.yaml' {
  const src: Record<string, unknown>
  export default src
}
`)

write('vite.config.ts', `
import { realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import { negContent, type NegContentOptions } from '@neg/content/vite'
import type { SchemaMap } from '@neg/content'

/**
 * 仓库外的 neg 项目：单页（index.html）+ data/*.yaml（schema 在 ./content.ts）。
 * 引擎包用 pnpm link: 指回引擎仓库（node_modules/@neg/* 是符号链接，真实路径在本项目之外）：
 *   - dev server 必须放行那个目录（server.fs.allow），否则页面拿到 403 Restricted
 *   - 链接的包不会被 vite 预构建（当作源码）；它们自己的依赖（pixi.js 等）从引擎仓库的 node_modules 解析
 *   - 改引擎源码 → 引擎仓库 pnpm build → 这里立刻生效（不用重新 install）
 */
const root = fileURLToPath(new URL('.', import.meta.url))
const require = createRequire(import.meta.url)
const engineRoot = realpathSync(require.resolve('@neg/engine')).replace(/\\\\/g, '/').split('/packages/engine/')[0]!

/**
 * content.ts 改了（给 tuning 加字段）→ 重新加载 schema、作废数据模块的缓存、整页刷新。
 * vite 只在启动时求一次配置：不这么做的话 dev server 还拿启动时的旧 zod schema 校验 data/*.yaml，新字段被悄悄剥掉 ——
 * 页面上是新代码 + 旧数据，进关第一步就读 undefined（cube-hop FRICTION #15）。
 */
function schemaHotReload(contentFile: string, schemas: SchemaMap): Plugin {
  const norm = (p: string): string => p.replace(/\\\\/g, '/')
  return {
    name: 'neg-content-schema-reload',
    apply: 'serve',
    buildStart() {
      // content.ts 只在 Node 侧（zod）用，不在浏览器的模块图里：vite 不会盯着它，得显式加进监视列表
      this.addWatchFile(contentFile)
    },
    async handleHotUpdate(ctx) {
      if (norm(ctx.file) !== norm(contentFile)) return undefined
      try {
        // 缓存键用文件的 mtime（不用 Date.now：L0 lint 禁墙钟，哪怕这里是 dev 工具）
        const next = (await import(pathToFileURL(contentFile).href + '?t=' + statSync(contentFile).mtimeMs)) as { schemas?: SchemaMap }
        for (const k of Object.keys(schemas)) delete schemas[k]
        Object.assign(schemas, next.schemas ?? {})
        for (const m of ctx.server.moduleGraph.idToModuleMap.values()) if (m.id && /\\/data\\/.*\\.(ya?ml|neg-content)$/.test(m.id)) ctx.server.moduleGraph.invalidateModule(m)
        ctx.server.ws.send({ type: 'full-reload', path: '*' })
      } catch (err) {
        ctx.server.config.logger.error('[neg-content-schema-reload] content.ts 重新加载失败：' + (err instanceof Error ? err.message : String(err)))
      }
      return []
    },
  }
}

export default defineConfig(async () => {
  const contentFile = fileURLToPath(new URL('./content.ts', import.meta.url))
  const mod = (await import(pathToFileURL(contentFile).href)) as { schemas?: SchemaMap } // Windows 绝对路径必须是 file:// URL
  const schemas = mod.schemas ?? {}
  const contentOptions: NegContentOptions = { schemasFor: () => schemas }
  return {
    root,
    base: './',
    // 两份 vite 类型（本项目的与 @neg/content 自己解析到的引擎仓库那份）在 TS 看来是两个声明：结构相同，显式转一次
    plugins: [negContent(contentOptions) as import('vite').Plugin, schemaHotReload(contentFile, schemas)],
    server: { host: '127.0.0.1', port: 5173, strictPort: false, fs: { allow: [root, engineRoot] } },
    preview: { port: 4173 },
    build: { outDir: './dist', emptyOutDir: true, target: 'es2022' },
  }
})
`)

write('vitest.config.ts', `
import { defineConfig } from 'vitest/config'

// 与引擎仓库同一条规则：@neg/* 经 package exports 解析到 dist，不让 vitest 把链接进来的包当源码内联转换
// （否则测试文件与 tsx 加载的 demo.ts 拿到不同的 engine 实例 → 组件按名字注册会分裂）。
// 运行时陷阱（墙钟 / 非种子随机）只在引擎仓库的测试进程里挂（tools/l0-trap.mjs）；这里靠 tsconfig + eslint 挡在前面。
export default defineConfig({
  test: { server: { deps: { external: [/^@neg\\//] } }, environment: 'node', testTimeout: 180_000, hookTimeout: 60_000 },
})
`)

write('eslint.config.js', `
// 分层约束（第二道防线）：规则本体来自引擎（@neg/tools/lint，与引擎仓库的 eslint.config.js 同一份），这里只说"哪些文件是哪一层"。
// 第一道防线是 tsconfig（逻辑层没有 DOM 类型），第三道在引擎仓库里（tools/verify-layering.mjs 的反证）。
import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import { LINT } from '@neg/tools/lint'

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'reports/**', 'assets/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ['**/*.ts'], rules: { '@typescript-eslint/no-explicit-any': 'off' } },

  // 逻辑层 = L0：禁 DOM / Node / 定时器 / 墙钟 / 非种子随机 / async / 动态代码（含间接写法）；根目录的 *.ts 另外禁值导入 core-api / 壳
  { files: ['*.ts', 'design/**/*.ts'], rules: LINT.logic },
  { files: ['*.ts'], rules: LINT.logicImports },

  // web 入口 / 配置 / 测试：放开；web 入口仍禁字面的非确定性（要破例须显式 disable 并写理由）
  { files: ['web/**', 'test/**', '*.config.ts'], rules: LINT.free },
  { files: ['web/**'], rules: LINT.webDeterminism },
)
`)

write('pnpm-workspace.yaml', `
# pnpm 10+ 默认不跑依赖的构建脚本且直接报错（ERR_PNPM_IGNORED_BUILDS）：esbuild（tsx / tsup 依赖）的 postinstall 要校验二进制 —— 与引擎仓库同一条
allowBuilds:
  esbuild: true
`)

write('.gitignore', `
node_modules/
dist/
*.tsbuildinfo
.vite/
*.log

# reports: 只提交视觉回归基线，其余（截图 / 报告 / 差异图 / 构建产物）是本地产物
reports/*
!reports/baseline/
reports/baseline/tmp-*
`)

write('test/gate.test.ts', `
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { checkValidationGate, loadProject, simulate, validateConstraints, type ValidationGate } from '@neg/core-api'

/**
 * 平衡闸门（与引擎仓库 games/_shared/games.test.ts 同一层）：提交的 design/validate.json 必须 pass，
 * 且约束指纹 / 数值指纹 / 每个 bot 前 2 局的终局哈希与"现在"一致 —— 改区间、改数值、改逻辑都要重跑 pnpm validate。
 */
const DIR = fileURLToPath(new URL('..', import.meta.url))

describe('${id} balance gate', () => {
  it('约束可证伪；design/validate.json 与现在的约束 / 数值 / 前两局一致', async () => {
    const p = await loadProject(DIR)
    expect(p.constraints, '有 bots 就要有 design/constraints.ts').toBeTruthy()
    const sim = p.demo!.simulate ?? { ticks: 600, runs: 2 }
    const result = simulate({ scene: p.demo!.scene, sceneKey: p.demo!.id, projectName: p.name, bots: p.bots!, botNames: sim.bots ?? Object.keys(p.bots!), runs: 2, ticks: sim.ticks ?? 600, data: p.content, components: p.components })
    expect(validateConstraints(p.constraints!, result).unfalsifiable, '有不可证伪的阈值').toEqual([])
    const gateFile = DIR + '/design/validate.json'
    const gate = existsSync(gateFile) ? (JSON.parse(readFileSync(gateFile, 'utf8')) as ValidationGate) : null
    const problems = checkValidationGate(gate, { constraints: p.constraints!, content: p.content, result, standard: { ticks: sim.ticks ?? 18_000, runs: sim.runs ?? 20 } })
    expect(problems, \`${id} 的平衡闸门：\\n  \${problems.join('\\n  ')}\`).toEqual([])
  }, 180_000)
})
`)

write('README.md', `
# ${id} — ${title}

用 neg 做的**独立项目**（\`neg init <dir> "${title}"\` 脚手架）：自己的 package.json / vite / tsconfig / 测试，
引擎包用 pnpm \`link:\` 指回引擎仓库（\`${fwd(ENGINE)}\`；改引擎源码 → 那边 \`pnpm build\` → 这里立刻生效，不用重新 install）。

首次（在本目录）：

    pnpm install        # 依赖全部钉成引擎仓库正在用的版本；离线可装
    pnpm validate       # simulate + validate --write-gate → design/validate.json（提交它：test/gate.test.ts 对账）
    pnpm dev            # http://127.0.0.1:5173/

日常：

- \`pnpm dev\`：vite dev server（data/*.yaml 热重载；页面右侧"验收指南"里可一键跑 probes）
- \`pnpm probe\` / \`pnpm simulate\` / \`pnpm validate\`：无头探针 / 平衡模拟 / 约束闸门
- \`pnpm neg assets gen --project .\`：data/forge.yaml + forge.ts → assets/（换人做资源：\`pnpm neg assets import\`）
- \`pnpm screenshot\` · \`pnpm stress\` · \`pnpm ship\`：截图健康 / 帧成本 / 生产构建 + 冒烟（产物在 dist/，报告在 reports/）
- \`pnpm check\`：typecheck + lint + validate + test + probe + screenshot + ship 一条龙（validate 在 test 前：闸门对账测试要 design/validate.json）
- 任何 neg 命令：\`pnpm neg <command>\`（= \`neg --project . <command>\`；\`--project\` 让 CLI 用本目录的 vite.config.ts 与 reports/）

纪律随脚手架带出来了：逻辑层（demo.ts / bots.ts / probes.ts / view.ts / content.ts / forge.ts、design/）是 L0 ——
tsconfig 没有 DOM / node 类型，eslint 禁墙钟 / 非种子随机 / async / 动态代码（规则本体与引擎仓库同一份：\`@neg/tools/lint\`）；只有 web/ 能碰 DOM。
- 适合度记录：FRICTION.md（造游戏时引擎哪里别扭 —— 这是引擎改进的依据）
`)

console.log(`✓ ${dir}  (${title})
下一步（在 ${dir} 里）：
  pnpm install          # 引擎包用 link: 指回 ${fwd(ENGINE)}（先在那里 pnpm build）
  pnpm validate         # simulate + validate --write-gate（写 design/validate.json，提交它）
  pnpm dev              # http://127.0.0.1:5173/
  pnpm check            # typecheck + lint + validate + test + probe + screenshot + ship
`)
