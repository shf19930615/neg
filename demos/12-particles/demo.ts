import { Emitter, Position, Visual, configOf, defineScene, defineSystem, particlesOf, particleSystem, type EntityId, type World } from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { findTagged } from '../_shared/kit'
import { bots } from './bots'
import { probes } from './probes'
import { view } from './view'
import type { TuningData } from './content'

/**
 * 12-particles —— 三个发射器：fire（rate 来自 tuning）、fountain（预设 rate）、burst（rate 0，只手动 emit）。
 * 按住发射器拖动（高亮）；在空白处 tap / 按 a 在该点放一束烟花；每 burstEvery tick 自动放一次；B 暂停 / 恢复。
 * 粒子本身不进哈希，但 'particles' 随机流在哈希里 → 回放一致。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

interface PState {
  dragId: EntityId | null
  paused: boolean
  bursts: number
  peak: number
  lastBurstTick: number
  hotTicks: number
}

export const EMITTERS = ['fire', 'fountain', 'burst'] as const

function state(world: World): PState {
  let s = world.blackboard.get('_pstate') as PState | undefined
  if (!s) world.blackboard.set('_pstate', (s = { dragId: null, paused: false, bursts: 0, peak: 0, lastBurstTick: 0, hotTicks: 0 }))
  return s
}

function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by)
}

function firework(world: World, burstId: EntityId, x: number, y: number, st: PState): void {
  const t = tuning(world)
  const pos = world.get(burstId, Position)
  if (pos) {
    pos.x = x
    pos.y = y
  }
  const sim = particlesOf(world).find((e) => e.id === burstId)?.sim
  sim?.emit(x, y, t.demo.burstCount, world.rng.stream('particles'))
  st.bursts++
  st.lastBurstTick = world.tick
}

export const scene = defineScene({
  name: '12-particles',
  systems: [
    particleSystem(),
    defineSystem('sim', 'particleView', (world) => {
      const t = tuning(world)
      const st = state(world)
      const ids = EMITTERS.map((tag) => findTagged(world, tag))
      const [fire, fountain, burst] = ids as [EntityId, EntityId, EntityId]
      // B：暂停 / 恢复连续发射器（rate > 0：fire / fountain / 自定义配置的孢子；burst 是 rate 0 只手动，不受影响，但自动烟花也停）
      if (world.input.pressed.b) {
        st.paused = !st.paused
        world.query(Emitter, (_id, e) => {
          if (configOf(e).rate > 0) e.active = !st.paused
        })
      }
      // 指针：按下点在发射器旁 → 拖拽；否则在该点放烟花
      for (const p of world.input.pointers) {
        if (p.pressed) {
          const target = ids.find((id) => {
            const pos = world.get(id, Position)!
            return dist(pos.x, pos.y, p.x, p.y) <= t.demo.grabRadius
          })
          if (target !== undefined) st.dragId = target
          else firework(world, burst, p.x, p.y, st)
        }
        if (st.dragId !== null && p.down) {
          const pos = world.get(st.dragId, Position)!
          pos.x = p.x
          pos.y = p.y
        }
        if (p.released) st.dragId = null
      }
      // a：在烟花底座处放一束
      if (world.input.pressed.a) {
        const bp = world.get(burst, Position)!
        firework(world, burst, bp.x, bp.y, st)
      }
      // 自动烟花
      if (!st.paused && world.tick - st.lastBurstTick >= t.demo.burstEvery) {
        const bp = world.get(burst, Position)!
        firework(world, burst, bp.x, bp.y, st)
      }
      // 视图状态：拖拽高亮
      let hot = false
      for (const id of ids) {
        const v = world.get(id, Visual)!
        const isHot = st.dragId === id
        v.key = isHot ? 'emitterHot' : world.get(id, Emitter)!.preset === 'burst' ? 'burstBase' : 'emitter'
        hot ||= isHot
      }
      if (hot) st.hotTicks++
      // HUD 镜像
      const counts = { fire: 0, fountain: 0, burst: 0 }
      for (const e of particlesOf(world)) {
        if (e.id === fire) counts.fire = e.sim.count
        else if (e.id === fountain) counts.fountain = e.sim.count
        else if (e.id === burst) counts.burst = e.sim.count
      }
      const total = counts.fire + counts.fountain + counts.burst
      st.peak = Math.max(st.peak, total)
      world.blackboard.set('fireCount', counts.fire)
      world.blackboard.set('fountainCount', counts.fountain)
      world.blackboard.set('burstCount', counts.burst)
      world.blackboard.set('bursts', st.bursts)
      world.blackboard.set('peak', st.peak)
      world.blackboard.set('paused', st.paused)
      world.blackboard.set('dragging', st.dragId === null ? '' : EMITTERS[ids.indexOf(st.dragId)] ?? '')
      world.blackboard.set('hotTicks', st.hotTicks)
    }),
  ],
  setup(world) {
    const t = tuning(world)
    // 负载倍率（neg stress：?stress=L）：每种发射器 ×L，5 列网格排布（ParticleSim 是 CPU SoA，粒子数 ×L）
    const L = world.data.has('stress') ? Math.max(1, world.data.get<number>('stress')) : 1
    for (const tag of EMITTERS) {
      for (let k = 0; k < L; k++) {
        const id = world.spawnFrom(tag, { Position: { x: t.layout[tag].x + (k % 5) * 40, y: t.layout[tag].y + Math.floor(k / 5) * 40 } })
        if (tag === 'fire') world.get(id, Emitter)!.rate = t.demo.fireRate
      }
    }
    // 自定义配置的发射器（Emitter.config = 预设 + 逐字段覆盖）：绿色、朝下的"孢子"——
    // 曾只有 3 个写死的预设，要别的颜色只能自己 new ParticleSim 塞进私有键（T3 swarm-arena）
    const { preset, x, y, ...fields } = t.custom
    world.spawn(Position({ x, y }), Visual({ key: 'emitter', z: 1 }), Emitter({ preset, rate: -1, config: fields }))
  },
})

export const components = [Emitter]

export const demo: DemoDef = {
  id: '12-particles',
  title: 'Particles：fire / fountain / burst（SoA + 隔离 rng 流）',
  modules: ['particles'],
  components,
  scene,
  view,
  viewSize: { w: 400, h: 300 },
  background: 0x0f1115,
  bots,
  probes,
  // 平衡闭环标准参数：design/constraints.ts 的区间以 runs 5 × 600 tick 的报告为依据
  // 页面验收指南（壳渲染"应看到 / 试一试"，功能验收一键跑 probes）
  guide: {
    shouldSee: ['左：火焰（加色）、中：喷泉（蓝色抛物线）、烟花底座（灰方块）', 'HUD：fire / fountain / burst 粒子数、bursts、peak'],
    try: [
      {
        do: '按住任一发射器拖动',
        expect: '变黄高亮并跟手，粒子在新位置发射',
      },
      {
        do: '点空白处 / 按空格（按钮 a）',
        expect: '在该点炸一束烟花（bursts +1）',
      },
      {
        do: '按 X（按钮 b）',
        expect: '暂停发射，最长 1.4 s 后粒子归零',
      },
    ],
  },
  // T4 压力标准参数（neg stress）：×10 = 30 个发射器；每帧成本 p50 3.0 / p95 4.2 ms（粒子是共享纹理的精灵池；2026-12-06；机器被占用时 5.8 / 6.9）。
  // 场景树允许 +400：粒子精灵池按最大粒子数填满后不再增长（池填满 = 前半段涨、后半段趋平）
  stress: { level: 10, seconds: 10, soak: 30, bot: 'fireworks', budget: { maxNodeGrowth: 400 } },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 62, bot: 'fireworks', seed: 1 },
}
