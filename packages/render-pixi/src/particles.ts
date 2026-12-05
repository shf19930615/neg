import { BLEND_MODES, Container, Graphics } from 'pixi.js'
import { particlesOf, type EntityId, type World } from '@neg/engine'

/**
 * 粒子视图：读 L0 的 ParticleSim（SoA），每帧重画一个小 Graphics / 发射器（圆点，颜色 / 尺寸按寿命插值）。
 * additive 用 BLEND_MODES.ADD。不持有任何状态。
 */

export class ParticleViews {
  private readonly views = new Map<EntityId, Graphics>()

  constructor(private readonly parent: Container) {}

  /** 发射器视图数 */
  get size(): number {
    return this.views.size
  }

  sync(world: World): number {
    const seen = new Set<EntityId>()
    let drawn = 0
    for (const { id, sim } of particlesOf(world)) {
      seen.add(id)
      let g = this.views.get(id)
      if (!g) {
        g = new Graphics()
        // 注意：Pixi v7 的 BLEND_MODES.ADD = 1、MULTIPLY = 2 —— 曾写成魔法数 2 导致"加色"粒子在深色底上几乎不可见
        g.blendMode = sim.cfg.additive ? BLEND_MODES.ADD : BLEND_MODES.NORMAL
        this.parent.addChild(g)
        // 必须登记：曾漏掉这一行 → 每帧都新建一个 Graphics、旧的永远留在场景里，粒子越叠越多永不消失
        this.views.set(id, g)
      }
      g.clear()
      g.zIndex = 50
      for (let i = 0; i < sim.count; i++) {
        const age = sim.ageOf(i)
        const size = sim.cfg.size[0] + (sim.cfg.size[1] - sim.cfg.size[0]) * age
        const c0 = sim.cfg.color[0]
        const c1 = sim.cfg.color[1]
        const r = Math.round(((c0 >> 16) & 0xff) * (1 - age) + ((c1 >> 16) & 0xff) * age)
        const gg = Math.round(((c0 >> 8) & 0xff) * (1 - age) + ((c1 >> 8) & 0xff) * age)
        const b = Math.round((c0 & 0xff) * (1 - age) + (c1 & 0xff) * age)
        g.beginFill((r << 16) | (gg << 8) | b, 1 - age * 0.5)
        g.drawCircle(sim.x[i]!, sim.y[i]!, Math.max(1.5, size / 2))
        g.endFill()
        drawn++
      }
    }
    for (const [id, g] of this.views) {
      if (!seen.has(id)) {
        g.destroy()
        this.views.delete(id)
      }
    }
    return drawn
  }

  destroy(): void {
    for (const g of this.views.values()) g.destroy()
    this.views.clear()
  }
}
