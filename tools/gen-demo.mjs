#!/usr/bin/env node
// 新建 demo 脚手架：node tools/gen-demo.mjs 01-core "Core：数学/随机/哈希/事件/时钟" core
// 生成 demos/<id>/（demo.ts / bots.ts / probes.ts / view.ts / content.ts / data / web / test / README）
// 并在 demos/_shared/demos.ts 与 _shared/schemas.ts 登记一行。之后：corepack pnpm neg coverage --write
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
mkdirSync(join(dir, 'data'), { recursive: true })
mkdirSync(join(dir, 'web'), { recursive: true })
mkdirSync(join(dir, 'test'), { recursive: true })
const mods = modules.map((m) => `'${m}'`).join(', ')
const write = (file, content) => writeFileSync(join(dir, file), content.trimStart())

write('demo.ts', `
import { Position, Visual, Tag, defineScene, defineSystem, type World } from '@neg/engine'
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
    defineSystem('cleanup', 'stats', (world) => {
      world.query(Position, Tag, (_id, p, tag) => {
        if (tag.value === 'player') world.blackboard.set('x', Math.round(p.x * 1000) / 1000)
      })
    }),
  ],
  setup(world) {
    const t = tuning(world)
    world.spawnFrom('player', { Position: { x: t.startX, y: 0 } })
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
  screenshot: { tick: 120, seed: 1 },
}
`)

write('bots.ts', `
import type { Bot } from '@neg/core-api'

export const bots: Record<string, Bot> = {
  idle: { name: 'idle', skill: 0.5, decide: () => ({}) },
}
`)

write('probes.ts', `
import { defineProbe, type Probe, type World } from '@neg/engine'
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
]
`)

write('view.ts', `
import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

export const player: VisualSpec = { type: 'rect', color: 0xff5c7a, w: 24, h: 24 }

export const view: VisualRegistry = { player }
`)

write('content.ts', `
import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

export const Tuning = z.object({ startX: z.number() })
export const schemas: SchemaMap = { tuning: Tuning }
export type TuningData = z.infer<typeof Tuning>
`)

write('data/tuning.yaml', `startX: 10\n`)
write('data/entities.yaml', `player:\n  components:\n    Position: { x: 10, y: 150 }\n    Visual: { key: player }\n    Tag: { value: player }\n`)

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

write('README.md', `# ${id} — ${title}\n\n覆盖模块：${modules.map((m) => '`' + m + '`').join('、')}。\n\n- 浏览器：\`neg dev --demo ${id}\`\n- 无头：\`neg probe --demo ${id}\`\n- 截图：\`neg screenshot --demo ${id}\` / \`neg visual-diff --demo ${id} --update\`\n\nAPI 覆盖表由 \`neg coverage --write\` 生成到 \`api.json\`。\n`)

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

// api.json 初版
writeFileSync(join(dir, 'api.json'), JSON.stringify({ demo: id, modules, total: 0, covered: 0, exports: [] }, null, 2) + '\n')
console.log(`created demos/${id} (${modules.join(', ')}) — registered in _shared/demos.ts & _shared/schemas.ts\nnext: corepack pnpm neg coverage --write`)
