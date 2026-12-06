import type { ComponentDefBase, SceneDef } from '@neg/engine'
import { runHeadless, type RunOptions } from './runner'
import { resolveBot, type Bot } from './bots'
import { formatValidationMarkdown, type ValidationResultLike } from './format'

/**
 * 平衡闭环：每 bot N 局（seed 递增），聚合 blackboard 指标（mean/min/p10/p50/p90/max，非 ticks 指标额外 _rate）。
 * 结果 → reports/<scene>-<stamp>.simulate.json/.md → validate 对照设计约束。
 */

export interface SimulateOptions {
  scene: SceneDef
  sceneKey?: string
  projectName?: string
  bots: Record<string, Bot>
  botNames: string[] | string
  runs?: number
  seedStart?: number
  ticks?: number
  stopWhen?: RunOptions['stopWhen']
  data?: Record<string, unknown>
  components?: readonly ComponentDefBase[]
  /** 指标白名单（公开 blackboard 键；ticks 总是有）：不给 = 聚合全部公开键（180+ 列的报告不可读，T3 swarm-arena） */
  metrics?: readonly string[]
}

export type Scalar = number | boolean | string

export interface RunSummary {
  seed: number
  bot: string
  ticks: number
  stoppedEarly: boolean
  hash: string
  entities: number
  blackboard: Record<string, Scalar>
  eventCounts: Record<string, number>
  collisionPairs: Record<string, number>
}

export type SeriesStats = Record<string, number>

export interface BotSeries {
  bot: string
  skill: number
  runs: RunSummary[]
  stats: SeriesStats
}

export interface SimulateResult {
  project: string
  scene: string
  runsPerBot: number
  maxTicks: number
  bots: BotSeries[]
  metrics: string[]
}

export function snapshotBlackboard(world: { blackboard: Map<string, unknown> }): Record<string, Scalar> {
  const out: Record<string, Scalar> = {}
  for (const [k, v] of world.blackboard) {
    if (k.startsWith('_')) continue
    if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') out[k] = v
  }
  return out
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN
  const idx = (sorted.length - 1) * p
  const lo = Math.floor(idx)
  const hi = Math.ceil(idx)
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo)
}

/**
 * 聚合：数值 → <k>_mean/_min/_p10/_p50/_p90/_max；布尔 → <k>_rate（true 的比例）；ticks_* 自动生成。
 * metrics = 白名单（只聚合这些公开键）：逻辑状态必须公开（进哈希），但计时簿记（xxxUntil / fireTimer…）不该占满报告的列
 */
export function summarize(runs: RunSummary[], metrics?: readonly string[]): SeriesStats {
  const out: SeriesStats = {}
  const ticks = runs.map((r) => r.ticks).sort((a, b) => a - b)
  out.ticks_mean = ticks.reduce((a, b) => a + b, 0) / Math.max(ticks.length, 1)
  out.ticks_min = ticks[0] ?? NaN
  out.ticks_p10 = percentile(ticks, 0.1)
  out.ticks_p50 = percentile(ticks, 0.5)
  out.ticks_p90 = percentile(ticks, 0.9)
  out.ticks_max = ticks[ticks.length - 1] ?? NaN
  out.ticks_stopped_rate = runs.filter((r) => r.stoppedEarly).length / Math.max(runs.length, 1)
  const keys = new Set<string>()
  for (const r of runs) for (const k of Object.keys(r.blackboard)) keys.add(k)
  for (const k of keys) {
    if (metrics && !metrics.includes(k)) continue
    const nums = runs.map((r) => r.blackboard[k]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    if (nums.length > 0) {
      const s = [...nums].sort((a, b) => a - b)
      out[`${k}_mean`] = nums.reduce((a, b) => a + b, 0) / nums.length
      out[`${k}_min`] = s[0]!
      out[`${k}_p10`] = percentile(s, 0.1)
      out[`${k}_p50`] = percentile(s, 0.5)
      out[`${k}_p90`] = percentile(s, 0.9)
      out[`${k}_max`] = s[s.length - 1]!
    } else {
      const bools = runs.map((r) => r.blackboard[k])
      out[`${k}_rate`] = bools.filter((v) => v === true).length / Math.max(bools.length, 1)
    }
  }
  return out
}

export function simulate(opts: SimulateOptions): SimulateResult {
  const names = typeof opts.botNames === 'string' ? opts.botNames.split(',').map((s) => s.trim()).filter(Boolean) : opts.botNames
  const runs = opts.runs ?? 20
  const ticks = opts.ticks ?? 18_000
  const seedStart = opts.seedStart ?? 1
  const bots: BotSeries[] = []
  const metrics = new Set<string>(['ticks'])
  const allow = opts.metrics // 白名单：没给 = 全部公开键
  for (const name of names) {
    const bot = resolveBot(opts.bots, name)
    const summaries: RunSummary[] = []
    for (let i = 0; i < runs; i++) {
      const r = runHeadless({ scene: opts.scene, sceneKey: opts.sceneKey, projectName: opts.projectName, data: opts.data, seed: seedStart + i, ticks, bot, stopWhen: opts.stopWhen, components: opts.components })
      summaries.push({ seed: r.seed, bot: r.bot ?? name, ticks: r.ticks, stoppedEarly: r.stoppedEarly, hash: r.hash, entities: r.entities, blackboard: r.blackboard, eventCounts: r.eventCounts, collisionPairs: r.collisionPairs })
      for (const k of Object.keys(r.blackboard)) if (!allow || allow.includes(k)) metrics.add(k)
    }
    bots.push({ bot: name, skill: bot.skill ?? 0.5, runs: summaries, stats: summarize(summaries, allow) })
  }
  return { project: opts.projectName ?? '', scene: opts.sceneKey ?? opts.scene.name, runsPerBot: runs, maxTicks: ticks, bots, metrics: [...metrics].sort() }
}

export function simulateSummary(result: SimulateResult): Record<string, unknown> {
  return {
    project: result.project,
    scene: result.scene,
    runsPerBot: result.runsPerBot,
    maxTicks: result.maxTicks,
    bots: result.bots.map((b) => ({ bot: b.bot, skill: b.skill, stats: b.stats })),
  }
}

export { formatValidationMarkdown }
export type { ValidationResultLike }
