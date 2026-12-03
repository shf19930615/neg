import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import {
  computeCoverage, defineConstraints, formatCoverage, formatSimulateMarkdown, formatValidationMarkdown, getScene, inspectRun, listDemos, listExports,
  listProject, loadProject, readDemoMeta, replayRecord, runDemoProbes, runHeadless, scanUsage, simulate, validateConstraints, botSeed,
} from '../src'
import type { PartialInput } from '@neg/engine'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const FIXTURE = join(HERE, 'fixtures', 'demo-fixture')
const ROOT = resolve(HERE, '..', '..', '..')

describe('loadProject (demo)', () => {
  it('加载 demo.ts：场景、bot、probe、约束、yaml 数据（经 schema）', async () => {
    const p = await loadProject(FIXTURE)
    expect(p.kind).toBe('demo')
    expect(p.name).toBe('demo-fixture')
    expect(p.version).toBe(1)
    expect(Object.keys(p.scenes)).toEqual(['fixture'])
    expect(Object.keys(p.bots)).toEqual(['runner', 'lazy'])
    expect(p.demo?.probes).toHaveLength(1)
    expect(p.demo?.constraints?.rules).toHaveLength(2)
    expect(p.constraints?.name).toBe('fixture')
    expect(p.content.tuning).toEqual({ speed: 60, jumpEvery: 30 })
    expect(p.schemas.tuning).toBeDefined()
    expect(getScene(p, 'fixture').name).toBe('fixture')
    expect(() => getScene(p, 'nope')).toThrow(/unknown scene/)
    const list = (k: Parameters<typeof listProject>[1]) => listProject(p, k)
    expect(list('scenes')).toEqual([{ key: 'fixture', name: 'fixture', systems: [{ stage: 'sim', name: 'move' }, { stage: 'cleanup', name: 'stats' }], isOver: true }])
    expect(list('bots')).toEqual([
      { name: 'runner', skill: 1, selfTag: 'player', hasReset: true },
      { name: 'lazy', skill: 0.1, selfTag: 'player', hasReset: false },
    ])
    expect(list('components')).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Position', builtin: true }), expect.objectContaining({ name: 'Tag', builtin: true })]))
    expect(list('systems')).toEqual([{ stage: 'sim', name: 'move' }, { stage: 'cleanup', name: 'stats' }])
    expect(list('stages')).toEqual(['pre', 'sim', 'post', 'cleanup'])
    expect(list('data')).toEqual([{ key: 'tuning', type: 'object' }])
    expect(list('constraints')).toHaveLength(2)
    expect(list('templates')).toEqual([])
    expect(list('probes')).toEqual([{ id: 'moves', ticks: 60, description: null }])
    expect((list('demos') as Array<Record<string, unknown>>)[0]).toMatchObject({ id: 'fixture', modules: ['world'], bots: ['runner', 'lazy'], probes: 1, constraints: 2 })
  })

  it('缺少 demo.ts 与 scenes 时报错；neg.json 可覆盖配置', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'neg-proj-'))
    await expect(loadProject(dir)).rejects.toThrow(/scenes module not found/)
    writeFileSync(join(dir, 'neg.json'), JSON.stringify({ scenes: 'x.ts' }))
    await expect(loadProject(dir)).rejects.toThrow(/x\.ts/)
  })
})

