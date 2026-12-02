import { masksMatch } from '../core/layers'
import { Collider, Position, type ColliderData, type PositionData } from '../world/components'
import type { EntityId, World } from '../world'
import { SpatialHash } from '../spatial/spatial'

/**
 * 碰撞检测（只检测、发事件；响应由游戏决定）。
 * 层掩码双向匹配才算候选；静态-静态跳过；每 tick 对比上一 tick 的配对发出 begin / stay / end。
 * 窄相：AABB-AABB、圆-圆、AABB-圆，给出法线（a → b）与穿透深度。
 */

export const COLLISION_EVENT = 'Collision'

export type CollisionPhase = 'begin' | 'stay' | 'end'

export interface CollisionPayload {
  a: EntityId
  b: EntityId
  phase: CollisionPhase
  /** 单位法线 a → b（end 时为 0） */
  nx: number
  ny: number
  /** 穿透深度（end 时为 0） */
  depth: number
  pair: string
}

export interface Shape {
  shape: 'aabb' | 'circle'
  w: number
  h: number
  r: number
}

export interface PlacedShape extends Shape {
  x: number
  y: number
}

/** 窄相流形：法线 a → b + 深度；不相交 → null */
export interface Manifold {
  nx: number
  ny: number
  depth: number
}

export function pairKey(a: EntityId, b: EntityId): string {
  return a < b ? `${a},${b}` : `${b},${a}`
}

function aabbHalf(s: Shape): [number, number] {
  return [s.w / 2, s.h / 2]
}

/** 两个已放置形状的窄相检测 */
export function overlap(a: PlacedShape, b: PlacedShape): Manifold | null {
  if (a.shape === 'aabb' && b.shape === 'aabb') {
    const [ahw, ahh] = aabbHalf(a)
    const [bhw, bhh] = aabbHalf(b)
    const dx = b.x - a.x
    const dy = b.y - a.y
    const px = ahw + bhw - Math.abs(dx)
    const py = ahh + bhh - Math.abs(dy)
    if (px <= 0 || py <= 0) return null
    // 最小平移轴
    if (px < py) return { nx: dx < 0 ? -1 : 1, ny: 0, depth: px }
    return { nx: 0, ny: dy < 0 ? -1 : 1, depth: py }
  }
  if (a.shape === 'circle' && b.shape === 'circle') {
    const dx = b.x - a.x
    const dy = b.y - a.y
    const d = Math.sqrt(dx * dx + dy * dy)
    const depth = a.r + b.r - d
    if (depth <= 0) return null
    if (d < 1e-9) return { nx: 1, ny: 0, depth }
    return { nx: dx / d, ny: dy / d, depth }
  }
  // AABB vs 圆：圆心到 AABB 最近点
  const box = a.shape === 'aabb' ? a : b
  const circ = a.shape === 'aabb' ? b : a
  const [bhw, bhh] = aabbHalf(box)
  const cx = Math.max(box.x - bhw, Math.min(box.x + bhw, circ.x))
  const cy = Math.max(box.y - bhh, Math.min(box.y + bhh, circ.y))
  const dx = circ.x - cx
  const dy = circ.y - cy
  const d = Math.sqrt(dx * dx + dy * dy)
  const depth = circ.r - d
  if (depth <= 0) return null
  // 方向 = box 最近点 → 圆心；法线须从 a 指向 b：a 是 box 则同向，否则反向
  const nx = d < 1e-9 ? 1 : dx / d
  const ny = d < 1e-9 ? 0 : dy / d
  const sign = a === box ? 1 : -1
  return { nx: nx * sign + 0, ny: ny * sign + 0, depth } // +0 消除 -0
}

/** 点是否在形状内（含边界） */
export function shapeContainsPoint(s: PlacedShape, px: number, py: number): boolean {
  if (s.shape === 'aabb') {
    const [hw, hh] = aabbHalf(s)
    return px >= s.x - hw && px <= s.x + hw && py >= s.y - hh && py <= s.y + hh
  }
  const dx = px - s.x
  const dy = py - s.y
  return dx * dx + dy * dy <= s.r * s.r
}

export type PairMap = Map<string, [EntityId, EntityId]>

const pairsByWorld = new WeakMap<World, PairMap>()

/** 当前世界的上一 tick 配对表（调试 / 测试用） */
export function collisionPairs(world: World): PairMap {
  let m = pairsByWorld.get(world)
  if (!m) pairsByWorld.set(world, (m = new Map()))
  return m
}

function boundsOf(p: PositionData, c: ColliderData): [number, number, number, number] {
  const hw = c.shape === 'aabb' ? c.w / 2 : c.r
  const hh = c.shape === 'aabb' ? c.h / 2 : c.r
  return [p.x - hw, p.y - hh, p.x + hw, p.y + hh]
}

/**
 * 碰撞求解：重建空间哈希 → 宽相候选对（掩码双向匹配，静态-静态跳过）→ 窄相 → 对比上一 tick 发 begin / stay / end。
 * 由 World.step 在 post 阶段之后调用（可用 WorldOptions.collision = false 关闭）。
 */
export function solveCollisions(world: World): PairMap {
  const prev = collisionPairs(world)
  const next: PairMap = new Map()
  const hash = new SpatialHash(world.spatialCellSize)
  world.query(Position, Collider, (id, p, c) => {
    const b = boundsOf(p, c)
    hash.insert(id, b[0], b[1], b[2], b[3])
  })
  const scratch: EntityId[] = []
  world.query(Position, Collider, (id, p, c) => {
    const b = boundsOf(p, c)
    hash.query(b[0], b[1], b[2], b[3], scratch)
    for (const other of scratch) {
      if (other <= id) continue // 每对只处理一次（id 升序）
      const op = world.get(other, Position)
      const oc = world.get(other, Collider)
      if (!op || !oc) continue
      if (c.static && oc.static) continue
      if (!masksMatch(c, oc)) continue
      const m = overlap({ shape: c.shape, w: c.w, h: c.h, r: c.r, x: p.x, y: p.y }, { shape: oc.shape, w: oc.w, h: oc.h, r: oc.r, x: op.x, y: op.y })
      if (!m) continue
      const key = pairKey(id, other)
      const a = Math.min(id, other)
      const bb = Math.max(id, other)
      next.set(key, [a, bb])
      const phase: CollisionPhase = prev.has(key) ? 'stay' : 'begin'
      // 法线统一为 a → b（a 为较小 id）
      const flip = id !== a
      world.events.emit<CollisionPayload>(COLLISION_EVENT, { a, b: bb, phase, nx: flip ? -m.nx : m.nx, ny: flip ? -m.ny : m.ny, depth: m.depth, pair: key })
    }
  })
  for (const [key, [a, b]] of prev) {
    if (!next.has(key)) world.events.emit<CollisionPayload>(COLLISION_EVENT, { a, b, phase: 'end', nx: 0, ny: 0, depth: 0, pair: key })
  }
  pairsByWorld.set(world, next)
  return next
}
