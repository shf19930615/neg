import { ALL_LAYERS, masksMatch } from '../core/layers'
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
  /** 任一方是传感器（Collider.sensor）：这是触发区事件，不是实体接触 */
  sensor: boolean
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
 * 碰撞求解：重建空间哈希 → 宽相候选对（掩码双向匹配，静态-静态跳过，传感器-传感器跳过）→ 窄相 → 对比上一 tick 发 begin / stay / end。
 * 由 World.step 在 post 阶段之后调用（可用 WorldOptions.collision = false 关闭）。
 */
export function solveCollisions(world: World): PairMap {
  const prev = collisionPairs(world)
  const next: PairMap = new Map()
  const sensorOf = new Map<EntityId, boolean>()
  const hash = new SpatialHash(world.spatialCellSize)
  world.query(Position, Collider, (id, p, c) => {
    const b = boundsOf(p, c)
    hash.insert(id, b[0], b[1], b[2], b[3])
    if (c.sensor) sensorOf.set(id, true)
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
      if (c.sensor && oc.sensor) continue // 两个触发区互相重叠不是事件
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
      world.events.emit<CollisionPayload>(COLLISION_EVENT, { a, b: bb, phase, nx: flip ? -m.nx : m.nx, ny: flip ? -m.ny : m.ny, depth: m.depth, pair: key, sensor: c.sensor === true || oc.sensor === true })
    }
  })
  for (const [key, [a, b]] of prev) {
    if (!next.has(key)) world.events.emit<CollisionPayload>(COLLISION_EVENT, { a, b, phase: 'end', nx: 0, ny: 0, depth: 0, pair: key, sensor: sensorOf.get(a) === true || sensorOf.get(b) === true })
  }
  pairsByWorld.set(world, next)
  return next
}

// ── 射线 ─────────────────────────────────────────────────────────────────────

/** 射线：起点 + 方向（不必归一化）+ 最大距离（沿方向的长度） */
export interface Ray {
  x: number
  y: number
  dx: number
  dy: number
  maxDist: number
}

/** 命中：实体 + 沿射线的距离 + 命中点 + 表面法线（指向射线来的一方） */
export interface RayHit {
  id: EntityId
  dist: number
  x: number
  y: number
  nx: number
  ny: number
}

/** 形状层面的相交参数（未归一化的方向按长度计）：t 沿方向的距离系数，法线指向射线来的一方 */
interface ShapeHit {
  t: number
  nx: number
  ny: number
}

/** 射线 vs AABB（中心 x/y，全宽 w，全高 h）：slab 法；起点在盒内 → t = 0、法线 = −方向 */
export function rayAabb(ray: Ray, x: number, y: number, w: number, h: number): ShapeHit | null {
  const l = x - w / 2
  const r = x + w / 2
  const tp = y - h / 2
  const bt = y + h / 2
  let tmin = -Infinity
  let tmax = Infinity
  let axis: 0 | 1 = 0
  let sign = 1
  if (Math.abs(ray.dx) < 1e-12) {
    if (ray.x < l || ray.x > r) return null
  } else {
    const t1 = (l - ray.x) / ray.dx
    const t2 = (r - ray.x) / ray.dx
    if (t1 > t2) {
      if (t2 > tmin) {
        tmin = t2
        axis = 0
        sign = 1
      }
      if (t1 < tmax) tmax = t1
    } else {
      if (t1 > tmin) {
        tmin = t1
        axis = 0
        sign = -1
      }
      if (t2 < tmax) tmax = t2
    }
  }
  if (Math.abs(ray.dy) < 1e-12) {
    if (ray.y < tp || ray.y > bt) return null
  } else {
    const t1 = (tp - ray.y) / ray.dy
    const t2 = (bt - ray.y) / ray.dy
    const near = Math.min(t1, t2)
    const far = Math.max(t1, t2)
    if (near > tmin) {
      tmin = near
      axis = 1
      sign = t1 <= t2 ? -1 : 1
    }
    if (far < tmax) tmax = far
  }
  if (tmax < 0 || tmin > tmax) return null
  if (tmin < 0) {
    // 起点在盒内：法线 = −方向（射线从哪个面出来）
    const n = normalizeRay(ray)
    return { t: 0, nx: neg(n.nx), ny: neg(n.ny) }
  }
  return { t: tmin, nx: axis === 0 ? sign : 0, ny: axis === 1 ? sign : 0 }
}

