import {
  COLLISION_EVENT, Collider, Position, SpatialHash, StaticGrid, Tag, Velocity, Visual, collisionPairs, defineScene, defineSystem, layer, raycast,
  type CollisionPayload, type World,
} from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { findTagged, round3 } from '../_shared/kit'
import { bots } from './bots'
import { probes } from './probes'
import { view } from './view'
import type { TuningData } from './content'

/**
 * 06-collision —— 弹球台：球在四面墙 + 两根柱子间弹跳，球与球弹性交换法向速度；紫色的 ghost 谁都不碰。
 * 碰撞响应在 setup 里订阅 Collision 事件完成（引擎只检测、发事件）。
 * 检测层的另外两件事：触发区（Collider.sensor：青色闸门，球穿过只发事件不反弹）与射线（raycast / raycastAll：桌面下方一束激光，
 * 每 tick 取最近命中 —— 球经过时命中点从右墙跳到球上）。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

export const counters = { begin: 0, stay: 0, end: 0, ballBall: 0, ballWall: 0, ballPost: 0, gateBegin: 0, gateStay: 0, gateEnd: 0, gateGate: 0 }

export function resetCounters(): void {
  counters.begin = counters.stay = counters.end = counters.ballBall = counters.ballWall = counters.ballPost = 0
  counters.gateBegin = counters.gateStay = counters.gateEnd = counters.gateGate = 0
}

/** 弹性响应：墙 → 沿法线反射并推出；球-球 → 交换法向速度分量并各推开一半 */
export function respond(world: World, e: CollisionPayload): void {
  if (e.sensor) return // 触发区不是实体接触：不反弹、不推出
  if (e.phase !== 'begin' && e.phase !== 'stay') return
  const pa = world.get(e.a, Position)
  const pb = world.get(e.b, Position)
  const va = world.get(e.a, Velocity)
  const vb = world.get(e.b, Velocity)
  const ta = world.get(e.a, Tag)?.value ?? ''
  const tb = world.get(e.b, Tag)?.value ?? ''
  if (!pa || !pb) return
  const aDyn = va !== undefined
  const bDyn = vb !== undefined
  const push = (depth: number): void => {
    if (aDyn && bDyn) {
      pa.x -= (e.nx * depth) / 2
      pa.y -= (e.ny * depth) / 2
      pb.x += (e.nx * depth) / 2
      pb.y += (e.ny * depth) / 2
    } else if (aDyn) {
      pa.x -= e.nx * depth
      pa.y -= e.ny * depth
    } else if (bDyn) {
      pb.x += e.nx * depth
      pb.y += e.ny * depth
    }
  }
  if (aDyn && bDyn) {
    const da = va!.vx * e.nx + va!.vy * e.ny
    const db = vb!.vx * e.nx + vb!.vy * e.ny
    if (da - db > 0) {
      va!.vx += (db - da) * e.nx
      va!.vy += (db - da) * e.ny
      vb!.vx += (da - db) * e.nx
      vb!.vy += (da - db) * e.ny
    }
    if (e.phase === 'begin') counters.ballBall++
  } else {
    const v = aDyn ? va! : vb!
    const d = v.vx * e.nx + v.vy * e.ny
    const into = aDyn ? d : -d // 朝向对方的分量
    if (into > 0) {
      // 反射 v' = v − 2(v·n)n 对任意单位法线成立，与谁是 a/b 无关（曾写成 += ：法向分量 ×3 → 能量爆炸，被 ball_bounce_energy 抓到）
      v.vx -= 2 * d * e.nx
      v.vy -= 2 * d * e.ny
    }
    if (e.phase === 'begin') {
      if (tb === 'post' || ta === 'post') counters.ballPost++
      else counters.ballWall++
    }
  }
  push(e.depth)
}

