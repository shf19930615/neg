import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { checkValidationGate, listDemos, loadProject, simulate, validateConstraints, type ValidationGate } from '@neg/core-api'

/**
 * 平衡闭环闸门。两层：
 * 1. 可证伪：每个有 bots 的 demo 都有 design/constraints.ts，阈值不超出 maxTicks，每条规则至少在一个 bot 序列里找到指标；
 * 2. 对账（以前缺的那一层 —— 通过 / 失败只写进被 gitignore 的 reports/，测试从不看）：提交的裁决 design/validate.json
 *    必须是 pass，且它的约束指纹 / 数值指纹 / 每个 bot 前 2 局的终局哈希与"现在"一致。
 *    改区间、改 note、改 yaml、改逻辑或 bot 的行为 —— 任何一处都会让这里红，必须重跑 neg simulate + neg validate --write-gate；
 *    区间的改动连同当时的实际值一起进 git 历史（可审计）。这层用例按标准参数现场跑 2 局，与裁决里记的前 2 局对账。
 */
const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..')
const readGate = (dir: string): ValidationGate | null => {
  const file = join(dir, 'design', 'validate.json')
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as ValidationGate) : null
}

describe('design constraints', () => {
  const demos = listDemos(ROOT).filter((d) => d.hasBots)

  it('每个有 bots 的 demo 都有 design/constraints.ts', () => {
    expect(demos.length).toBeGreaterThan(10)
    for (const d of demos) expect(d.hasConstraints, `${d.id} 有 bots 但没有 design/constraints.ts`).toBe(true)
  })

  for (const d of demos) {
    it(`${d.id}: 约束可证伪 + 对着提交的裁决对账（pass / 约束指纹 / 数值指纹 / 前 2 局哈希）`, async () => {
      const p = await loadProject(d.dir)
      const sim = p.demo!.simulate ?? { ticks: 600, runs: 2 }
      const result = simulate({ scene: p.demo!.scene, sceneKey: p.demo!.id, projectName: p.name, bots: p.bots!, botNames: sim.bots ?? Object.keys(p.bots!), runs: 2, ticks: sim.ticks ?? 600, data: p.content, components: p.components })
      const v = validateConstraints(p.constraints!, result)
      expect(v.unfalsifiable, `${d.id} 有不可证伪的阈值`).toEqual([])
      expect(v.results.length).toBeGreaterThan(0)
      for (const r of v.results) expect(r.actual, `${d.id}: ${r.metric}[${r.bot ?? '*'}] 在报告里不存在（指标名写错或 demo 没有镜像它）`).not.toBeNull()
      const problems = checkValidationGate(readGate(p.dir), { constraints: p.constraints!, content: p.content, result, standard: { ticks: sim.ticks ?? 18_000, runs: sim.runs ?? 20 } })
      expect(problems, `${d.id} 的平衡闸门：\n  ${problems.join('\n  ')}`).toEqual([])
    })
  }
})
