import type { Rng } from '../core/rng'
import { defineComponent, defineSystem, type EntityId, type System, type World } from '../world'
import { Position } from '../world/components'

/**
 * 粒子（SoA 模拟）：Emitter 组件 + 每个发射器一个 ParticleSim；随机走 world.rng.stream('particles')（隔离流）。
 * 粒子不进哈希（纯表现态），但 rng 流在哈希里 → 回放时发射一致。
 */

export interface ParticleConfig {
  /** 每秒发射数 */
  rate: number
  /** 寿命区间（秒） */
  life: [number, number]
  /** 初速区间（px/s） */
  speed: [number, number]
  /** 发射角度区间（度） */
  angle: [number, number]
  gravity: { x: number; y: number }
  /** 起始 / 结束尺寸 */
  size: [number, number]
  /** 起始 / 结束颜色（0xRRGGBB） */
  color: [number, number]
  additive: boolean
  max: number
}

export const PRESETS: Record<'fire' | 'fountain' | 'burst', ParticleConfig> = {
  fire: { rate: 120, life: [0.4, 0.9], speed: [20, 60], angle: [-100, -80], gravity: { x: 0, y: -40 }, size: [8, 2], color: [0xfbbf24, 0xef4444], additive: true, max: 256 },
  fountain: { rate: 80, life: [0.8, 1.4], speed: [120, 180], angle: [-110, -70], gravity: { x: 0, y: 420 }, size: [5, 2], color: [0x60a5fa, 0x93c5fd], additive: false, max: 256 },
  burst: { rate: 0, life: [0.5, 0.8], speed: [80, 160], angle: [0, 360], gravity: { x: 0, y: 60 }, size: [7, 1], color: [0xf472b6, 0xa78bfa], additive: true, max: 128 },
}

export interface EmitterData {
  preset: string
  /** 覆盖 rate（<0 = 用预设） */
  rate: number
  active: boolean
  /** 逐字段覆盖预设（颜色 / 重力 / 角度 / 寿命…）。可选键：不写不进哈希。要复用同一个对象（configOf 按对象身份记忆化） */
  config?: Partial<ParticleConfig>
}

export const Emitter = defineComponent<EmitterData>('Emitter', (i) => ({ preset: 'fire', rate: -1, active: true, ...i }))

export class ParticleSim {
  readonly x: Float32Array
  readonly y: Float32Array
  readonly vx: Float32Array
  readonly vy: Float32Array
  readonly life: Float32Array
  readonly maxLife: Float32Array
  readonly size0: Float32Array
  count = 0
  private cursor = 0

  constructor(readonly cfg: ParticleConfig, readonly maxParticles = cfg.max) {
    this.x = new Float32Array(maxParticles)
    this.y = new Float32Array(maxParticles)
    this.vx = new Float32Array(maxParticles)
    this.vy = new Float32Array(maxParticles)
    this.life = new Float32Array(maxParticles)
    this.maxLife = new Float32Array(maxParticles)
    this.size0 = new Float32Array(maxParticles)
  }

  /**
   * 发射 n 个。未满：追加到 [count]；满了：按环形游标覆盖最老的（count 不变）。
   * 曾用自由游标写入 + 死亡时 swap 压紧 → 游标扫过存活区时把活粒子当"空位"覆盖而 count 不加，
   * 稳态粒子数一路下滑 / 来回震荡（浏览器里火焰和喷泉一会儿满一会儿空）。
   */
  emit(px: number, py: number, n: number, rng: Rng): void {
    const c = this.cfg
    for (let i = 0; i < n; i++) {
      let idx: number
      if (this.count < this.maxParticles) idx = this.count++
      else {
        idx = this.cursor
        this.cursor = (this.cursor + 1) % this.maxParticles
      }
      const a = (rng.range(c.angle[0], c.angle[1]) * Math.PI) / 180
      const sp = rng.range(c.speed[0], c.speed[1])
      this.x[idx] = px
      this.y[idx] = py
      this.vx[idx] = Math.cos(a) * sp
      this.vy[idx] = Math.sin(a) * sp
      const life = rng.range(c.life[0], c.life[1])
      this.life[idx] = life
      this.maxLife[idx] = life
      this.size0[idx] = c.size[0]
    }
  }

  /** 半隐式欧拉；寿命耗尽 → 用最后一个粒子覆盖（不保序，但确定性） */
  update(dt: number): void {
    const g = this.cfg.gravity
    let i = 0
    while (i < this.count) {
      this.life[i] = (this.life[i] as number) - dt
      if ((this.life[i] as number) <= 0) {
        const last = this.count - 1
        if (i !== last) {
          this.x[i] = this.x[last]!
          this.y[i] = this.y[last]!
          this.vx[i] = this.vx[last]!
          this.vy[i] = this.vy[last]!
          this.life[i] = this.life[last]!
          this.maxLife[i] = this.maxLife[last]!
          this.size0[i] = this.size0[last]!
        }
        this.count--
        continue
      }
      this.vx[i] = (this.vx[i] as number) + g.x * dt
      this.vy[i] = (this.vy[i] as number) + g.y * dt
      this.x[i] = (this.x[i] as number) + (this.vx[i] as number) * dt
      this.y[i] = (this.y[i] as number) + (this.vy[i] as number) * dt
      i++
    }
  }