export const scene = defineScene({
  name: 'collision',
  systems: [
    defineSystem('sim', 'move', (world, dt) => {
      world.query(Position, Velocity, (_id, p, v) => {
        p.x += v.vx * dt
        p.y += v.vy * dt
      })
    }),
    // 激光：每 tick 一次 raycast（只看球层与墙层），命中点之前画一串红点，命中点画火花；HUD 读 blackboard
    defineSystem('sim', 'laser', (world) => {
      const t = tuning(world)
      const L = layer(t.layers.ball) | layer(t.layers.wall)
      const hit = raycast(world, { x: t.laser.x, y: t.laser.y, dx: 1, dy: 0, maxDist: t.laser.maxDist }, L)
      const reach = hit ? hit.dist : t.laser.maxDist
      world.blackboard.set('laserDist', hit ? round3(hit.dist) : -1)
      world.blackboard.set('laserHit', hit ? (world.get(hit.id, Tag)?.value ?? '?') : 'none')
      let k = 0
      world.query(Tag, (id, tag) => {
        if (tag.value !== 'laserDot') return
        const x = t.laser.x + t.laser.gap * k++
        const v = world.get(id, Visual)
        const p = world.get(id, Position)
        if (!v || !p) return
        v.alpha = x < reach ? 1 : 0
        p.x = x
        p.y = t.laser.y
      })
      const spark = findTagged(world, 'laserHit')
      if (spark >= 0) {
        const p = world.get(spark, Position)
        const v = world.get(spark, Visual)
        if (p && v) {
          if (hit) {
            p.x = hit.x
            p.y = hit.y
            v.alpha = 1
          } else v.alpha = 0
        }
      }
    }),
    defineSystem('cleanup', 'stats', (world) => {
      // 触发区在两种查询里的差别：控制器 / raycast 用的 querySolids 不含它，queryColliders 含
      const gate = findTagged(world, 'gate')
      if (gate >= 0) {
        const gp = world.get(gate, Position)!
        const rect = { x: gp.x - 1, y: gp.y - 1, w: 2, h: 2 }
        world.blackboard.set('gateInSolids', world.querySolids(rect).some((s) => s.id === gate) ? 1 : 0)
        world.blackboard.set('gateInColliders', world.queryColliders(rect).some((s) => s.id === gate) ? 1 : 0)
      }
      world.blackboard.set('gateBegin', counters.gateBegin)
      world.blackboard.set('gateStay', counters.gateStay)
      world.blackboard.set('gateEnd', counters.gateEnd)
      let speed = 0
      let n = 0
      world.query(Velocity, (_id, v) => {
        speed += Math.sqrt(v.vx * v.vx + v.vy * v.vy)
        n++
      })
      world.blackboard.set('meanSpeed', n > 0 ? round3(speed / n) : 0)
      world.blackboard.set('pairs', collisionPairs(world).size)
      world.blackboard.set('statics', world.statics.count)
      world.blackboard.set('cells', world.stats().components.Collider ?? 0)
      const c = world.eventCounts()
      world.blackboard.set('begin', counters.begin)
      world.blackboard.set('stay', counters.stay)
      world.blackboard.set('end', counters.end)
      world.blackboard.set('ballBall', counters.ballBall)
      world.blackboard.set('ballWall', counters.ballWall)
      world.blackboard.set('logBegin', c['Collision'] ?? 0)
    }),
  ],
  setup(world) {
    const t = tuning(world)
    resetCounters()
    const W = t.view.w
    const H = t.view.h
    const th = t.wall
    // 四面墙
    const walls: Array<[number, number, number, number]> = [
      [W / 2, th / 2, W, th],
      [W / 2, H - th / 2, W, th],
      [th / 2, H / 2, th, H],
      [W - th / 2, H / 2, th, H],
    ]
    for (const [x, y, w, h] of walls) world.spawnFrom('wall', { Position: { x, y }, Collider: { w, h } })
    world.spawnFrom('post', { Position: { x: W / 2, y: H / 2 } })
    world.spawnFrom('post', { Position: { x: W / 4, y: H / 4 }, Collider: { r: 8 } })
    const r = world.rng.stream('spawn')
    const L = layer(t.layers.ball)
    const LW = layer(t.layers.wall)
    const LG = layer(t.layers.ghost)
    // 负载倍率（neg stress：?stress=L）：球数 ×L（空间哈希 + 碰撞求解）
    const S = world.data.has('stress') ? Math.max(1, world.data.get<number>('stress')) : 1
    for (let i = 0; i < t.ball.count * S; i++) {
      const a = r.range(0, Math.PI * 2)
      world.spawnFrom('ball', {
        Position: { x: r.range(40, W - 40), y: r.range(40, H - 40) },
        Velocity: { vx: Math.cos(a) * t.ball.speed, vy: Math.sin(a) * t.ball.speed },
        Collider: { r: r.range(t.ball.rMin, t.ball.rMax), layer: L, mask: L | LW },
      })
    }
    world.spawnFrom('ghost', { Position: { x: 60, y: H - 60 }, Velocity: { vx: 40, vy: -30 }, Collider: { layer: LG, mask: 0 } })
    // 触发区（传感器）+ 激光的点与火花
    world.spawnFrom('gate', { Position: { x: t.gate.x, y: t.gate.y }, Collider: { w: t.gate.w, h: t.gate.h } })
    for (let i = 0; i < t.laser.dots; i++) world.spawnFrom('laserDot')
    world.spawnFrom('laserHit')
    world.events.on<CollisionPayload>(COLLISION_EVENT, (e) => {
      const p = e.payload
      if (p.sensor) {
        const both = world.get(p.a, Tag)?.value === 'gate' && world.get(p.b, Tag)?.value === 'gate'
        if (both) counters.gateGate++
        else if (p.phase === 'begin') counters.gateBegin++
        else if (p.phase === 'stay') counters.gateStay++
        else counters.gateEnd++
        return
      }
      counters[p.phase]++
      respond(world, p)
    })
    // 演示 StaticGrid / SpatialHash 作为公开 API：静态索引数量与一次手动宽相
    const grid: StaticGrid = world.statics
    world.blackboard.set('gridCount', grid.count)
    const hash = new SpatialHash(64)
    world.query(Position, Collider, (id, p, c) => hash.insert(id, p.x - c.r, p.y - c.r, p.x + c.r, p.y + c.r))
    world.blackboard.set('manualCells', hash.cellCount)
  },
})

