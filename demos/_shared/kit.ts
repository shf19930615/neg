import { Position, Tag, type EntityId, type World } from '@neg/engine'

/** demo 共用的 L0 小工具（无 DOM、无 Node）。 */

/** 第一个带该 Tag 的实体 id；没有 → -1 */
export function findTagged(world: World, tag: string): EntityId {
  let id: EntityId = -1
  world.query(Tag, (i, t) => {
    if (id < 0 && t.value === tag) id = i
  })
  return id
}

export function round3(v: number): number {
  return Math.round(v * 1000) / 1000
}

export interface TracePoint {
  f: number
  x: number
  y: number
  vx: number
  vy: number
}

/** 逐 tick 采样某个实体的位置 / 速度（系统里每 tick 调一次；trace 放 blackboard 私有键） */
export function pushSample(world: World, id: EntityId, trace: TracePoint[]): TracePoint[] {
  const p = world.get(id, Position)
  const v = world.get<{ vx: number; vy: number }>(id, { name: 'Velocity' })
  if (p) trace.push({ f: world.tick, x: p.x, y: p.y, vx: v?.vx ?? 0, vy: v?.vy ?? 0 })
  return trace
}

/** 轨迹里"起跳"次数：vy 从 ≥ -1 变到 < -1（起点在空中也算） */
export function countRises(trace: TracePoint[]): number {
  let n = 0
  for (let i = 0; i < trace.length; i++) if (trace[i]!.vy < -1 && (i === 0 || trace[i - 1]!.vy >= -1)) n++
  return n
}

/** 轨迹的最高点相对起点的距离（y 向下为正：起点 y − 最小 y） */
export function peakHeight(trace: TracePoint[]): number {
  if (trace.length === 0) return 0
  let min = Infinity
  for (const t of trace) if (t.y < min) min = t.y
  return trace[0]!.y - min
}

export function wrap(v: number, max: number): number {
  if (max <= 0) return v
  const m = v % max
  return m < 0 ? m + max : m
}
