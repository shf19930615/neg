import { describe, expect, it } from 'vitest'
import { GATE_CANARY_RUNS, buildValidationGate, checkValidationGate, constraintsFingerprint, contentFingerprint, defineConstraints, validateConstraints, type SimulateResult } from '../src'

/**
 * 平衡闭环的闸门（纯函数部分）：提交的裁决 vs 当前的约束 / 数值 / 行为。
 * 以前测试只断言"指标存在"，通过与否只写进被 gitignore 的 reports/ —— 改区间与"放宽到通过"在机制上无法区分（外部评审）。
 */
const run = (seed: number, hash: string) => ({ seed, bot: 'runner', ticks: 755, stoppedEarly: true, hash, entities: 100, blackboard: { ticks: 755, won: true, coins: 25 }, eventCounts: {}, collisionPairs: {} })
const makeResult = (hashes: string[] = ['aaaa', 'bbbb']): SimulateResult => ({
  project: 'p',
  scene: 'g',
  runsPerBot: 2,
  maxTicks: 3600,
  bots: [{ bot: 'runner', skill: 1, runs: hashes.map((h, i) => run(i + 1, h)), stats: { ticks_p50: 755, won_rate: 1 } }],
  metrics: ['ticks', 'won', 'coins'],
})
const makeConstraints = (ticks: [number, number] = [600, 1200], note = '报告 755') =>
  defineConstraints('g', (c) => {
    c('won_rate', { bot: 'runner' }).above(0.9)
    c('ticks_p50', { bot: 'runner', note }).between(ticks[0], ticks[1])
  })
const content = { tuning: { speed: 150 } }
const standard = { ticks: 3600, runs: 2 }
const fresh = (): SimulateResult => JSON.parse(JSON.stringify(makeResult())) as SimulateResult

describe('validation gate：提交的裁决', () => {
  it('通过的裁决记下每条规则的实际值、两个指纹、每个 bot 前 2 局的终局哈希；对账无问题', () => {
    const result = makeResult(['aaaa', 'bbbb', 'cccc'])
    const constraints = makeConstraints()
    const v = validateConstraints(constraints, result)
    const gate = buildValidationGate(v, result, { constraints, content, report: 'g-20260101-000000.simulate.json' })
    expect([gate.pass, gate.report, gate.maxTicks, gate.runsPerBot, gate.unfalsifiable]).toEqual([true, 'g-20260101-000000.simulate.json', 3600, 2, []])
    expect(gate.results.map((r) => [r.metric, r.actual, r.ok])).toEqual([['won_rate', 1, true], ['ticks_p50', 755, true]])
    expect(GATE_CANARY_RUNS).toBe(2)
    expect(gate.runs).toEqual({ runner: ['aaaa', 'bbbb'] }) // 只记前 2 局：测试按标准参数跑 2 局就能对账
    expect(checkValidationGate(gate, { constraints, content, result: fresh(), standard })).toEqual([])
    expect(constraintsFingerprint(constraints)).toBe(gate.constraints)
    expect(contentFingerprint(content)).toBe(gate.content)
  })

  it('改了区间 / 改了 note / 改了数值 / 行为变了 / 报告不是标准参数 / bot 没了 —— 每一种都要求重跑', () => {
    const constraints = makeConstraints()
    const gate = buildValidationGate(validateConstraints(constraints, makeResult()), makeResult(), { constraints, content, report: 'r' })
    const check = (now: Partial<Parameters<typeof checkValidationGate>[1]>, std = standard) => checkValidationGate(gate, { constraints, content, result: fresh(), standard: std, ...now })
    expect(check({ constraints: makeConstraints([100, 2000]) })).toEqual([expect.stringMatching(/^约束文件在裁决之后改过（区间 \/ note）/)])
    expect(check({ constraints: makeConstraints([600, 1200], '换了个说法') })).toEqual([expect.stringMatching(/^约束文件在裁决之后改过/)]) // 只改 note 也算
    expect(check({ content: { tuning: { speed: 151 } } })).toEqual([expect.stringMatching(/^数值（data\/）在裁决之后改过/)])
    expect(check({ result: makeResult(['aaaa', 'cccc']) })).toEqual(['runner 第 2 局的终局哈希 bbbb → cccc：逻辑 / bot / 数值的行为变了，重跑 neg simulate + neg validate --write-gate'])
    expect(check({}, { ticks: 600, runs: 2 })).toEqual([expect.stringMatching(/不是标准参数（2 局 × 3600 tick，demo\.simulate 是 2 × 600）/)])
    expect(check({ result: { ...makeResult(), bots: [] } })).toEqual([expect.stringMatching(/裁决里的 bot runner 已不在项目里/)])
  })

  it('裁决本身不通过 → 每条失败规则带实际值；没有裁决文件 → 提示怎么生成', () => {
    const impossible = defineConstraints('g', (c) => {
      c('won_rate', { bot: 'runner' }).above(1.1)
      c('coins_mean', { bot: 'runner' }).between(30, 40)
    })
    const v = validateConstraints(impossible, makeResult())
    expect(v.pass).toBe(false)
    const gate = buildValidationGate(v, makeResult(), { constraints: impossible, content, report: 'r' })
    expect(gate.pass).toBe(false)
    expect(checkValidationGate(gate, { constraints: impossible, content, result: fresh(), standard })).toEqual(['won_rate[runner] > 1.1，实际 1（裁决 r）', 'coins_mean[runner] ∈ [30, 40]，实际 null（裁决 r）']) // 指标不在报告里 → null
    expect(checkValidationGate(null, { constraints: impossible, content, result: fresh(), standard })).toEqual(['没有 design/validate.json：先 neg simulate（标准参数）→ neg validate --write-gate'])
  })

  it('指纹与键序无关、与内容有关', () => {
    expect(contentFingerprint({ a: 1, b: { x: 2, y: 3 } })).toBe(contentFingerprint({ b: { y: 3, x: 2 }, a: 1 }))
    expect(contentFingerprint({ a: 1 })).not.toBe(contentFingerprint({ a: 2 }))
    expect(constraintsFingerprint(makeConstraints())).toBe(constraintsFingerprint(makeConstraints()))
    expect(constraintsFingerprint(makeConstraints())).not.toBe(constraintsFingerprint(makeConstraints([601, 1200])))
  })

  it('不可证伪：比例指标（*_rate）恒在 [0, 1] —— 阈值整个落在区间之外的规则永远成立（以前只查 ticks_*）', () => {
    const rate = defineConstraints('r', (c) => {
      c('won_rate', { bot: 'runner' }).above(-0.5)
      c('gameOver_rate', { bot: 'runner' }).below(1.2)
      c('restart_rate').between(-1, 2)
      c('hit_rate', { bot: 'runner' }).above(0.5) // 可证伪：比例可以 ≤ 0.5
      c('idle_rate').below(1) // 可证伪：比例可以 = 1
      c('retry_rate').between(0.2, 0.9)
    })
    const v = validateConstraints(rate, makeResult())
    expect(v.unfalsifiable).toEqual(['won_rate[runner] 比例恒 ≥ 0，阈值 -0.5 永远成立', 'gameOver_rate[runner] 比例恒 ≤ 1，阈值 1.2 永远成立', 'restart_rate 比例恒在 [0, 1]，区间 [-1, 2] 永远成立'])
  })
})
