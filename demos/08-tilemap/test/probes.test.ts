import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadProject, runDemoProbes } from '@neg/core-api'
import { loadDataDir, loadDataFile } from '@neg/content'

const DIR = fileURLToPath(new URL('..', import.meta.url))

describe('08-tilemap data', () => {
  it('loadDataDir 读到 json 地图；loadDataFile 单文件', () => {
    const all = loadDataDir(`${DIR}data`)
    expect(Object.keys(all).sort()).toEqual(['entities', 'levels/level01', 'tuning'])
    const level = loadDataFile(`${DIR}data/levels/level01.json`, `${DIR}data`) as { width: number }
    expect(level.width).toBe(25)
  })
})

describe('08-tilemap probes', () => {
  it('全部 probe 通过且两次哈希一致', async () => {
    const p = await loadProject(DIR)
    const report = runDemoProbes(p.demo!, { data: p.content, components: p.components })
    expect(report.ok, JSON.stringify(report.probes.map((r) => ({ id: r.a.id, assertions: r.a.assertions, errors: r.a.errors })))).toBe(true)
  })
})
