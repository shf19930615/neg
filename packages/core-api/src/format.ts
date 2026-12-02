import type { SimulateResult } from './simulate'

/** AI 直接阅读的 markdown 表（simulate / validate 报告）。 */

export interface ValidationResultLike {
  pass: boolean
  name: string
  scene: string
  results: Array<{ ok: boolean; bot?: string; metric: string; expected: string; actual: number | null; note?: string }>
  unfalsifiable?: string[]
}

export function formatSimulateMarkdown(result: SimulateResult, header = ''): string {
  const lines = [header || `# Simulate ${result.scene}`, '', `- project: ${result.project}`, `- runs/bot: ${result.runsPerBot}`, `- max ticks: ${result.maxTicks}`, '']
  const cols = ['ticks_p50', 'ticks_p10', 'ticks_p90', 'ticks_stopped_rate', ...(result.bots[0] ? extraCols(result) : [])]
  lines.push(`| bot | ${cols.join(' | ')} |`)
  lines.push(`|---|${cols.map(() => '---').join('|')}|`)
  for (const b of result.bots) {
    lines.push(`| ${b.bot} | ${cols.map((c) => fmt(b.stats[c])).join(' | ')} |`)
  }
  return lines.join('\n')
}

function extraCols(result: SimulateResult): string[] {
  const base = new Set(['ticks_mean', 'ticks_min', 'ticks_p10', 'ticks_p50', 'ticks_p90', 'ticks_max', 'ticks_stopped_rate'])
  return Object.keys(result.bots[0]!.stats).filter((k) => !base.has(k))
}

export function formatValidationMarkdown(v: ValidationResultLike, header = ''): string {
  const lines = [header || `# Validate ${v.scene}`, '', `- constraints: ${v.name}`, `- pass: **${v.pass ? '✅' : '❌'}**`, '', '| ok | bot | metric | expected | actual | note |', '|---|---|---|---|---|---|']
  for (const r of v.results) lines.push(`| ${r.ok ? '✓' : '✗'} | ${r.bot ?? '-'} | ${r.metric} | ${r.expected} | ${fmt(r.actual)} | ${r.note ?? ''} |`)
  if (v.unfalsifiable && v.unfalsifiable.length > 0) {
    lines.push('', '## ⚠ 不可证伪的约束（阈值超出模拟上限，永远为真）')
    for (const u of v.unfalsifiable) lines.push(`- ${u}`)
  }
  return lines.join('\n')
}

function fmt(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—'
  if (!Number.isFinite(v)) return String(v)
  const r = Math.round(v * 1000) / 1000
  return String(r)
}
