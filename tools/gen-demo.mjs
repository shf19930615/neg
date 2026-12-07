#!/usr/bin/env node
// 新建 demo 脚手架：node tools/gen-demo.mjs 01-core "Core：数学/随机/哈希/事件/时钟" core
// 生成 demos/<id>/（demo.ts / bots.ts / probes.ts / view.ts / content.ts / design/constraints.ts / data / web / test / README）
// 并在 demos/_shared/demos.ts 与 _shared/schemas.ts 登记一行。
// 之后：neg probe → neg simulate --demo <id> → 用真实数字替换 design/constraints.ts 的占位 → neg validate --write-gate → neg coverage --write
// 脚手架满足全部门禁的"形状"：有 bots 就有 constraints、demo.simulate 固定报告参数、README 带 API 覆盖表标记。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [id, title = id, ...modules] = process.argv.slice(2)
if (!id || modules.length === 0) {
  console.error('usage: node tools/gen-demo.mjs <NN-name> "<title>" <module...>')
  process.exit(1)
}
const root = resolve(import.meta.dirname, '..')
const dir = join(root, 'demos', id)
if (existsSync(join(dir, 'demo.ts'))) {
  console.error(`demo ${id} already exists`)
  process.exit(1)
}
for (const d of ['data', 'web', 'test', 'design']) mkdirSync(join(dir, d), { recursive: true })
const mods = modules.map((m) => `'${m}'`).join(', ')
const write = (file, content) => writeFileSync(join(dir, file), content.trimStart())

write('demo.ts', `
import { Position, Visual, Tag, clamp, defineScene, defineSystem, type World } from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { bots } from './bots'
import { probes } from './probes'
import { view } from './view'
import type { TuningData } from './content'

/** ${id} —— ${title}。覆盖模块：${modules.join(', ')} */
export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

export const scene = defineScene({
  name: '${id}',
  systems: [
    defineSystem('sim', 'move', (world, dt) => {
      const t = tuning(world)
      world.query(Position, Tag, (_id, p, tag) => {
        if (tag.value === 'player') p.x = clamp(p.x + world.input.axes.x * t.speed * dt, 12, t.view.w - 12)
      })
    }),
    defineSystem('cleanup', 'stats', (world) => {
      world.query(Position, Tag, (_id, p, tag) => {
        if (tag.value === 'player') world.blackboard.set('x', Math.round(p.x * 1000) / 1000)
      })
    }),
  ],
  setup(world) {
    world.spawnFrom('player')
  },
})

export const demo: DemoDef = {
  id: '${id}',
  title: ${JSON.stringify(title)},
  modules: [${mods}],
  scene,
  view,
  viewSize: { w: 400, h: 300 },
  background: 0x1a1d23,
  bots,
  probes,
  // 页面验收指南：应看到什么 / 怎么试（壳渲染成面板；功能验收 = 下面的 probes 一键跑）
  guide: {
    shouldSee: ['一个粉色方块在 (40, 150)'],
    try: [{ do: '按 →', expect: '方块向右移动，HUD x 增大' }],
  },
  // 平衡闭环标准参数：design/constraints.ts 的区间以 runs 5 × 600 tick 的报告为依据
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 120, bot: 'runner', seed: 1 },
}
`)

write('bots.ts', `
import type { Bot } from '@neg/core-api'

export const bots: Record<string, Bot> = {
  idle: { name: 'idle', skill: 0.5, decide: () => ({}) },
  /** 一直向右 */
  runner: { name: 'runner', skill: 0.5, decide: () => ({ axes: { x: 1 } }) },
}
`)

write('probes.ts', `
import { Position, defineProbe, type Probe, type World } from '@neg/engine'
import { findTagged } from '../_shared/kit'
import { tuning } from './demo'

interface S {
  id: number
}

const setup = (world: World): S => ({ id: findTagged(world, 'player') })

export const probes: Probe<S>[] = [
  defineProbe({
    id: 'runs',
    ticks: 60,
    setup,
    expect: (s, t) => {
      t.gt(s.id, 0, 'player 已生成')
      t.noErrors()
    },
  }),
  defineProbe({
    id: 'moves_right',
    ticks: 60,
    setup,
    inputs: [{ f: 1, type: 'key', button: 'right', phase: 'down' }],
    expect: (s, t) => {
      const p = t.world.get(s.id, Position)!
      t.gt(p.x, tuning(t.world).startX, '按右 → x 增大')
    },
  }),
]
`)

write('view.ts', `
import type { VisualRegistry, VisualSpec } from '@neg/engine'

export const player: VisualSpec = { type: 'rect', color: 0xff5c7a, w: 24, h: 24 }

export const view: VisualRegistry = { player }
`)

