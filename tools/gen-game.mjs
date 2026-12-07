#!/usr/bin/env node
// 新建游戏脚手架：pnpm new <name> "<标题>"（或 node tools/gen-game.mjs <name> "<标题>"）
// 生成 games/<name>/：demo.ts（场景 + 指南）/ bots.ts / probes.ts / view.ts / content.ts / forge.ts / design/constraints.ts /
// data/*.yaml / web/main.ts / index.html / test/probes.test.ts / README.md / FRICTION.md（适合度测试的摩擦记录）
// 加游戏不需要改任何共享文件（入口 / schema / 测试 / hub 都按目录自动发现）。
// 之后：pnpm install（首次）→ neg assets gen --game <name> → neg probe --game <name> → neg simulate --game <name> →
//      neg validate --game <name> --write-gate → neg screenshot --games --demo <name> → neg stress --games --demo <name> → neg ship --games
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [id, title = id] = process.argv.slice(2)
if (!id || !/^[a-z][a-z0-9-]*$/.test(id)) {
  console.error('usage: pnpm new <name> "<title>"   (name: 小写字母 / 数字 / -)')
  process.exit(1)
}
const root = resolve(import.meta.dirname, '..')
const dir = join(root, 'games', id)
if (existsSync(join(dir, 'demo.ts'))) {
  console.error(`game ${id} already exists`)
  process.exit(1)
}
for (const d of ['data', 'web', 'test', 'design']) mkdirSync(join(dir, d), { recursive: true })
const write = (file, content) => writeFileSync(join(dir, file), content.trimStart())
const T = JSON.stringify(title)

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
# 资产规格（neg assets gen --game ${id}）：player 来自 forge.ts，coin 用内置占位符，pickup 用内置配方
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

write('design/constraints.ts', `
import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --game ${id} --runs 5 --ticks 600（脚手架：runner 吃满 3 枚、停在 x ≈ 326；idle 原地 40）。改成你的游戏后按真实报告重写区间 */
export const constraints = defineConstraints('${id}', (c) => {
  c('score_mean', { bot: 'runner', note: '一直往右走吃完 3 枚金币（报告 3）' }).between(2, 3)
  c('x_mean', { bot: 'runner', note: '吃完第三枚金币时在 x ≈ 326（报告 326；isOver 后不再走）' }).between(310, 340)
  c('x_mean', { bot: 'idle', note: '不按键 → 原地（报告 40）' }).below(41)
  c('score_mean', { bot: 'idle', note: '不吃金币（报告 0）' }).below(1)
})
`)

write('web/main.ts', `
import type { PixelBuffer } from '@neg/engine'
import { mountGame, type HudRow, type Shell } from '../../_shared/web/game'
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
  const forge = world.blackboard.get('_forge') as { audio: Array<{ key: string; samples: Float32Array; sampleRate: number }> }
  for (const a of forge.audio) shell.platform.audio.load(a.key, a.samples, a.sampleRate)
})
`)

write('index.html', `
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <title>${title}</title>
    <link rel="stylesheet" href="../_shared/web/style.css" />
  </head>
  <body>
    <!-- neg 契约：canvas#game + window.__neg.{isReady, stepTo} -->
    <canvas id="game" width="400" height="300"></canvas>
    <aside>
      <h1>${id} <small id="subtitle" style="color:#8a91a0">game</small></h1>
      <div><a href="../index.html">← games</a></div>
      <div id="hud"></div>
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

write('README.md', `
# ${id} — ${title}

用 neg 做的游戏（\`pnpm new\` 脚手架）。

- 浏览器：\`corepack pnpm neg dev --games\` → http://127.0.0.1:5174/${id}/
- 无头：\`corepack pnpm neg probe --game ${id}\` / \`neg simulate --game ${id}\` / \`neg validate --game ${id} --write-gate\`
- 资产：\`corepack pnpm neg assets gen --game ${id} --pretty\`（data/forge.yaml + forge.ts → assets/；换人做资源：\`neg assets import\`）
- 门禁：\`neg screenshot --games --demo ${id}\` · \`neg stress --games --demo ${id}\` · \`neg ship --games\`
- 适合度记录：FRICTION.md（造游戏时引擎哪里别扭 —— 这是引擎改进的依据）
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

console.log(`✓ games/${id}  (${title})
下一步：
  corepack pnpm install                         # 首次加 games/ 工作区时
  corepack pnpm neg assets gen --game ${id} --pretty
  corepack pnpm neg probe --game ${id}
  corepack pnpm neg simulate --game ${id} && corepack pnpm neg validate --game ${id} --write-gate
  corepack pnpm neg dev --games                  # http://127.0.0.1:5174/${id}/
`)
