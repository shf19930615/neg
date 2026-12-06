import { Emitter, PRESETS, ParticleSim, Position, Rng, Visual, configOf, defineProbe, particleCount, particlesOf, type EmitterData, type ParticleConfig, type Probe, type World } from '@neg/engine'
import { tuning } from './demo'

interface S {
  fire: number
  fountain: number
  burst: number
}

const setup = (world: World): S => {
  const s = { fire: -1, fountain: -1, burst: -1 }
  world.query(Emitter, (id, e) => {
    if (e.config) return // 自定义配置的发射器（预设也叫 fountain）归 custom_config 探针管
    if (e.preset === 'fire') s.fire = id
    else if (e.preset === 'fountain') s.fountain = id
    else s.burst = id
  })
  return s
}

function simOf(world: World, id: number): ParticleSim {
  return particlesOf(world).find((e) => e.id === id)!.sim
}

export const probes: Probe<S>[] = [
  defineProbe({
    id: 'rate_to_count',
    ticks: 29,
    setup,
    expect: (s, t) => {
      const tt = tuning(t.world)
      const fountain = simOf(t.world, s.fountain)
      const fire = simOf(t.world, s.fire)
      // 29 tick 内无死亡（fountain 寿命 ≥ 0.8 s = 48 tick）：发射数 = floor(29 × 80/60) = 38
      t.eq(fountain.count, 38, 'fountain rate 80：29 tick 发射 38 粒（累计器保留小数）')
      t.between(fire.count, 40, Math.floor(29 * (tt.demo.fireRate / 60)), `fire rate ${tt.demo.fireRate}：29 tick 发 58 粒，寿命 ≥ 0.4 s → 已死亡少数，存活 40..58`)
      t.eq(t.world.blackboard.get('fountainCount'), fountain.count, 'HUD fountainCount = sim.count')
      t.eq(t.world.blackboard.get('fireCount'), fire.count, 'HUD fireCount = sim.count')
      t.eq(simOf(t.world, s.burst).count, 0, 'burst rate 0：不自动发射')
      t.eq(t.world.blackboard.get('bursts'), 0, '29 tick 内未放烟花（burstEvery 90）')
      t.eq(configOf(t.world.get(s.fountain, Emitter)!).rate, PRESETS.fountain.rate, 'rate -1 → 预设 rate')
      t.eq(configOf(t.world.get(s.fire, Emitter)!).rate, tt.demo.fireRate, 'rate ≥ 0 覆盖预设')
    },
  }),
  defineProbe({
    id: 'first_tick',
    ticks: 1,
    setup,
    expect: (s, t) => {
      const tt = tuning(t.world)
      const fountain = simOf(t.world, s.fountain)
      t.eq(fountain.count, 1, '第 1 tick：80/60 = 1.33 → 发射 1 粒')
      t.lt(Math.abs(fountain.x[0]! - tt.layout.fountain.x), 3.1, '出生点 x 距发射器 < speed·dt = 3 px（角度 ±20° 的水平分量）')
      t.lt(fountain.y[0]!, tt.layout.fountain.y, '喷泉向上（y 减小）')
      t.gt(fountain.vy[0]!, -200, '初速在 speed 区间内')
      t.lt(fountain.vy[0]!, -100, '喷泉 vy 为负')
      t.between(fountain.ageOf(0), 0.001, 0.05, 'age ∈ (0, 0.05)：已推进 1 tick')
      t.eq(particleCount(t.world), particlesOf(t.world).reduce((n, e) => n + e.sim.count, 0), "blackboard 'particles' = 各 sim 之和（含自定义配置的发射器）")
    },
  }),
  defineProbe({
    id: 'lifetime_expires',
    ticks: 110,
    setup,
    inputs: [
      { f: 20, type: 'key', button: 'b', phase: 'down' },
      { f: 21, type: 'key', button: 'b', phase: 'up' },
    ],
    expect: (s, t) => {
      const fire = t.world.get(s.fire, Emitter)!
      t.eq([fire.active, t.world.get(s.fountain, Emitter)!.active], [false, false], 'B 暂停：连续发射器 active=false')
      t.eq(t.world.blackboard.get('paused'), true, 'HUD paused')
      t.eq(particleCount(t.world), 0, '暂停后最长寿命（fountain 1.4 s = 84 tick）过后全部消失')
      t.eq([simOf(t.world, s.fire).count, simOf(t.world, s.fountain).count], [0, 0], '两个 sim 都空')
      t.between(Number(t.world.blackboard.get('peak')), 30, 90, '暂停前粒子峰值在 30..90')
      t.eq(t.world.blackboard.get('bursts'), 0, '暂停后自动烟花也停')
    },
  }),
  defineProbe({
    id: 'burst_tap',
    ticks: 10,
    setup,
    inputs: [
      { f: 3, type: 'pointer', id: 1, phase: 'down', x: 120, y: 60 },
      { f: 4, type: 'pointer', id: 1, phase: 'up', x: 120, y: 60 },
      { f: 8, type: 'key', button: 'a', phase: 'down' },
      { f: 9, type: 'key', button: 'a', phase: 'up' },
    ],
    expect: (s, t) => {
      const tt = tuning(t.world)
      const burst = simOf(t.world, s.burst)
      t.eq(t.world.blackboard.get('bursts'), 2, 'tap 一次 + 按 a 一次 = 2 束')
      t.eq(burst.count, tt.demo.burstCount * 2, `2 × ${tt.demo.burstCount} 粒，10 tick 内无死亡`)
      t.eq([t.world.get(s.burst, Position)!.x, t.world.get(s.burst, Position)!.y], [120, 60], 'tap 把烟花底座移到 (120, 60)')
      let maxD = 0
      for (let i = 0; i < tt.demo.burstCount; i++) maxD = Math.max(maxD, Math.hypot(burst.x[i]! - 120, burst.y[i]! - 60))
      // 第一束已推进 7 tick：160 px/s × 7/60 ≈ 18.7 px + 重力 ½·60·(7/60)² ≈ 0.4 px
      t.lt(maxD, 20, `第一束离起点最远 ${maxD.toFixed(1)} px（speed ≤ 160，7 tick）`)
      t.gt(maxD, 1, '第一束已经在飞')
      t.between(burst.ageOf(0), 0.1, 0.3, 'ageOf(0) ∈ (7/48, 7/30)')
      t.eq(burst.ageOf(burst.count), 1, '越界索引 → 1')
      t.eq(t.world.blackboard.get('burstCount'), burst.count, 'HUD burstCount')
      t.eq(t.world.blackboard.get('dragging'), '', '空白处 tap 不是拖拽')
    },
  }),
  defineProbe({
    id: 'drag_emitter',
    ticks: 20,
    setup,
    inputs: [
      { f: 1, type: 'pointer', id: 1, phase: 'down', x: 80, y: 200 },
      { f: 10, type: 'pointer', id: 1, phase: 'move', x: 150, y: 120 },
      { f: 15, type: 'pointer', id: 1, phase: 'up', x: 150, y: 120 },
    ],
    expect: (s, t) => {
      const p = t.world.get(s.fire, Position)!
      t.eq([p.x, p.y], [150, 120], '火焰发射器跟着指针走到 (150, 120)')
      t.eq(t.world.blackboard.get('dragging'), '', '抬起后不再拖拽')
      t.eq(t.world.blackboard.get('hotTicks'), 14, '第 1..14 tick 高亮（按下即高亮，抬起即恢复）')
      t.eq(t.world.get(s.fire, Visual)!.key, 'emitter', '抬起后恢复普通视图')
      t.eq(t.world.blackboard.get('bursts'), 0, '按在发射器上不会放烟花')
      t.eq(t.world.get(s.fountain, Position)!.y, tuning(t.world).layout.fountain.y, '其他发射器不动')
      t.gt(simOf(t.world, s.fire).count, 0, '拖拽期间仍在发射')
    },
  }),
  defineProbe({
    id: 'sim_api',
    ticks: 30,
    setup,
    expect: (s, t) => {
      t.eq(Object.keys(PRESETS), ['fire', 'fountain', 'burst'], '三个预设')
      t.eq([PRESETS.burst.additive, PRESETS.fountain.additive, PRESETS.fire.additive], [true, false, true], 'additive 标记')
      const ed: EmitterData = Emitter({}).data
      t.eq(ed, { preset: 'fire', rate: -1, active: true }, 'Emitter 默认值')
      const o: ParticleConfig = configOf(Emitter({ preset: 'burst', rate: 5 }).data)
      t.eq([o.rate, o.life, o.additive], [5, PRESETS.burst.life, true], 'configOf 覆盖 rate，其余来自预设')
      t.eq(configOf(Emitter({ preset: 'nope' }).data), PRESETS.fire, '未知预设回退 fire')
      t.truthy(configOf(Emitter({ preset: 'burst', rate: 5 }).data) === o, '同参数记忆化：同一对象（系统据此判断配置是否变化）')
      // 环形缓冲
      const ring = new ParticleSim({ ...PRESETS.burst, max: 8 })
      t.eq(ring.maxParticles, 8, 'maxParticles 来自 cfg.max')
      ring.emit(0, 0, 20, new Rng(1))
      t.eq(ring.count, 8, '超过 max 覆盖最老的')
      // 同 seed 两份 sim 逐步一致
      const a = new ParticleSim(PRESETS.fountain)
      const b = new ParticleSim(PRESETS.fountain)
      a.emit(5, 5, 30, new Rng(7))
      b.emit(5, 5, 30, new Rng(7))
      a.update(0.05)
      b.update(0.05)
      t.truthy(Array.from(a.x).every((v, i) => v === b.x[i]) && Array.from(a.vy).every((v, i) => v === b.vy[i]), '同 seed → 位置 / 速度逐元素一致')
      t.eq(a.count, 30, 'count')
      // 半隐式欧拉 + 重力
      const g = new ParticleSim({ ...PRESETS.fountain, speed: [0, 0], gravity: { x: 10, y: 20 }, angle: [0, 0] })
      g.emit(100, 100, 1, new Rng(3))
      g.update(0.5)
      t.near(g.vx[0]!, 5, 1e-6, 'vx = 0 + g.x·dt')
      t.near(g.vy[0]!, 10, 1e-6, 'vy = 0 + g.y·dt')
      t.near(g.x[0]!, 102.5, 1e-6, 'x = 100 + vx·dt')
      t.near(g.y[0]!, 105, 1e-6, 'y = 100 + vy·dt')
      g.update(10)
      t.eq([g.count, g.ageOf(0)], [0, 1], '寿命耗尽 → count 0，ageOf 钳位 1')
      // 世界里的 sim：三个发射器各一个
      t.eq(particlesOf(t.world).length, 4, 'particlesOf = 4 个 sim（3 个预设 + 1 个自定义配置）')
      t.gt(simOf(t.world, s.fire).count, 0, 'fire 30 tick 后有粒子')
      t.eq(particleCount(t.world), particlesOf(t.world).reduce((n, e) => n + e.sim.count, 0), "blackboard 'particles' = 总数")
    },
  }),
  // 自定义配置：Emitter.config 逐字段覆盖预设（绿色、朝下的孢子）—— configOf 按 config 对象身份记忆化
  defineProbe({
    id: 'custom_config',
    ticks: 30,
    setup,
    expect: (_s, t) => {
      const tt = tuning(t.world)
      let custom: EmitterData | undefined
      let customId = -1
      t.world.query(Emitter, (id, e) => {
        if (e.config) [custom, customId] = [e, id]
      })
      t.truthy(custom, '有一个带自定义配置的发射器')
      const base = PRESETS[tt.custom.preset as keyof typeof PRESETS]
      const cfg = configOf(custom!)
      t.eq([cfg.color, cfg.gravity, cfg.angle, cfg.speed], [tt.custom.color, tt.custom.gravity, tt.custom.angle, tt.custom.speed], 'config 逐字段覆盖预设')
      t.eq([cfg.rate, cfg.max, cfg.life], [base.rate, base.max, base.life], '没写的字段（rate -1 / max / life）保持预设')
      t.eq(configOf(custom!) === cfg, true, '同一个 config 对象 → 同一个配置对象（系统据此判断"配置没变"）')
      const other = configOf({ preset: 'fire', rate: -1, active: true, config: { color: [1, 2] } })
      t.eq([other !== cfg, other.color], [true, [1, 2]], '别的 config 对象 → 另一份配置')
      t.eq(simOf(t.world, customId).cfg === cfg, true, '世界里的 sim 用的就是这份配置')
      t.gt(simOf(t.world, customId).count, 0, '30 tick 后按自定义配置发射了粒子')
    },
  }),
]
