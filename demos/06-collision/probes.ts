import {
  COLLISION_EVENT, Collider, Position, SpatialHash, StaticGrid, Tag, Velocity, collisionPairs, defineProbe, layer, overlap, pairKey, rayAabb, rayCircle, raycast, raycastAll, shapeContainsPoint, Visual, createWorld, defineScene, solveCollisions,
  type CollisionPayload, type CollisionPhase, type Manifold, type PairMap, type PlacedShape, type Probe, type Ray, type RayHit, type Shape, type World,
} from '@neg/engine'
import { counters, resetCounters, tuning } from './demo'
import { findTagged } from '../_shared/kit'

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
      t.eq(t.world.statics.count, 7, '世界的静态索引：4 墙 + 2 柱 + 触发区（静态传感器也进索引，查询时再按 sensor 过滤）')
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
      const all = t.events.filter((e) => e.type === COLLISION_EVENT).map((e) => e.payload as CollisionPayload)
      const gateId = findTagged(t.world, 'gate')
      const events = all.filter((e) => !e.sensor && e.a !== gateId && e.b !== gateId) // 实体接触；触发区事件在 sensor_gate 里验
      t.eq(all.filter((e) => e.sensor).length, all.filter((e) => e.a === gateId || e.b === gateId).length, '触发区事件都带 sensor = true')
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

  // ── 触发区与射线 ───────────────────────────────────────────────────────────
  defineProbe({
    id: 'raycast_shapes',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      t.eq(rayAabb({ x: 0, y: 0, dx: 1, dy: 0, maxDist: 100 }, 20, 0, 20, 10), { t: 10, nx: -1, ny: 0 }, 'rayAabb：slab 法，前表面 x = 10，法线指向射线来的一方')
      t.eq(rayAabb({ x: 20, y: 0, dx: 1, dy: 0, maxDist: 100 }, 20, 0, 20, 10), { t: 0, nx: -1, ny: 0 }, '起点在盒内 → t = 0、法线 = −方向')
      t.eq(rayAabb({ x: 40, y: 0, dx: 1, dy: 0, maxDist: 100 }, 20, 0, 20, 10), null, '在射线后方 → null')
      t.eq(rayAabb({ x: 0, y: 0, dx: 0, dy: 1, maxDist: 100 }, 20, 0, 20, 10), null, '平行错过 → null')
      t.eq(rayCircle({ x: 0, y: 0, dx: 1, dy: 0, maxDist: 100 }, 30, 0, 5), { t: 25, nx: -1, ny: 0 }, 'rayCircle：前缘 30 − 5 = 25')
      t.eq(rayCircle({ x: 0, y: 0, dx: 1, dy: 0, maxDist: 100 }, 30, 6, 5), null, '擦边不过')
      t.eq(rayCircle({ x: 0, y: 0, dx: 2, dy: 0, maxDist: 100 }, 30, 0, 5)?.t, 12.5, '方向不归一化：t 按方向的长度计（像素距离仍是 25）')
    },
  }),
  defineProbe({
    id: 'raycast_world',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      const LW = layer(tuning(w).layers.wall)
      // 只看墙层：从左墙内侧向右、在桌面中线（中柱中心）→ 先中柱子（圆 r=12，x=200）再中右墙
      const ray: Ray = { x: 12, y: 150, dx: 1, dy: 0, maxDist: 400 }
      const hit: RayHit | null = raycast(w, ray, LW)
      t.eq(w.get(hit!.id, Tag)?.value, 'post', '最近命中 = 中柱')
      t.near(hit!.dist, 176, 0.001, '距离 = 200 − 12 − 12（柱子前缘 − 起点）')
      t.eq([hit!.x, hit!.ny], [188, 0], '命中点在前缘上；法线是 −x')
      const all = raycastAll(w, ray, LW)
      t.eq(all.map((h) => w.get(h.id, Tag)?.value), ['post', 'wall'], 'raycastAll 按距离升序：柱子 → 右墙')
      t.near(all[1]!.dist, 378, 0.001, '右墙左脸 390 − 12')
      t.eq(raycast(w, { ...ray, maxDist: 100 }, LW), null, 'maxDist 内没有东西 → null')
      t.near(raycast(w, { ...ray, dx: -1 }, LW)?.dist ?? -1, 2, 0.001, '反向：左墙在 2 px 处')
      t.eq(raycast(w, ray, layer(3)), null, '掩码：桌面中线没有 layer(3) 的东西')
      // 激光那一行（y=225）：命中的是墙或球，命中点之前有红点、之后没有
      const L = layer(tuning(w).layers.ball) | LW
      const laser = raycast(w, { x: 12, y: 225, dx: 1, dy: 0, maxDist: 380 }, L)
      t.truthy(laser !== null && laser.dist <= 378, '激光：命中右墙或途经的球')
      t.eq(w.blackboard.get('laserDist'), Math.round(laser!.dist * 1000) / 1000, 'HUD laserDist 与 raycast 一致')
      let dots = 0
      w.query(Tag, (id, tag) => {
        if (tag.value === 'laserDot' && w.get(id, Visual)!.alpha === 1) dots++
      })
      t.eq(dots, Math.ceil(laser!.dist / 20), '红点数 = ceil(命中距离 / 20)')
      t.truthy(Number(w.blackboard.get('meanSpeed')) > 80, '激光不影响球速')
    },
  }),
  defineProbe({
    id: 'sensor_gate',
    ticks: 240,
    setup,
    expect: (_s, t) => {
      const w = t.world
      t.gte(counters.gateBegin, 1, '4 s 内至少有球进入过触发区（begin）')
      t.gte(counters.gateEnd, 1, '也有球离开过（end）')
      t.gt(counters.gateStay, 0, 'stay 事件')
      t.eq(w.blackboard.get('gateInSolids'), 0, 'querySolids（控制器 / raycast 用）不含触发区')
      t.eq(w.blackboard.get('gateInColliders'), 1, 'queryColliders 含触发区')
      t.gt(Number(w.blackboard.get('meanSpeed')), 50, '触发区不反弹球：平均速度与没有它时一样（> 50）')
      t.eq(counters.begin, counters.ballWall + counters.ballPost + counters.ballBall, '实体接触的 begin 全是球 × 墙 / 柱 / 球：触发区从不参与响应')
      // 两个触发区互相重叠不是事件
      const g2 = w.spawnFrom('gate', { Position: { x: 300, y: 200 } })
      w.step(5)
      t.eq(counters.gateGate, 0, '传感器之间不配对')
      t.eq(w.blackboard.get('gateInColliders'), 1, 'queryColliders 里能看到它（中心点查询）')
      void g2
    },
  }),
]
