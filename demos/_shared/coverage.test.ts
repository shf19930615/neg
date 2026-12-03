import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { computeCoverage, formatCoverage, readPlan, type IgnoreEntry } from '@neg/core-api'

/**
 * API 覆盖率闸门（vitest 形态）：每个引擎模块的每个导出，必须被"认领"它的 demo 触及。
 * 这条规则把 ege 靠人工核对的"API 覆盖"变成了测试。
 * 计划符合性：docs/api.plan.json 里承诺的导出必须存在（或声明改名）；有 bots 的 demo 必须有 design/constraints.ts。
 */
const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..')

describe('API coverage', () => {
  const result = computeCoverage(ROOT)

  it('每个已认领模块的公开 API 100% 被其 demo 覆盖；没有 demo 的模块必须在豁免清单里（带理由与到期日）', () => {
    expect(result.modules.length, '应至少发现 engine 各模块与各包').toBeGreaterThan(4)
    expect(result.demos.map((d) => d.id)).toContain('00-smoke')
    expect(result.ok, formatCoverage(result)).toBe(true)
  })

  it('计划符合性：docs/api.plan.json 存在；承诺的导出都已实现或声明改名；改名目标真实存在', () => {
    expect(result.plan, '计划合同 docs/api.plan.json 不存在').toBe('docs/api.plan.json')
    const plan = readPlan(join(ROOT, 'docs', 'api.plan.json'))!
    expect(Object.keys(plan.modules).length).toBeGreaterThan(10)
    for (const m of result.modules) {
      expect(m.missing, `${m.module} 计划缺项`).toEqual([])
      for (const [from, to] of Object.entries(m.renamed)) expect(m.exports.some((e) => e.name === to), `${m.module}: 改名 ${from}→${to} 的目标不存在`).toBe(true)
    }
  })

  it('有 bots 的 demo 必须有 design/constraints.ts（豁免必须写理由，且只针对存在的 demo）', () => {
    const plan = readPlan(join(ROOT, 'docs', 'api.plan.json'))!
    const exempt = plan.demoRules?.constraintsExempt ?? {}
    for (const [id, reason] of Object.entries(exempt)) {
      expect(result.demos.some((d) => d.id === id), `豁免了不存在的 demo ${id}`).toBe(true)
      expect(reason, `${id} 的豁免缺少理由`).toBeTruthy()
    }
    for (const d of result.demos) if (d.hasBots && !(d.id in exempt)) expect(d.hasConstraints, `${d.id} 有 bots 但没有 design/constraints.ts`).toBe(true)
    expect(result.demos.filter((d) => d.ok).length, 'demo 规则全部通过').toBe(result.demos.length)
  })

  it('demos/<id>/api.json 与当前覆盖率一致（改了 API 或 demo 后运行 `neg coverage --write`）', () => {
    expect(result.demos.length).toBeGreaterThan(0)
    for (const d of result.demos) {
      const file = join(ROOT, d.dir, 'api.json')
      expect(existsSync(file), `${file} 不存在 — 运行 neg coverage --write`).toBe(true)
      const committed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
      const planMissing = result.modules.filter((m) => d.modules.includes(m.module)).flatMap((m) => m.missing.map((n) => `${m.module}/${n}`))
      const expected = { demo: d.id, modules: d.modules, total: d.total, covered: d.covered, exports: d.exports, planMissing, constraints: { has: d.hasConstraints, required: d.constraintsRequired } }
      expect(committed, `${d.id}/api.json 过期`).toEqual(expected)
      // README 里的"API 覆盖"表（计划 §5）：有 bots 的 demo 还要提到 constraints
      const readme = readFileSync(join(ROOT, d.dir, 'README.md'), 'utf8')
      expect(readme, `${d.id}/README.md 缺少 API 覆盖表`).toContain('<!-- neg:api:start -->')
    }
  })

  it('豁免清单：每条都有理由与到期日，且未过期（过期 = 该模块必须已被 demo 认领）', () => {
    const file = join(ROOT, 'demos', 'coverage.ignore.json')
    const ignore = (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}) as Record<string, IgnoreEntry>
    const today = new Date().toISOString().slice(0, 10)
    for (const [key, entry] of Object.entries(ignore)) {
      expect(entry.reason, `${key} 缺少理由`).toBeTruthy()
      expect(entry.until, `${key} 缺少到期日`).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(entry.until >= today, `${key} 的豁免已于 ${entry.until} 过期 — 现在必须认领或删除`).toBe(true)
      const mod = key.split('/')[0]!
      expect(result.modules.some((m) => m.module === mod), `豁免了不存在的模块 ${mod}`).toBe(true)
    }
  })
})