/** 取反并消掉 -0（法线要能逐位比较） */
function neg(v: number): number {
  return v === 0 ? 0 : -v
}

function normalizeRay(ray: Ray): { nx: number; ny: number; len: number } {
  const len = Math.sqrt(ray.dx * ray.dx + ray.dy * ray.dy)
  if (len < 1e-12) return { nx: 0, ny: 0, len: 0 }
  return { nx: ray.dx / len, ny: ray.dy / len, len }
}

/** 射线 vs 圆：二次方程取最近的非负根；起点在圆内 → t = 0、法线 = −方向 */
export function rayCircle(ray: Ray, cx: number, cy: number, r: number): ShapeHit | null {
  const n = normalizeRay(ray)
  if (n.len === 0) return null
  const mx = ray.x - cx
  const my = ray.y - cy
  const b = mx * n.nx + my * n.ny
  const c = mx * mx + my * my - r * r
  if (c <= 0) return { t: 0, nx: neg(n.nx), ny: neg(n.ny) }
  const disc = b * b - c
  if (disc < 0) return null
  const t = -b - Math.sqrt(disc) // 沿单位方向的距离
  if (t < 0) return null
  const px = ray.x + n.nx * t
  const py = ray.y + n.ny * t
  return { t: t / n.len, nx: (px - cx) / r, ny: (py - cy) / r } // 外法线（指向射线来的一方）；t 换回"沿原始方向"的系数
}

function rayCandidates(world: World, ray: Ray, mask: number) {
  const n = normalizeRay(ray)
  const max = ray.maxDist * n.len
  const ex = ray.x + n.nx * max
  const ey = ray.y + n.ny * max
  // rectsOverlap 是严格不等式：零宽 / 零高的射线包围盒要外扩 1px
  const rect = { x: Math.min(ray.x, ex) - 1, y: Math.min(ray.y, ey) - 1, w: Math.abs(ex - ray.x) + 2, h: Math.abs(ey - ray.y) + 2 }
  return world.querySolids(rect, mask)
}

function hitShape(ray: Ray, s: { x: number; y: number; shape: 'aabb' | 'circle'; w: number; h: number; r: number }): ShapeHit | null {
  return s.shape === 'aabb' ? rayAabb(ray, s.x, s.y, s.w, s.h) : rayCircle(ray, s.x, s.y, s.r)
}

/**
 * 最近命中（实心体：静态 + 动态，不含传感器）：激光瞄准、视线、落点探测。
 * 方向不必归一化：maxDist 与 dist 都按"方向的长度"计（单位向量 = 像素）。没有命中 → null。
 */
export function raycast(world: World, ray: Ray, mask: number = ALL_LAYERS): RayHit | null {
  let best: RayHit | null = null
  for (const s of rayCandidates(world, ray, mask)) {
    const h = hitShape(ray, s)
    if (!h || h.t > ray.maxDist) continue
    if (best && best.dist <= h.t) continue
    best = { id: s.id, dist: h.t, x: ray.x + ray.dx * h.t, y: ray.y + ray.dy * h.t, nx: h.nx, ny: h.ny }
  }
  return best
}

/** 全部命中，按距离升序（穿透武器 / 链式闪电） */
export function raycastAll(world: World, ray: Ray, mask: number = ALL_LAYERS): RayHit[] {
  const out: RayHit[] = []
  for (const s of rayCandidates(world, ray, mask)) {
    const h = hitShape(ray, s)
    if (!h || h.t > ray.maxDist) continue
    out.push({ id: s.id, dist: h.t, x: ray.x + ray.dx * h.t, y: ray.y + ray.dy * h.t, nx: h.nx, ny: h.ny })
  }
  return out.sort((a, b) => a.dist - b.dist || (a.id < b.id ? -1 : 1))
}