write('content.ts', `
import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  startX: z.number(),
  speed: z.number().positive(),
})
export const schemas: SchemaMap = { tuning: Tuning }
export type TuningData = z.infer<typeof Tuning>
`)

write('data/tuning.yaml', `view: { w: 400, h: 300 }\nstartX: 10\nspeed: 120\n`)
write('data/entities.yaml', `player:\n  components:\n    Position: { x: 40, y: 150 }\n    Visual: { key: player }\n    Tag: { value: player }\n`)

write('design/constraints.ts', `
import { defineConstraints } from '@neg/core-api'

/**
 * 设计约束 —— 占位。流程：neg simulate --demo ${id} → 读 reports/<id>-*.simulate.md → 用真实数字替换区间并在 note 写依据。
 * 规则（CLAUDE.md 12）：区间来自真实报告；调数值改 yaml，不改区间。
 */
export const constraints = defineConstraints('${id}', (c) => {
  // 占位区间已对脚手架自身的报告成立（runner 600 tick 到右边界 388；idle 停在起点 40）：换成你的 demo 后按真实报告重写
  c('x_mean', { bot: 'runner', note: '占位：向右跑 600 tick 后到达右边界附近（报告 388）' }).above(300)
  c('x_mean', { bot: 'idle', note: '占位：不动 → 停在起点 40（报告 40）' }).below(41)
})
`)

write('web/main.ts', `
import { mountDemo, type Shell } from '../_shared/web/shell'
import api from '../api.json'
import { demo } from '../demo'
import { view } from '../view'
import entitiesJson from '../data/entities.yaml'
import tuningJson from '../data/tuning.yaml'

export const shell: Shell = mountDemo(demo, view, {
  data: { tuning: tuningJson, entities: entitiesJson },
  api,
  hud: (world) => [['x', world.blackboard.get('x') ?? 0]],
})
`)

write('index.html', `
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <title>${id}</title>
    <link rel="stylesheet" href="../_shared/web/style.css" />
  </head>
  <body>
    <canvas id="game" width="400" height="300"></canvas>
    <aside>
      <h1>${id}</h1>
      <div><a href="../index.html">← hub</a></div>
      <div id="hud"></div>
      <div id="api"></div>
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

write('README.md', `# ${id} — ${title}

覆盖模块：${modules.map((m) => '`' + m + '`').join('、')}。

- 浏览器：\`neg dev --demo ${id}\`（方向键移动）
- 无头：\`neg probe --demo ${id}\`
- 平衡闭环：\`neg simulate --demo ${id}\` → 把真实数字写进 \`design/constraints.ts\` → \`neg validate --demo ${id} --write-gate\`
- 截图：\`neg screenshot --demo ${id}\` / \`neg visual-diff --demo ${id} --update\`

API 覆盖表见文末（由 \`neg coverage --write\` 生成，同时写入 \`api.json\`）。

<!-- neg:api:start -->
<!-- neg:api:end -->
`)

// 登记
const varName = 'd_' + id.replace(/[^a-zA-Z0-9]/g, '_')
const demosFile = join(root, 'demos', '_shared', 'demos.ts')
let demosSrc = readFileSync(demosFile, 'utf8')
demosSrc = demosSrc.replace("import type { DemoDef } from '@neg/core-api'", `import { demo as ${varName} } from '../${id}/demo'\nimport type { DemoDef } from '@neg/core-api'`)
demosSrc = demosSrc.replace(/\]\s*$/, `, ${varName}]\n`)
writeFileSync(demosFile, demosSrc)
const schemasFile = join(root, 'demos', '_shared', 'schemas.ts')
let schemasSrc = readFileSync(schemasFile, 'utf8')
schemasSrc = schemasSrc.replace("import type { SchemaMap } from '@neg/content'", `import { schemas as ${varName}Schemas } from '../${id}/content'\nimport type { SchemaMap } from '@neg/content'`)
schemasSrc = schemasSrc.replace(/\}\s*$/, `  '${id}': ${varName}Schemas,\n}\n`)
writeFileSync(schemasFile, schemasSrc)

// api.json 初版（neg coverage --write 会覆盖）
writeFileSync(join(dir, 'api.json'), JSON.stringify({ demo: id, modules, total: 0, covered: 0, exports: [], planMissing: [], constraints: { has: true, required: true } }, null, 2) + '\n')
console.log(`created demos/${id} (${modules.join(', ')}) — registered in _shared/demos.ts & _shared/schemas.ts
next: corepack pnpm neg probe --demo ${id} → corepack pnpm neg simulate --demo ${id} → 替换 design/constraints.ts 的占位 → corepack pnpm neg validate --demo ${id} --write-gate → corepack pnpm neg coverage --write`)
