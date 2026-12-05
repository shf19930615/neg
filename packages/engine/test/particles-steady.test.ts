import { describe, expect, it } from 'vitest'
import { Rng } from '../src/core/rng'
import { ParticleSim, type ParticleConfig } from '../src/particles/particles'

/**
 * 粒子稳态（用户反馈 2026-12-05：浏览器里火焰 / 喷泉一会儿满一会儿空）。
 * 根因：emit 用自由游标写入、死亡时 swap 压紧 —— 游标扫过存活区会覆盖活粒子而 count 不加，稳态计数一路下滑再回涨。
 */
describe('ParticleSim 稳态', () => {
  const cfg: ParticleConfig = { rate: 60, life: [1, 1], speed: [0, 0], angle: [0, 0], gravity: { x: 0, y: 0 }, size: [1, 1], color: [0, 0], additive: false, max: 256 }

  it('固定寿命 1 s + 每 tick 1 粒：第 60 tick 起恰好 60 粒，之后一直 60', () => {
    const sim = new ParticleSim(cfg)
    const rng = new Rng(1)
    for (let tick = 0; tick < 300; tick++) {
      sim.emit(0, 0, 1, rng)
      sim.update(1 / 60)
      if (tick >= 59 && tick < 299) expect(sim.count, `tick ${tick}`).toBe(60)
    }
    expect(sim.count).toBe(60)
  })

  it('随机寿命：稳态计数 ≈ rate × 平均寿命（±15%），不随时间下滑', () => {
    // 每个 emit 只加 1 粒：发射 10 粒 → count 10（曾因 count 自增两次产生一半寿命为 0 的空槽）
    const sim = new ParticleSim({ ...cfg, rate: 120, life: [0.4, 0.9] })
    const rng = new Rng(3)
    const samples: number[] = []
    for (let tick = 0; tick < 1800; tick++) {
      sim.emit(0, 0, 2, rng)
      sim.update(1 / 60)
      if (tick % 300 === 299) samples.push(sim.count)
    }
    for (const [i, n] of samples.entries()) {
      expect(Math.abs(n - 78) / 78, `t=${(i + 1) * 5}s count ${n}`).toBeLessThan(0.15)
    }
    expect(samples[0]!).toBeGreaterThan(samples[3]! * 0.85) // 5 s 与 20 s 的计数相差不到 15%
  })

  it('满了才走环形：max 8 发 20 粒 → count 8，覆盖最老的', () => {
    const sim = new ParticleSim({ ...cfg, max: 8 })
    sim.emit(0, 0, 20, new Rng(1))
    expect(sim.count).toBe(8)
  })
})
