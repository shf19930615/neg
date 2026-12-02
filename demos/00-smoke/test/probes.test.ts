import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadProject, runDemoProbes, runHeadless, defaultSceneKey, getScene } from '@neg/core-api'

const DIR = fileURLToPath(new URL('..', import.meta.url))

describe('00-smoke probes', () => {
  it('全部 probe 通过且两次哈希一致', async () => {
    const p = await loadProject(DIR)
    expect(p.kind).toBe('demo')
    expect(p.demo?.id).toBe('00-smoke')
    const report = runDemoProbes(p.demo!, { data: p.content, components: p.components })
    expect(report.ok).toBe(true)
    expect(report.probes.length).toBeGreaterThanOrEqual(2)
    for (const r of report.probes) expect(r.deterministic).toBe(true)
  })

  it('无头运行与 bot：120 tick 哈希稳定；screenshot 默认参数可用', async () => {
    const p = await loadProject(DIR)
    const key = defaultSceneKey(p)
    const run = runHeadless({ scene: getScene(p, key), data: p.content, seed: 1, ticks: 120, bot: p.bots['spinner']! })
    expect(run.ticks).toBe(120)
    expect(run.blackboard.rectX).toBe(80) // 两倍速 240/s × 2s = 480 → wrap(400) = 80
    const again = runHeadless({ scene: getScene(p, key), data: p.content, seed: 1, ticks: 120, bot: p.bots['spinner']! })
    expect(again.hash).toBe(run.hash)
    expect(p.demo?.screenshot).toEqual({ tick: 120, seed: 1, bot: 'spinner' })
  })
})
