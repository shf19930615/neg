import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { listDemos, loadProject, simulate, validateConstraints } from '@neg/core-api'

/**
 * 平衡闭环闸门：每个有 bots 的 demo 都有 design/constraints.ts，且约束对着一份真实 simulate 报告是"可证伪"的
 * （阈值不超出 maxTicks；每条规则至少在一个 bot 序列里找到指标）。区间是否成立由各 demo 的 README / neg validate 负责
 * （99-showcase 的完整 20 局验证在它自己的 test 里）。
 */
const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..')

describe('design constraints', () => {
  const demos = listDemos(ROOT).filter((d) => d.hasBots)

  it('每个有 bots 的 demo 都有 design/constraints.ts', () => {
    expect(demos.length).toBeGreaterThan(10)
    for (const d of demos) expect(d.hasConstraints, `${d.id} 有 bots 但没有 design/constraints.ts`).toBe(true)
  })

  for (const d of demos) {
    it(`${d.id}: 约束可证伪 —— 阈值不超出 maxTicks，指标在报告里真实存在`, async () => {
      const p = await loadProject(d.dir)
      const sim = p.demo!.simulate ?? { ticks: 600, runs: 2 }
      const result = simulate({ scene: p.demo!.scene, sceneKey: p.demo!.id, projectName: p.name, bots: p.bots!, botNames: sim.bots ?? Object.keys(p.bots!), runs: 2, ticks: sim.ticks ?? 600, data: p.content, components: p.components })
      const v = validateConstraints(p.constraints!, result)
      expect(v.unfalsifiable, `${d.id} 有不可证伪的阈值`).toEqual([])
      expect(v.results.length).toBeGreaterThan(0)
      for (const r of v.results) expect(r.actual, `${d.id}: ${r.metric}[${r.bot ?? '*'}] 在报告里不存在（指标名写错或 demo 没有镜像它）`).not.toBeNull()
    })
  }
})
