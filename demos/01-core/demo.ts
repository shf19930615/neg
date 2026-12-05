import {
  FIXED_DT, HashState, TAU, Position, Velocity, Visual, clamp, damp, defineComponent, defineScene, defineSystem, dist, dot, hashString,
  hashString64, len, lerp, rectContains, rectFromCenter, rectsOverlap, scale, secToTick, sign, stableStringify, sub, tickToSec, v2,
  type Rect, type Vec2, type World,
} from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { findTagged, round3 } from '../_shared/kit'
import { bots } from './bots'
import { probes } from './probes'
import { view } from './view'
import type { TuningData } from './content'

/**
 * 01-core —— 三圈星环：位置全由 core 的向量算出来；跟随者用 damp 追逐内环 0 号；每秒一次 pulse 事件；
 * HUD 展示 tick↔秒、哈希、事件计数。probes 覆盖 core 的全部语义。
 */

/** 轨道参数（demo 自己的组件：纯数据） */
export const Orbit = defineComponent<{ ring: number; phase: number; radius: number; speed: number }>('Orbit', (i) => ({ ring: 0, phase: 0, radius: 60, speed: 1, ...i }))

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

export const fieldRect = (t: TuningData): Rect => rectFromCenter(t.center.x, t.center.y, t.field.w, t.field.h)

export function orbitTarget(t: TuningData, o: { phase: number; radius: number; speed: number }, tick: number): Vec2 {
  const a = o.phase + ((o.speed * tick * FIXED_DT) % TAU)
  return v2(t.center.x + Math.cos(a) * o.radius, t.center.y + Math.sin(a) * o.radius)
}

export const scene = defineScene({
  name: 'core',
  systems: [
    defineSystem('sim', 'orbit', (world, dt) => {
      const t = tuning(world)
      world.query(Position, Velocity, Orbit, (_id, p, v, o) => {
        const target = orbitTarget(t, o, world.tick)
        const delta = sub(target, { x: p.x, y: p.y })
        v.vx = delta.x / dt
        v.vy = delta.y / dt
        p.x = target.x
        p.y = target.y
      })
    }),
    defineSystem('sim', 'pulse', (world) => {
      const t = tuning(world)
      if (world.tick % secToTick(t.pulseEverySec) === 0) world.events.emit('pulse', { tick: world.tick, ring: world.tick % t.rings.length })
      if (world.input.pressed.a) world.events.emit('manual', world.tick)
    }),
    defineSystem('sim', 'follower', (world, dt) => {
      const t = tuning(world)
      const target = findTagged(world, 'ring0')
      const tp = world.get(target, Position)
      const fid = findTagged(world, 'follower')
      const fp = world.get(fid, Position)
      const fv = world.get(fid, Velocity)
      if (!tp || !fp || !fv) return
      const before: Vec2 = { x: fp.x, y: fp.y }
      fp.x = damp(fp.x, tp.x, t.follower.lambda, dt)
      fp.y = damp(fp.y, tp.y, t.follower.lambda, dt)
      fv.vx = (fp.x - before.x) / dt
      fv.vy = (fp.y - before.y) / dt
      world.blackboard.set('followerDist', round3(dist(fp, tp)))
      // rectsOverlap：跟随者与目标的 12×12 框是否相交 → HUD"贴近"指示
      world.blackboard.set('near', rectsOverlap(rectFromCenter(fp.x, fp.y, 12, 12), rectFromCenter(tp.x, tp.y, 12, 12)))
      // 场地约束：rectContains 判定 + clamp 兜底
      const f = fieldRect(t)
      world.blackboard.set('inside', rectContains(f, fp.x, fp.y))
      fp.x = clamp(fp.x, f.x, f.x + f.w)
      fp.y = clamp(fp.y, f.y, f.y + f.h)
    }),
    defineSystem('cleanup', 'stats', (world) => {
      const t = tuning(world)
      const fid = findTagged(world, 'follower')
      const fp = world.get(fid, Position)
      if (!fp) return
      world.blackboard.set('hashSample', new HashState().update(fp.x).update(fp.y).digest())
      world.blackboard.set('hashOfSample', hashString64(stableStringify({ x: round3(fp.x), y: round3(fp.y) })))
      world.blackboard.set('seedHash', hashString('core'))
      const first = world.get(findTagged(world, 'ring0'), Position)
      world.blackboard.set('ring0Radius', round3(len(sub(first ?? { x: 0, y: 0, px: 0, py: 0 }, { x: t.center.x, y: t.center.y }))))
      world.blackboard.set('phase', round3(lerp(0, 1, ((world.tick * FIXED_DT) / tickToSec(secToTick(2))) % 1)))
      world.blackboard.set('dirX', sign(world.get(fid, Velocity)?.vx ?? 0))
      world.blackboard.set('alignment', round3(dot(scale({ x: 1, y: 0 }, 1), { x: Math.cos(world.tick * FIXED_DT), y: 0 })))
      world.query(Visual, () => void 0) // Visual 组件存在性（渲染层读）
    }),
  ],
  setup(world) {
    const t = tuning(world)
    const spawn = world.rng.stream('spawn')
    t.rings.forEach((ring, ri) => {
      for (let i = 0; i < ring.count; i++) {
        world.spawnFrom('orbiter', {
          Position: { x: t.center.x + ring.radius, y: t.center.y },
          Collider: { r: 4, layer: 1 << ring.layer, mask: 0 },
          Tag: { value: ri === 0 && i === 0 ? 'ring0' : `ring${ri}` },
          Orbit: { ring: ri, phase: spawn.range(0, TAU), radius: ring.radius, speed: ring.speed },
        })
      }
    })
    world.spawnFrom('follower', { Position: { x: t.center.x - 80, y: t.center.y - 40 } })
    world.events.on<{ tick: number }>('pulse', (e) => {
      world.blackboard.set('pulses', ((world.blackboard.get('pulses') as number | undefined) ?? 0) + 1)
      world.blackboard.set('lastPulse', e.payload.tick)
    })
    world.events.on<number>('manual', () => {
      world.blackboard.set('manual', ((world.blackboard.get('manual') as number | undefined) ?? 0) + 1)
    })
  },
})

export const components = [Orbit]

export const demo: DemoDef = {
  id: '01-core',
  title: 'Core：数学 / 随机 / 哈希 / 事件 / 时钟 / 层掩码',
  modules: ['core'],
  scene,
  view,
  viewSize: { w: 400, h: 300 },
  background: 0x0f1115,
  bots,
  probes,
  // 平衡闭环标准参数：design/constraints.ts 的区间以 runs 5 × 600 tick 的报告为依据
  // 页面验收指南（壳渲染"应看到 / 试一试"，功能验收一键跑 probes）
  guide: {
    shouldSee: ['三圈星环上的点（位置由 v2/add/sub/scale/len 算出）', '一个跟随者用 damp 追逐 ring0 上的点', '每秒一次 pulse：HUD pulses +1、pulse 环闪一下', 'HUD：tickToSec 换算、HashState / hashString64、Accumulator 的 alpha'],
    try: [
      {
        do: '按空格（按钮 a）',
        expect: 'HUD manual +1（手动 pulse 事件）',
      },
      {
        do: '点「运行 6 个 probe」',
        expect: '72 条断言全 ✓：rng 同 seed 同序列、fork 不扰动父流、HashState 顺序敏感、Accumulator 追帧上限、EventBus ring 淘汰',
      },
    ],
  },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 90, seed: 1, bot: 'pulsar' },
}
