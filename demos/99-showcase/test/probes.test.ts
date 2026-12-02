import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadProject, runDemoProbes, simulate, validateConstraints } from '@neg/core-api'

const DIR = fileURLToPath(new URL('..', import.meta.url))

describe('99-showcase probes', () => {
  it('全部 probe 通过且两次哈希一致（含 snapshot → 600 → restore → 600 哈希相同）', async () => {
    const p = await loadProject(DIR)
    const report = runDemoProbes(p.demo!, { data: p.content, components: p.components })
    expect(report.ok, JSON.stringify(report.probes.map((r) => ({ id: r.a.id, assertions: r.a.assertions, errors: r.a.errors })))).toBe(true)
    expect(report.probes.every((r) => r.deterministic)).toBe(true)
  })

  it('设计约束：区间可证伪且与一份小规模 simulate 一致（完整 20 局见 reports/）', async () => {
    const p = await loadProject(DIR)
    const result = simulate({ scene: p.demo!.scene, sceneKey: p.demo!.id, projectName: p.name, bots: p.bots!, botNames: ['random', 'dodge', 'camper'], runs: 2, ticks: 18000, data: p.content, components: p.components })
    const v = validateConstraints(p.constraints!, result)
    expect(v.unfalsifiable, '不可证伪的约束（阈值 ≥ maxTicks）').toEqual([])
    // 2 局 × 18000 tick 的小样本：只检查结构性指标，不检查 p50（样本太小；完整 20 局的 validate 见 README）
    const structural = v.results.filter((r) => r.metric === 'ticks_stopped_rate' || r.metric === 'gameOver_rate')
    expect(structural.length).toBeGreaterThan(0)
    for (const r of structural) expect(r.ok, `${r.metric}[${r.bot}] ${r.expected} 实际 ${r.actual}`).toBe(true)
  })
})