describe('runHeadless / replay / inspect', () => {
  it('运行到 isOver 提前停止；记录与回放一致；篡改输入可定位分叉 tick', async () => {
    const p = await loadProject(FIXTURE)
    const scene = getScene(p, 'fixture')
    const run = runHeadless({ scene, data: p.content, seed: 1, ticks: 600, bot: p.bots['runner']!, hashEvery: 10, record: true, projectName: p.name })
    expect(run.stoppedEarly).toBe(true)
    expect(run.ticks).toBe(101) // x = 60/s × tick/60 → tick 101 时 x=101 > 100
    expect(run.bot).toBe('runner')
    expect(run.blackboard.x).toBeCloseTo(101, 5)
    expect(run.hashes).toHaveLength(10)
    expect(run.eventCounts).toEqual({})
    expect(run.collisionPairs).toEqual({})
    expect(run.record).toBeDefined()
    const rep = replayRecord(scene, run.record!, { data: p.content })
    expect(rep.ok).toBe(true)
    expect(rep.divergedAt).toBeNull()
    const tampered = { ...run.record!, inputs: run.record!.inputs.map(([t, i], idx): [number, PartialInput] => (idx === 0 ? [t, { ...i, buttons: { b: true } }] : [t, i])) }
    const rep2 = replayRecord(scene, tampered, { stopAtDivergence: true, data: p.content })
    expect(rep2.ok).toBe(false)
    expect(rep2.divergedAt).toBe(10)
    // 同 seed 两次一致
    const again = runHeadless({ scene, data: p.content, seed: 1, ticks: 600, bot: p.bots['runner']!, hashEvery: 10 })
    expect(again.hash).toBe(run.hash)
    // 无 bot：跑满
    const nb = runHeadless({ scene, data: p.content, seed: 0, ticks: 30 })
    expect(nb.ticks).toBe(30)
    expect(nb.stoppedEarly).toBe(false)
    expect(botSeed('runner', 1)).toBe(botSeed('runner', 1))
    expect(botSeed('runner', 1)).not.toBe(botSeed('lazy', 1))
  })

  it('inspect：运行到 tick 后按组件名导出行，支持 bot 与截断', async () => {
    const p = await loadProject(FIXTURE)
    const r = inspectRun({ scene: getScene(p, 'fixture'), data: p.content, seed: 1, tick: 60, query: 'Position & Tag', bot: p.bots['runner'], limit: 5 })
    expect(r.tick).toBe(60)
    expect(r.rows).toHaveLength(1)
    expect(r.rows[0]).toMatchObject({ id: 1, Tag: { value: 'player' } })
    expect((r.rows[0]!.Position as { x: number }).x).toBeCloseTo(60)
    expect(r.truncated).toBe(false)
    expect(r.bot).toBe('runner')
    expect(r.hash).toHaveLength(16)
    const empty = inspectRun({ scene: getScene(p, 'fixture'), data: p.content, tick: 0, query: 'Nope' })
    expect(empty.rows).toEqual([])
  })
})

describe('simulate / validate', () => {
  it('聚合 p10/p50/p90 与 rate；约束 pass/fail；不可证伪检测；markdown', async () => {
    const p = await loadProject(FIXTURE)
    const scene = getScene(p, 'fixture')
    const sim = simulate({ scene, sceneKey: 'fixture', projectName: p.name, bots: p.bots, botNames: 'runner,lazy', runs: 5, ticks: 600, data: p.content })
    expect(sim.bots.map((b) => b.bot)).toEqual(['runner', 'lazy'])
    expect(sim.bots[0]!.runs).toHaveLength(5)
    expect(sim.bots[0]!.stats.ticks_p50).toBeCloseTo(101, 5)
    expect(sim.bots[0]!.stats.ticks_stopped_rate).toBe(1)
    expect(sim.bots[0]!.stats.x_mean).toBeGreaterThan(0)
    expect(sim.bots[1]!.stats.ticks_p50).toBe(101) // lazy 不按键但场景本身会结束
    expect(sim.metrics).toEqual(expect.arrayContaining(['ticks', 'x']))
    const v = validateConstraints(p.constraints!, sim)
    expect(v.pass).toBe(true)
    expect(v.unfalsifiable).toEqual(['ticks_p50[runner] 阈值 18000 > maxTicks 600'])
    const md = formatValidationMarkdown(v)
    expect(md).toContain('| ✓ | runner | ticks_p50 | < 18000 |')
    expect(md).toContain('不可证伪')
    const smd = formatSimulateMarkdown(sim)
    expect(smd).toContain('| runner |')
    expect(smd).toContain('x_p50')
    const failing = defineConstraints('f', (c) => {
      c('x_mean', { bot: 'lazy' }).above(1e9)
      c('nope_p50', { bot: 'ghost' }).above(0)
      c('ticks_p50', { bot: 'runner' }).between(0, 50)
    })
    const fv = validateConstraints(failing, sim)
    expect(fv.pass).toBe(false)
    expect(fv.results.map((r) => r.ok)).toEqual([false, false, false])
    expect(fv.results[1]?.expected).toContain('series present')
    expect(fv.results[2]?.actual).toBeCloseTo(101, 5)
  })
})

