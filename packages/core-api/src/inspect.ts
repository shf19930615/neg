import type { ComponentDefBase, World } from '@neg/engine'
import { runHeadless } from './runner'
import type { Bot } from './bots'

/** 运行到某 tick 后按组件名导出实体行。查询语法："Position & Health"（全部拥有的实体）。 */

export function parseQuery(q: string): string[] {
  return q.split(/[&,\s]+/).map((s) => s.trim()).filter(Boolean)
}

export interface InspectOptions {
  scene: Parameters<typeof runHeadless>[0]['scene']
  sceneKey?: string
  projectName?: string
  seed?: number
  tick?: number
  query?: string
  limit?: number
  bot?: Bot | null
  data?: Record<string, unknown>
  components?: readonly ComponentDefBase[]
}

export interface InspectResult {
  project: string
  scene: string
  seed: number
  bot: string | null
  tick: number
  hash: string
  entities: number
  components: Record<string, number>
  query: string[]
  rows: Array<Record<string, unknown>>
  truncated: boolean
  eventCounts: Record<string, number>
}

export function inspectRun(opts: InspectOptions): InspectResult {
  const tick = opts.tick ?? 0
  const limit = opts.limit ?? 50
  const names = parseQuery(opts.query ?? '')
  const holder: { world: World | null } = { world: null }
  const r = runHeadless({
    scene: opts.scene, sceneKey: opts.sceneKey, projectName: opts.projectName, data: opts.data,
    seed: opts.seed ?? 0, ticks: tick, bot: opts.bot ?? null, stopWhen: () => false, components: opts.components,
    onWorld: (w) => { holder.world = w },
  })
  const rowsAll = holder.world ? holder.world.dump(names, limit + 1) : []
  const truncated = rowsAll.length > limit
  return {
    project: r.project,
    scene: r.scene,
    seed: r.seed,
    bot: r.bot,
    tick: r.ticks,
    hash: r.hash,
    entities: r.entities,
    components: r.components,
    query: names,
    rows: truncated ? rowsAll.slice(0, limit) : rowsAll,
    truncated,
    eventCounts: r.eventCounts,
  }
}
