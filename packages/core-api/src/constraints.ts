import { hashString64, stableStringify } from '@neg/engine'
import type { SimulateResult } from './simulate'

/**
 * 设计约束 = "数值意义上的好玩"的文本化：对 bot 模拟指标的声明式断言。
 * 区间必须来自真实模拟数据（note 里写明依据）；AI 不得为了让 validate 通过而擅自放宽 —— 那是人的决策。
 */
export type ConstraintOp = 'between' | 'above' | 'below'

export interface ConstraintRule {
  metric: string
  bot?: string
  op: ConstraintOp
  min?: number
  max?: number
  value?: number
  note?: string
}

export interface Constraints {
  name: string
  rules: readonly ConstraintRule[]
}

export interface ConstraintTarget {
  between(min: number, max: number): void
  above(value: number): void
  below(value: number): void
}

export type ConstraintBuilder = (metric: string, opts?: { bot?: string; note?: string }) => ConstraintTarget

export function defineConstraints(name: string, build: (c: ConstraintBuilder) => void): Constraints {
  const rules: ConstraintRule[] = []
  const c: ConstraintBuilder = (metric, opts) => {
    const bot = opts?.bot
    const note = opts?.note
    return {
      between: (min, max) => void rules.push({ metric, bot, op: 'between', min, max, note }),
      above: (value) => void rules.push({ metric, bot, op: 'above', value, note }),
      below: (value) => void rules.push({ metric, bot, op: 'below', value, note }),
    }
  }
  build(c)
  return { name, rules }
}

export interface ConstraintResult {
  metric: string
  bot: string | undefined
  op: ConstraintOp
  expected: string
  actual: number | null
  ok: boolean
  note?: string
}

export interface ValidationResult {
  pass: boolean
  name: string
  scene: string
  results: ConstraintResult[]
  /** 不可证伪检查：阈值超出模拟上限/下限（如 below(maxTicks + 1)）→ 永远为真，没有约束力 */
  unfalsifiable: string[]
}

/**
 * 对照报告逐条验证。带 bot 的规则只看该 bot 的序列；不带 bot 的规则对该指标的**每个**序列都必须成立
 * （场景级不变量：与玩家行为无关的量，如"实体数有界"）。没有该指标的序列不参与（不适用）。
 */
export function validateConstraints(constraints: Constraints, result: SimulateResult): ValidationResult {
  const results: ConstraintRule[] = [...constraints.rules]
  const out: ConstraintResult[] = []
  const unfalsifiable: string[] = []
  const cap = result.maxTicks
  const satisfies = (r: ConstraintRule, v: number): boolean => {
    switch (r.op) {
      case 'between':
        return v >= (r.min ?? -Infinity) && v <= (r.max ?? Infinity)
      case 'above':
        return v > (r.value ?? -Infinity)
      default:
        return v < (r.value ?? Infinity)
    }
  }
  for (const r of results) {
    const key = r.metric
    const label = `${key}${r.bot ? `[${r.bot}]` : ''}`
    const expected = r.op === 'between' ? `∈ [${fmt(r.min)}, ${fmt(r.max)}]` : r.op === 'above' ? `> ${fmt(r.value)}` : `< ${fmt(r.value)}`
    const targets = r.bot ? result.bots.filter((b) => b.bot === r.bot) : result.bots
    const actuals = targets.map((b) => (typeof b.stats[key] === 'number' ? (b.stats[key] as number) : null))
    const applicable = actuals.filter((v): v is number => v !== null)
    let ok = applicable.length > 0 && applicable.every((v) => satisfies(r, v))
    if (r.bot && targets.length === 0) ok = false
    // 汇报值：不满足的那一个（最容易读出问题），否则第一个
    const worst = applicable.find((v) => !satisfies(r, v)) ?? applicable[0] ?? null
    if (key.startsWith('ticks_')) {
      if (r.op === 'between' && r.min !== undefined && r.min > cap) unfalsifiable.push(`${label} 下界 ${r.min} > maxTicks ${cap}`)
      if (r.op === 'between' && r.max !== undefined && r.max >= cap) unfalsifiable.push(`${label} 上界 ${r.max} ≥ maxTicks ${cap}`)
      if (r.op === 'above' && (r.value ?? 0) >= cap) unfalsifiable.push(`${label} 阈值 ${r.value} ≥ maxTicks ${cap}`)
      if (r.op === 'below' && (r.value ?? 0) > cap) unfalsifiable.push(`${label} 阈值 ${r.value} > maxTicks ${cap}`)
    }
    // 比例指标（布尔键的 *_rate）恒在 [0, 1]：阈值整个落在区间之外 → 永远成立（以前只查 ticks_*，外部评审抓到）
    if (key.endsWith('_rate')) {
      if (r.op === 'above' && (r.value ?? 1) < 0) unfalsifiable.push(`${label} 比例恒 ≥ 0，阈值 ${r.value} 永远成立`)
      if (r.op === 'below' && (r.value ?? 0) > 1) unfalsifiable.push(`${label} 比例恒 ≤ 1，阈值 ${r.value} 永远成立`)
      if (r.op === 'between' && (r.min ?? 1) <= 0 && (r.max ?? 0) >= 1) unfalsifiable.push(`${label} 比例恒在 [0, 1]，区间 [${fmt(r.min)}, ${fmt(r.max)}] 永远成立`)
    }
    out.push({ metric: r.metric, bot: r.bot, op: r.op, expected: r.bot && targets.length === 0 ? `${expected} (series present)` : expected, actual: worst, ok, note: r.note })
  }
  return { pass: out.every((r) => r.ok), name: constraints.name, scene: result.scene, results: out, unfalsifiable }
}