describe('runDemoProbes', () => {
  it('demo 的 probes 全部通过且两次哈希一致', async () => {
    const p = await loadProject(FIXTURE)
    const report = runDemoProbes(p.demo!, { data: p.content })
    expect(report.ok).toBe(true)
    expect(report.probes).toHaveLength(1)
    expect(report.probes[0]!.deterministic).toBe(true)
    expect(report.probes[0]!.a.assertions.every((a) => a.ok)).toBe(true)
  })
})

describe('coverage tool', () => {
  it('listExports 展开 export *，区分 value / type', () => {
    const cfg = ts.readConfigFile(join(ROOT, 'packages', 'engine', 'tsconfig.json'), ts.sys.readFile)
    const options = ts.parseJsonConfigFileContent(cfg.config ?? {}, ts.sys, join(ROOT, 'packages', 'engine')).options
    const exports = listExports(join(ROOT, 'packages', 'engine', 'src', 'core', 'index.ts'), options)
    const byName = Object.fromEntries(exports.map((e) => [e.name, e.kind]))
    expect(byName.Rng).toBe('value')
    expect(byName.RngStreams).toBe('value')
    expect(byName.FIXED_DT).toBe('value')
    expect(byName.Vec2).toBe('type')
    expect(byName.Rect).toBe('type')
    expect(byName.Layered).toBe('type')
    expect(byName.Accumulator).toBe('value')
    expect(exports.some((e) => e.name === 'default')).toBe(false)
    expect(exports.map((e) => e.name)).toEqual([...exports.map((e) => e.name)].sort())
  })

  it('scanUsage：命名空间导入的属性、类型位置、局部遮蔽、对象键、import 别名', () => {
    const dir = mkdtempSync(join(tmpdir(), 'neg-cov-'))
    const f = join(dir, 'demo.ts')
    writeFileSync(
      f,
      [
        "import * as Core from '@neg/engine/core'",
        "import { clamp, type Vec2 } from '@neg/engine/core'",
        "const other = { len: 1, dist: 2 }", // 无关对象的属性不算
        'const len = 3', // 局部遮蔽：len 不算
        'export const v: Vec2 = { x: clamp(1, 0, len), y: Core.dot(v, v) }',
        'export const obj = { clamp: 1, Rng: Core.Rng }', // 键不算，值算
        'export const m = other.dist', // dist 作为属性访问 → 不算
        'export const t = Core.TAU + Core.damp(0, 1, 1, 1)',
        '// clamp Rng len in a comment',
      ].join('\n'),
    )
    const usage = scanUsage([f])
    const has = (n: string) => usage.get(n)?.has(f) === true
    expect(has('dot')).toBe(true)
    expect(has('clamp')).toBe(true)
    expect(has('Vec2')).toBe(true)
    expect(has('Rng')).toBe(true)
    expect(has('TAU')).toBe(true)
    expect(has('damp')).toBe(true)
    expect(has('len')).toBe(false)
    expect(has('dist')).toBe(false)
  })

  it('readDemoMeta / listDemos 静态读取 modules 与 title', () => {
    const dir = mkdtempSync(join(tmpdir(), 'neg-demo-'))
    mkdirSync(join(dir, 'demos', '01-x'), { recursive: true })
    writeFileSync(join(dir, 'demos', '01-x', 'demo.ts'), "export const demo = { id: '01-x', title: 'X Demo', modules: ['core', 'world'], scene: {} }")
    mkdirSync(join(dir, 'demos', 'not-a-demo'), { recursive: true })
    expect(readDemoMeta(join(dir, 'demos', '01-x', 'demo.ts'))).toEqual({ id: '01-x', modules: ['core', 'world'], title: 'X Demo', includes: [], hasBots: false, hasConstraints: false })
    // bots / constraints 的静态识别：shorthand 属性、design/constraints.ts 文件
    mkdirSync(join(dir, 'demos', '02-y', 'design'), { recursive: true })
    writeFileSync(join(dir, 'demos', '02-y', 'demo.ts'), "export const bots = {}\nexport const demo = { id: '02-y', title: 'Y', modules: [], scene: {}, bots }")
    writeFileSync(join(dir, 'demos', '02-y', 'design', 'constraints.ts'), 'export const constraints = null')
    expect(readDemoMeta(join(dir, 'demos', '02-y', 'demo.ts'))).toMatchObject({ id: '02-y', hasBots: true, hasConstraints: true })
    expect(listDemos(dir).map((d) => d.id)).toEqual(['01-x', '02-y'])
  })

  it('computeCoverage：未认领模块失败、豁免、过期豁免、--write 数据', () => {
    const root = mkdtempSync(join(tmpdir(), 'neg-root-'))
    mkdirSync(join(root, 'packages', 'engine', 'src', 'core'), { recursive: true })
    mkdirSync(join(root, 'packages', 'engine', 'src', 'orphan'), { recursive: true })
    mkdirSync(join(root, 'demos', '01-core'), { recursive: true })
    writeFileSync(join(root, 'packages', 'engine', 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true, target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', types: [] } }))
    writeFileSync(join(root, 'packages', 'engine', 'src', 'core', 'index.ts'), 'export const alpha = 1\nexport const beta = 2\nexport const gamma = 3\nexport type Thing = string\n')
    writeFileSync(join(root, 'packages', 'engine', 'src', 'orphan', 'index.ts'), 'export const lonely = 1\n')
    writeFileSync(
      join(root, 'demos', '01-core', 'demo.ts'),
      "import { alpha, gamma, type Thing } from '@neg/engine/core'\nexport const demo = { id: '01-core', title: 't', modules: ['core'], scene: {}, use: alpha + gamma, t: null as Thing | null }\n",
    )
    writeFileSync(join(root, 'demos', 'coverage.ignore.json'), JSON.stringify({ 'core/beta': { reason: 'B1 补齐', until: '2999-01-01' } }))
    const r = computeCoverage(root, { today: '2026-12-02' })
    const core = r.modules.find((m) => m.module === 'core')!
    const orphan = r.modules.find((m) => m.module === 'orphan')!
    expect(core.owners).toEqual(['01-core'])
    expect(core.exports.map((e) => [e.name, e.kind, e.coveredIn.length > 0, e.ignored])).toEqual([
      ['Thing', 'type', true, false],
      ['alpha', 'value', true, false],
      ['beta', 'value', false, true],
      ['gamma', 'value', true, false],
    ])
    expect(core.ok).toBe(true)
    expect(orphan.ok).toBe(false) // 没有 demo 认领
    expect(r.ok).toBe(false)
    expect(formatCoverage(r)).toContain('(无 demo 认领)')
    const expired = computeCoverage(root, { today: '2999-06-01' })
    expect(expired.modules.find((m) => m.module === 'core')!.ok).toBe(false) // 豁免过期
    expect(expired.modules.find((m) => m.module === 'core')!.exports.find((e) => e.name === 'beta')!.coveredIn).toEqual([])
    expect(r.demos[0]).toMatchObject({ id: '01-core', total: 4, covered: 3 })
  })
})
