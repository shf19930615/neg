import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { checkValidationGate, listGames, loadProject, runDemoProbes, simulate, validateConstraints, type ValidationGate } from '@neg/core-api'

/**
 * 游戏的闸门（比 demo 轻：不要求 API 覆盖率，但要求）：
 * - 验收指南：应看到什么 / 怎么试（看页面的人据此判断显示与功能是否正常）
 * - probes 在页面里一键可跑（无头两次哈希一致）
 * - 有 bots 就有 design/constraints.ts，且约束可证伪（指标真实存在、阈值不超出 maxTicks）
 * 加游戏不需要改本文件：按 games/<name>/demo.ts 自动发现。
 * guide 读的是 loadProject 的结果（曾用正则从源码里抠字面量：换缩进 / 用辅助函数拼就"没有 guide"——T3 swarm-arena）。
 */
const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..')

describe('games（用引擎做的游戏）', () => {
  const games = listGames(ROOT)
  // 每个游戏一条用例、各自 180 s：四个游戏的 probes 合在一条里跑要 50 s+，机器被占用时撞 60 s 默认超时（用例其实全绿）
  const GATE_TIMEOUT = 180_000

  for (const g of games) {
    it(`${g.id}: 有 guide（≥ 2 应看到 / ≥ 1 试一试，不是占位）与 probes（两次哈希一致）`, async () => {
      const p = await loadProject(g.dir)
      const guide = p.demo?.guide ?? null
      expect(guide, `${g.id} 没有 demo.guide`).not.toBeNull()
      expect(guide!.shouldSee.length, `${g.id}.guide.shouldSee`).toBeGreaterThanOrEqual(2)
      expect(guide!.try.length, `${g.id}.guide.try`).toBeGreaterThanOrEqual(1)
      for (const s of [...guide!.shouldSee, ...guide!.try.map((t) => `${t.do} ${t.expect}`)]) {
        expect(/TODO|待补|占位[:：]/.test(s), `${g.id}: 指南还是占位：${s}`).toBe(false)
      }
      expect((p.demo?.probes ?? []).length, `${g.id} 没有 probes`).toBeGreaterThan(0)
      const report = runDemoProbes(p.demo!, { data: p.content, components: p.components })
      expect(report.ok, JSON.stringify(report.probes.map((r) => ({ id: r.a.id, errors: r.a.errors, failed: r.a.assertions.filter((x) => !x.ok) })))).toBe(true)
    }, GATE_TIMEOUT)
  }

  for (const g of games.filter((x) => x.hasBots)) {
    it(`${g.id}: 有 bots → design/constraints.ts 存在且约束可证伪`, async () => {
      expect(g.hasConstraints, `${g.id} 有 bots 但没有 design/constraints.ts`).toBe(true)
      const p = await loadProject(g.dir)
      const sim = p.demo!.simulate ?? { ticks: 600, runs: 2 }
      const result = simulate({ scene: p.demo!.scene, sceneKey: p.demo!.id, projectName: p.name, bots: p.bots!, botNames: sim.bots ?? Object.keys(p.bots!), runs: 2, ticks: sim.ticks ?? 600, data: p.content, components: p.components })
      const v = validateConstraints(p.constraints!, result)
      expect(v.unfalsifiable, `${g.id} 有不可证伪的阈值`).toEqual([])
      expect(v.results.length).toBeGreaterThan(0)
      for (const r of v.results) expect(r.actual, `${g.id}: ${r.metric}[${r.bot ?? '*'}] 在报告里不存在`).not.toBeNull()
      // 对账（与 demos/_shared/constraints.test.ts 同一层）：提交的裁决必须是 pass，且指纹 / 前 2 局哈希与"现在"一致
      // —— 改区间、改数值、改逻辑都要重跑 neg simulate + neg validate --write-gate（以前只验"指标存在"）
      const gateFile = join(g.dir, 'design', 'validate.json')
      const gate = existsSync(gateFile) ? (JSON.parse(readFileSync(gateFile, 'utf8')) as ValidationGate) : null
      const problems = checkValidationGate(gate, { constraints: p.constraints!, content: p.content, result, standard: { ticks: sim.ticks ?? 18_000, runs: sim.runs ?? 20 } })
      expect(problems, `${g.id} 的平衡闸门：\n  ${problems.join('\n  ')}`).toEqual([])
    }, GATE_TIMEOUT)
  }
})
