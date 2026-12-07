import { BLEND_MODES, Container, Sprite, type Texture } from 'pixi.js'
import { particlesOf, type EntityId, type World } from '@neg/engine'

/**
 * 粒子视图：读 L0 的 ParticleSim（SoA），每个发射器一个 Container，粒子是共享圆形纹理的 Sprite 池
 * （位置 / 尺寸 / 颜色 / alpha 按寿命插值；additive 用 BLEND_MODES.ADD）。
 * 曾用每帧 clear + drawCircle 重画 Graphics：几何体重建是 CPU 工作（与 GPU 无关），30 个发射器 × 几千粒子 → 每帧 30 ms
 * （neg stress ×10 的测量）；Sprite 池只改 transform / tint，进同一个批次。不持有任何逻辑状态。
 */

export class ParticleViews {
  /** 每个发射器：容器 + Sprite 池（按粒子下标复用） */
  private readonly emitters = new Map<EntityId, { container: Container; pool: Sprite[] }>()
  /** 本帧绘制的粒子数（HUD / 测试） */
  drawn = 0

  constructor(
    private readonly parent: Container,
    private readonly texture: Texture,
  ) {}

  /** 发射器视图数 */
  get size(): number {
    return this.emitters.size
  }

  /** 池里已有的 Sprite 总数（有界：不随帧数增长） */
  get pooled(): number {
    let n = 0
    for (const e of this.emitters.values()) n += e.pool.length
    return n
  }

  /** 发射器容器里的显示对象总数（容器 + 活着的精灵）：活的粒子数本来就随发射 / 死亡波动，neg stress 的 soak 不把它算进"场景树增长" */
  get nodeCount(): number {
    let n = 0
    for (const e of this.emitters.values()) n += 1 + e.container.children.length
    return n
  }

  sync(world: World): number {
    const seen = new Set<EntityId>()
    let drawn = 0
    for (const { id, sim } of particlesOf(world)) {
      seen.add(id)
      let e = this.emitters.get(id)
      if (!e) {
        // 注意：Pixi v7 的 BLEND_MODES.ADD = 1、MULTIPLY = 2 —— 曾写成魔法数 2 导致"加色"粒子在深色底上几乎不可见
        const container = new Container()
        container.zIndex = 50
        this.parent.addChild(container)
        // 必须登记：曾漏掉这一行 → 每帧都新建、旧的永远留在场景里，粒子越叠越多永不消失
        e = { container, pool: [] }
        this.emitters.set(id, e)
      }
      const blend = sim.cfg.additive ? BLEND_MODES.ADD : BLEND_MODES.NORMAL
      const c0 = sim.cfg.color[0]
      const c1 = sim.cfg.color[1]
      const pool = e.pool
      for (let i = 0; i < sim.count; i++) {
        let s = pool[i]
        if (!s) {
          s = new Sprite(this.texture)
          s.anchor.set(0.5)
          pool[i] = s
          e.container.addChild(s)
        }
        const age = sim.ageOf(i)
        const size = sim.cfg.size[0] + (sim.cfg.size[1] - sim.cfg.size[0]) * age
        const r = Math.round(((c0 >> 16) & 0xff) * (1 - age) + ((c1 >> 16) & 0xff) * age)
        const g = Math.round(((c0 >> 8) & 0xff) * (1 - age) + ((c1 >> 8) & 0xff) * age)
        const b = Math.round((c0 & 0xff) * (1 - age) + (c1 & 0xff) * age)
        s.visible = true
        s.position.set(sim.x[i]!, sim.y[i]!)
        const d = Math.max(3, size) // 直径 = size（最小半径 1.5，与曾用的 drawCircle 半径一致）
        s.width = d
        s.height = d
        s.alpha = 1 - age * 0.5
        s.tint = (r << 16) | (g << 8) | b
        if (s.blendMode !== blend) s.blendMode = blend
        drawn++
      }
      // 多出来的池成员隐藏（池不缩小：稳态下按最大粒子数复用）
      for (let i = sim.count; i < pool.length; i++) pool[i]!.visible = false
    }
    for (const [id, e] of this.emitters) {
      if (!seen.has(id)) {
        e.container.destroy({ children: true })
        this.emitters.delete(id)
      }
    }
    this.drawn = drawn
    return drawn
  }

  destroy(): void {
    for (const e of this.emitters.values()) e.container.destroy({ children: true })
    this.emitters.clear()
  }
}
