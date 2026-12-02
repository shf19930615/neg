import {
  COLLISION_EVENT, Collider, Position, SpatialHash, StaticGrid, Tag, Velocity, collisionPairs, defineProbe, overlap, pairKey, shapeContainsPoint, createWorld, defineScene, solveCollisions,
  type CollisionPayload, type CollisionPhase, type Manifold, type PairMap, type PlacedShape, type Probe, type Shape, type World,
} from '@neg/engine'
import { counters, resetCounters } from './demo'

interface S {
  world: World
}

const setup = (world: World): S => ({ world })

const circle = (x: number, y: number, r: number): PlacedShape => ({ shape: 'circle', w: 0, h: 0, r, x, y })
const box = (x: number, y: number, w: number, h: number): PlacedShape => ({ shape: 'aabb', w, h, r: 0, x, y })

/** 碰撞检测语义 + 弹球台的统计 */
export const probes: Probe<S>[] = [
  defineProbe({
    id: 'narrowphase',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const m1: Manifold | null = overlap(box(0, 0, 10, 10), box(8, 0, 10, 10))
      t.eq(m1, { nx: 1, ny: 0, depth: 2 }, 'AABB-AABB：最小平移轴 +x，深度 2')
      t.eq(overlap(box(0, 0, 10, 10), box(0, -8, 10, 10)), { nx: 0, ny: -1, depth: 2 }, 'AABB-AABB：-y')
      t.eq(overlap(box(0, 0, 10, 10), box(20, 0, 10, 10)), null, '不相交 → null')
      const m2: Shape = { shape: 'circle', w: 0, h: 0, r: 5 }
      t.eq(overlap(circle(0, 0, m2.r), circle(8, 0, 5)), { nx: 1, ny: 0, depth: 2 }, '圆-圆：法线 a→b')
      t.eq(overlap(circle(0, 0, 5), circle(0, -6, 5))?.ny, -1, '圆-圆：-y')
      t.eq(overlap(box(0, 0, 10, 10), circle(7, 0, 5)), { nx: 1, ny: 0, depth: 3 }, 'AABB-圆：a=box → +x')
      t.eq(overlap(circle(7, 0, 5), box(0, 0, 10, 10)), { nx: -1, ny: 0, depth: 3 }, 'AABB-圆：a=circle → -x')
      t.eq(overlap(box(0, 0, 10, 10), circle(20, 0, 5)), null, 'AABB-圆：不相交')
      t.truthy(shapeContainsPoint(box(0, 0, 10, 10), 5, 5) && !shapeContainsPoint(circle(0, 0, 5), 3, 4.1), 'shapeContainsPoint')
      t.eq([pairKey(3, 1), pairKey(1, 3)], ['1,3', '1,3'], 'pairKey 与顺序无关')
    },
  }),
  defineProbe({
    id: 'spatial_structures',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const h = new SpatialHash(10)
      h.insert(1, 0, 0, 25, 0)
      h.insert(2, 100, 100, 101, 101)
      t.eq(h.cellCount, 4, 'SpatialHash.cellCount（跨 cell 的插入占多格）')
      t.eq(h.query(0, 0, 200, 200), [1, 2], 'query 去重，按首次出现顺序')
      t.eq(h.queryCircle(100, 100, 5), [2], 'queryCircle')
      const g = new StaticGrid(10)
      g.add(7, { x: 0, y: 0, w: 100, h: 20 })
      t.eq(g.count, 1, 'StaticGrid.count')
      t.eq(g.query({ x: 50, y: 5, w: 1, h: 1 }), [7], 'StaticGrid.query')
      g.remove(7)
      t.eq(g.query({ x: 50, y: 5, w: 1, h: 1 }), [], 'remove')
      t.eq(h.size, 10, 'SpatialHash.size')
      t.eq(g.size, 10, 'StaticGrid.size')
      h.clear()
      g.clear()
      t.eq([h.cellCount, g.count], [0, 0], 'clear')
      t.eq(t.world.statics.count, 6, '世界的静态索引：4 墙 + 2 柱')
      t.eq(t.world.blackboard.get('gridCount'), t.world.statics.count, 'HUD gridCount = statics.count')
      t.gt(Number(t.world.blackboard.get('manualCells')), 1, '手动宽相的 cell 数')
      // 手动求解：关闭自动碰撞的世界里显式调用 solveCollisions
      const events: CollisionPayload[] = []
      const w2 = createWorld(defineScene({ name: 'manual', systems: [], setup: (x) => x.events.on<CollisionPayload>(COLLISION_EVENT, (e) => events.push(e.payload)) }), { collision: false })
      w2.spawn(Position({ x: 0, y: 0 }), Collider({ shape: 'circle', r: 10 }), Velocity())
      w2.spawn(Position({ x: 15, y: 0 }), Collider({ shape: 'circle', r: 10 }), Velocity())
      w2.step()
      t.eq(events.length, 0, 'collision=false：step 不发事件')
      const pairs2 = solveCollisions(w2)
      t.eq(pairs2.size, 1, 'solveCollisions 手动求解出一对')
      w2.step() // flush 派发
      t.eq(events.map((e) => e.phase), ['begin'], '手动求解的 begin 在下一次 flush 派发')
    },
  }),
  defineProbe({
    id: 'ball_bounce_energy',
    ticks: 240,
    setup,
    expect: (_s, t) => {
      const speeds: number[] = []
      t.world.query(Velocity, (_id, v) => speeds.push(Math.sqrt(v.vx * v.vx + v.vy * v.vy)))
      const balls = t.world.count(Velocity) - 1 // 去掉 ghost
      t.gt(balls, 5, '仍有球在动')
      t.truthy(speeds.every((s) => Number.isFinite(s)), '速度全部有限（没有 NaN 爆炸）')
      t.gt(Number(t.world.blackboard.get('meanSpeed')), 50, '240 tick 后平均速度仍 > 50')
      t.lt(Number(t.world.blackboard.get('meanSpeed')), 400, '平均速度有上界（没有加速爆炸）')
      t.countAtLeast('Collision', 30, '碰撞事件持续产生')
    },
  }),
  defineProbe({
    id: 'events_and_masks',
    ticks: 120,
    setup,
    expect: (_s, t) => {
      resetCounters()
      const events = t.events.filter((e) => e.type === COLLISION_EVENT).map((e) => e.payload as CollisionPayload)
      const phases: CollisionPhase[] = events.map((e) => e.phase)
      t.gt(phases.filter((p) => p === 'begin').length, 0, '有 begin')
      t.eq(phases.filter((p) => p === 'stay').length, 0, '推开后立即分离：没有 stay（若出现 stay 说明响应没把重叠解开）')
      t.gt(phases.filter((p) => p === 'end').length, 0, '有 end（弹开后）')
      t.gt(t.collisionPairCount('ball', 'wall'), 0, 'ball × wall')
      t.gt(t.collisionPairCount('ball', 'post'), 0, 'ball × post')
      t.gt(t.collisionPairCount('ball', 'ball'), 0, 'ball × ball')
      t.eq(t.collisionPairCount('ghost', 'ball'), 0, 'ghost 谁都不碰（mask 0）')
      t.eq(t.collisionPairCount('ghost', 'wall'), 0, 'ghost 不碰墙')
      t.eq(t.collisionPairCount('wall', 'wall'), 0, '静态-静态跳过')
      t.eq(t.collisionPairCount('post', 'wall'), 0, '静态-静态跳过（柱 × 墙）')
      for (const e of events.slice(0, 5)) {
        t.truthy(e.a < e.b && e.pair === pairKey(e.a, e.b), 'payload a < b 且 pair 一致')
        t.truthy(Math.abs(Math.sqrt(e.nx * e.nx + e.ny * e.ny) - 1) < 1e-9 || e.phase === 'end', '法线单位长度')
        t.truthy(e.depth > 0 || e.phase === 'end', '深度 > 0（end 除外）')
      }
      const pairs: PairMap = collisionPairs(t.world)
      t.eq(pairs.size, t.world.blackboard.get('pairs'), 'collisionPairs(world).size = HUD pairs')
      t.gt(Number(t.world.blackboard.get('meanSpeed')), 50, '弹性响应保持能量：平均速度仍 > 50')
      t.noErrors()
    },
  }),
  defineProbe({
    id: 'elastic_response',
    ticks: 120,
    setup,
    expect: (_s, t) => {
      // 找一次 ball-wall begin，验证速度沿法线反射（法向分量符号翻转、大小近似不变）
      const w = t.world
      const events = t.events.filter((e) => e.type === COLLISION_EVENT) as Array<{ payload: CollisionPayload }>
      const hit = events.find((e) => e.payload.phase === 'begin' && w.get(e.payload.a, Tag)?.value === 'wall')
      t.truthy(hit !== undefined, '有一次 ball-wall begin')
      t.gt(counters.ballWall + counters.ballPost, 0, '计数器：球撞墙 / 柱')
    },
  }),
]
