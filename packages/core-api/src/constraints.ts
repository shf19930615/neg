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

export function validateConstraints(constraints: Constraints, result: SimulateResult): ValidationResult {
  const results: ConstraintRule[] = [...constraints.rules]
  const out: ConstraintResult[] = []
  const unfalsifiable: string[] = []
  const cap = result.maxTicks
  for (const r of results) {
    const series = result.bots.find((b) => b.bot === r.bot)
    const stats = series?.stats ?? {}
    const key = r.metric
    const actual = typeof stats[key] === 'number' ? (stats[key] as number) : null
    const label = `${key}${r.bot ? `[${r.bot}]` : ''}`
    let ok: boolean
    let expected: string
    switch (r.op) {
      case 'between':
        expected = `∈ [${fmt(r.min)}, ${fmt(r.max)}]`
        ok = actual !== null && actual >= (r.min ?? -Infinity) && actual <= (r.max ?? Infinity)
        if (key.startsWith('ticks_') && r.min !== undefined && r.min > cap) unfalsifiable.push(`${label} 下界 ${r.min} > maxTicks ${cap}`)
        if (key.startsWith('ticks_') && r.max !== undefined && r.max >= cap) unfalsifiable.push(`${label} 上界 ${r.max} ≥ maxTicks ${cap}`)
        break
      case 'above':
        expected = `> ${fmt(r.value)}`
        ok = actual !== null && actual > (r.value ?? -Infinity)
        if (key.startsWith('ticks_') && (r.value ?? 0) >= cap) unfalsifiable.push(`${label} 阈值 ${r.value} ≥ maxTicks ${cap}`)
        break
      case 'below':
        expected = `< ${fmt(r.value)}`
        ok = actual !== null && actual < (r.value ?? Infinity)
        if (key.startsWith('ticks_') && (r.value ?? 0) > cap) unfalsifiable.push(`${label} 阈值 ${r.value} > maxTicks ${cap}`)
        break
    }
    if (r.bot && !series) ok = false
    out.push({ metric: r.metric, bot: r.bot, op: r.op, expected: r.bot && !series ? `${expected} (series present)` : expected, actual, ok, note: r.note })
  }
  return { pass: out.every((r) => r.ok), name: constraints.name, scene: result.scene, results: out, unfalsifiable }
}

function fmt(v: number | undefined): string {
  return v === undefined ? '?' : String(Math.round(v * 100) / 100)
}