export const demo: DemoDef = {
  id: '06-collision',
  title: 'Collision：层掩码 / AABB·圆窄相流形 / begin·stay·end / 触发区 / 射线 / SpatialHash',
  modules: ['collision', 'spatial'],
  scene,
  view,
  viewSize: { w: 400, h: 300 },
  background: 0x0f1115,
  bots,
  probes,
  // 平衡闭环标准参数：design/constraints.ts 的区间以 runs 5 × 600 tick 的报告为依据
  // 页面验收指南（壳渲染"应看到 / 试一试"，功能验收一键跑 probes）
  guide: {
    shouldSee: ['10 个球在四面墙 + 两根柱子间弹跳', '紫色 ghost 穿过一切（mask 0）', '右侧半透明青色闸门 = 触发区：球直接穿过，不反弹；HUD gate begin/stay/end 在变', '桌面下方一串红点 = 激光（raycast）：画到最近命中点为止，命中点有白色火花；球经过时火花跳到球上，HUD laser hit 在 ball / wall 之间切换', 'HUD：配对数、begin/stay/end、球×球 / 球×墙 计数、平均速度 ≈ 初速'],
    try: [
      {
        do: '看 10 秒',
        expect: '球不重叠、不飞出墙、平均速度不增长（反射不增能）',
      },
      {
        do: '点「运行 probe」',
        expect: 'AABB / 圆 / 混合法线与深度、掩码双向匹配、begin/stay/end 计数、触发区事件、raycast / raycastAll 全 ✓',
      },
    ],
  },
  // T4 压力标准参数（neg stress）：×20 = 200 个球碰撞；每帧成本 p50 1.3 / p95 2.2 ms（固定步进 + 同步 + 软件光栅化，2026-12-06；机器被占用时 5.0 / 7.7）。
  // 帧节奏（rAF 间隔）跟环境基线走（空画布 33 ms 的机器上这里也是 33 ms），门禁看的是每帧成本；预算用引擎默认
  stress: { level: 20, seconds: 10, soak: 30 },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 180, seed: 1 },
}

