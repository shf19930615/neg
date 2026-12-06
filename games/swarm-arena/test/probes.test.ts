import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadProject, runDemoProbes, simulate, validateConstraints } from '@neg/core-api'

const DIR = fileURLToPath(new URL('..', import.meta.url))

describe('swarm-arena probes', () => {
  it('全部 probe 通过且两次哈希一致', async () => {
    const p = await loadProject(DIR)
    const report = runDemoProbes(p.demo!, { data: p.content, components: p.components })
    expect(report.ok, JSON.stringify(report.probes.map((r) => ({ id: r.a.id, assertions: r.a.assertions, errors: r.a.errors })))).toBe(true)
    for (const r of report.probes) expect(r.deterministic, `${r.a.id} 两次哈希不一致`).toBe(true)
  })

  it('设计约束在 2 局样本（games 闸门的参数：seed 1、2）上也成立，且无不可证伪阈值', async () => {
    // games/_shared/games.test.ts 用 runs: 2 验证同一份 constraints；p50 类指标在小样本上方差很大 → 这里先把它钉住
    const p = await loadProject(DIR)
    const sim = p.demo!.simulate!
    const result = simulate({ scene: p.demo!.scene, sceneKey: p.demo!.id, projectName: p.name, bots: p.bots!, botNames: sim.bots ?? Object.keys(p.bots!), runs: 2, ticks: sim.ticks ?? 600, data: p.content, components: p.components })
    const v = validateConstraints(p.constraints!, result)
    expect(v.unfalsifiable).toEqual([])
    expect(v.pass, JSON.stringify(v.results.filter((r) => !r.ok).map((r) => `${r.metric}[${r.bot}] ${r.expected} actual ${r.actual}`))).toBe(true)
  }, 120_000)
})