  /** 归一化寿命（0 = 刚出生，1 = 即将消失）；越界 / 无寿命 → 1，并钳位到 [0,1] */
  ageOf(i: number): number {
    if (i >= this.count) return 1
    const ml = this.maxLife[i] as number
    if (ml <= 0) return 1
    return Math.min(1, Math.max(0, 1 - (this.life[i] as number) / ml))
  }
}

const SIMS = '_particles'
/** 发射累计器：公开键（进哈希 / 快照）—— 否则 restore 后发射相位漂移，'particles' 随机流会分叉 */
const ACC = 'particleAcc'
/** 当前粒子总数（私有：表现层 / HUD 读） */
const COUNT = '_particlesCount'

/** 当前粒子总数（HUD / 测试读取） */
export function particleCount(world: World): number {
  return Number(world.blackboard.get(COUNT) ?? 0)
}

function sims(world: World): Map<EntityId, ParticleSim> {
  let m = world.blackboard.get(SIMS) as Map<EntityId, ParticleSim> | undefined
  if (!m) world.blackboard.set(SIMS, (m = new Map()))
  return m
}

/** 当前世界的全部粒子模拟（表现层读取） */
export function particlesOf(world: World): Array<{ id: EntityId; sim: ParticleSim; cfg: ParticleConfig }> {
  const out: Array<{ id: EntityId; sim: ParticleSim; cfg: ParticleConfig }> = []
  for (const [id, sim] of sims(world)) out.push({ id, sim, cfg: sim.cfg })
  return out
}

const CFG_CACHE = new Map<string, ParticleConfig>()
/** 带自定义 config 的配置：按 (config 对象身份, preset, rate) 记忆化 —— 同一个对象每次返回同一个结果，系统才判断得出"配置没变" */
const CFG_CACHE_OBJ = new WeakMap<object, Map<string, ParticleConfig>>()

/**
 * 预设 + 逐字段覆盖 + rate → 配置。记忆化：同参数返回同一对象，系统据此判断"配置变了要重建 sim"。
 * `e.config`（Partial<ParticleConfig>）让"绿色爆炸 / 向下火花"不必再自己 new ParticleSim 塞进私有键（T3 swarm-arena）。
 */
export function configOf(e: EmitterData): ParticleConfig {
  const base = PRESETS[e.preset as keyof typeof PRESETS] ?? PRESETS.fire
  const rate = e.rate >= 0 ? e.rate : base.rate
  if (e.config) {
    const key = `${e.preset}|${e.rate}`
    let byKey = CFG_CACHE_OBJ.get(e.config)
    if (!byKey) CFG_CACHE_OBJ.set(e.config, (byKey = new Map()))
    let custom = byKey.get(key)
    if (!custom) {
      custom = { ...base, ...e.config, rate }
      byKey.set(key, custom)
    }
    return custom
  }
  const key = `${e.preset}|${e.rate}`
  let cfg = CFG_CACHE.get(key)
  if (!cfg) {
    cfg = e.rate >= 0 ? { ...base, rate: e.rate } : base
    CFG_CACHE.set(key, cfg)
  }
  return cfg
}

/** 粒子系统（sim）：按 rate 发射、推进；发射点 = 发射器 Position */
export function particleSystem(): System {
  return defineSystem('sim', 'particles', (world, dt) => {
    const m = sims(world)
    const acc: Record<string, number> = { ...((world.blackboard.get(ACC) as Record<string, number> | undefined) ?? {}) }
    const rng = world.rng.stream('particles')
    world.query(Position, Emitter, (id, p, e) => {
      let sim = m.get(id)
      const cfg = configOf(e)
      if (!sim || sim.cfg !== cfg) {
        sim = new ParticleSim(cfg)
        m.set(id, sim)
      }
      if (e.active && cfg.rate > 0) {
        const a = (acc[id] ?? 0) + cfg.rate * dt
        const n = Math.floor(a)
        acc[id] = a - n
        if (n > 0) sim.emit(p.x, p.y, n, rng)
      }
      sim.update(dt)
    })
    for (const id of [...m.keys()]) if (!world.alive(id)) {
      m.delete(id)
      delete acc[id]
    }
    world.blackboard.set(ACC, acc)
    // 总数是表现态（sim 不进快照）：放私有键，否则 restore 后它与首次运行的哈希不一致
    let total = 0
    for (const sim of m.values()) total += sim.count
    world.blackboard.set(COUNT, total)
  })
}
