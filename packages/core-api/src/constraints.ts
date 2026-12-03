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
    out.push({ metric: r.metric, bot: r.bot, op: r.op, expected: r.bot && targets.length === 0 ? `${expected} (series present)` : expected, actual: worst, ok, note: r.note })
  }
  return { pass: out.every((r) => r.ok), name: constraints.name, scene: result.scene, results: out, unfalsifiable }
}

function fmt(v: number | undefined): string {
  return v === undefined ? '?' : String(Math.round(v * 100) / 100)
}