function fmt(v: number | undefined): string {
  return v === undefined ? '?' : String(Math.round(v * 100) / 100)
}

// ── 可提交的裁决（闸门）────────────────────────────────────────────────────────
/**
 * 平衡闭环以前不是闸门：测试只断言"指标存在"，通过 / 失败只写进被 gitignore 的 reports/，于是"重新推导区间"与
 * "放宽到通过"在机制上无法区分（外部评审）。现在 `neg validate --write-gate` 把裁决写成可提交的
 * `<project>/design/validate.json`，vitest 对着它断言四件事：
 *   1. 裁决是 pass（每条规则当时的实际值都在文件里）；
 *   2. 裁决之后约束文件（区间 / note）没被改过 —— 约束指纹；
 *   3. 裁决之后数值（data/）没被改过 —— 数据指纹；
 *   4. 每个 bot 前两局（seed 1、2）的终局哈希与裁决里记的一致 —— 逻辑 / bot 的行为没变。
 * 任何一处变了都必须重跑 simulate + validate 才能过：区间的改动连同"当时的实际值"一起进 git 历史，可审计。
 * 指纹与哈希都是纯数据函数：checkValidationGate 不开浏览器、不读盘。
 */
export interface ValidationGate {
  demo: string
  /** 裁决来自哪份报告（文件名） */
  report: string
  maxTicks: number
  runsPerBot: number
  pass: boolean
  unfalsifiable: string[]
  /** 约束文件指纹（规则的全部字段，含 note） */
  constraints: string
  /** 数据指纹（world.data 的全部内容） */
  content: string
  results: Array<{ metric: string; bot: string | undefined; op: ConstraintOp; expected: string; actual: number | null; ok: boolean }>
  /** 每个 bot 前几局（seed 1、2…）的终局哈希 */
  runs: Record<string, string[]>
}

/** 裁决里记录、测试里对账的局数（seed 1、2） */
export const GATE_CANARY_RUNS = 2

/** 约束文件指纹：规则（指标 / bot / op / 阈值 / note）的稳定哈希 —— 改区间或改 note 都会变 */
export function constraintsFingerprint(constraints: Constraints): string {
  return hashString64(stableStringify(constraints.rules as unknown))
}

/** 数据指纹：world.data 的全部内容（tuning.yaml 等数值）的稳定哈希 */
export function contentFingerprint(content: Record<string, unknown>): string {
  return hashString64(stableStringify(content))
}

export function buildValidationGate(v: ValidationResult, result: SimulateResult, opts: { constraints: Constraints; content: Record<string, unknown>; report: string }): ValidationGate {
  return {
    demo: result.scene,
    report: opts.report,
    maxTicks: result.maxTicks,
    runsPerBot: result.runsPerBot,
    pass: v.pass,
    unfalsifiable: v.unfalsifiable,
    constraints: constraintsFingerprint(opts.constraints),
    content: contentFingerprint(opts.content),
    results: v.results.map((r) => ({ metric: r.metric, bot: r.bot, op: r.op, expected: r.expected, actual: r.actual, ok: r.ok })),
    runs: Object.fromEntries(result.bots.map((b) => [b.bot, b.runs.slice(0, GATE_CANARY_RUNS).map((r) => r.hash)])),
  }
}

/**
 * 对账：提交的裁决 vs 当前的约束 / 数据 / 行为。返回问题列表（空 = 通过）。
 * `now.result` 是按标准参数（seed 1 起）跑的至少 GATE_CANARY_RUNS 局的 simulate 结果。
 */
export function checkValidationGate(
  gate: ValidationGate | null,
  now: { constraints: Constraints; content: Record<string, unknown>; result: SimulateResult; standard: { ticks: number; runs: number } },
): string[] {
  if (!gate) return ['没有 design/validate.json：先 neg simulate（标准参数）→ neg validate --write-gate']
  const problems: string[] = []
  for (const r of gate.results.filter((x) => !x.ok)) problems.push(`${r.metric}${r.bot ? `[${r.bot}]` : ''} ${r.expected}，实际 ${r.actual}（裁决 ${gate.report}）`)
  if (gate.constraints !== constraintsFingerprint(now.constraints)) problems.push('约束文件在裁决之后改过（区间 / note）：重跑 neg validate --write-gate —— 改区间是人的决策，提交说明里写理由')
  if (gate.content !== contentFingerprint(now.content)) problems.push('数值（data/）在裁决之后改过：重跑 neg simulate + neg validate --write-gate')
  if (gate.maxTicks !== now.standard.ticks || gate.runsPerBot !== now.standard.runs) {
    problems.push(`裁决用的不是标准参数（${gate.runsPerBot} 局 × ${gate.maxTicks} tick，demo.simulate 是 ${now.standard.runs} × ${now.standard.ticks}）：重跑 neg simulate + neg validate --write-gate`)
  }
  for (const [bot, hashes] of Object.entries(gate.runs)) {
    const series = now.result.bots.find((b) => b.bot === bot)
    if (!series) {
      problems.push(`裁决里的 bot ${bot} 已不在项目里：重跑 neg simulate + neg validate --write-gate`)
      continue
    }
    hashes.forEach((hash, i) => {
      const cur = series.runs[i]?.hash
      if (cur !== hash) problems.push(`${bot} 第 ${i + 1} 局的终局哈希 ${hash} → ${cur ?? '（没有这一局）'}：逻辑 / bot / 数值的行为变了，重跑 neg simulate + neg validate --write-gate`)
    })
  }
  return problems
}
