import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { computeCoverage, formatCoverage, type IgnoreEntry } from '@neg/core-api'

/**
 * API 覆盖率闸门（vitest 形态）：每个引擎模块的每个导出，必须被"认领"它的 demo 触及。
 * 这条规则把 ege 靠人工核对的"API 覆盖"变成了测试。
 */
const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..')

describe('API coverage', () => {
  const result = computeCoverage(ROOT)

  it('每个已认领模块的公开 API 100% 被其 demo 覆盖；没有 demo 的模块必须在豁免清单里（带理由与到期日）', () => {
    expect(result.modules.length, '应至少发现 engine 各模块与各包').toBeGreaterThan(4)
    expect(result.demos.map((d) => d.id)).toContain('00-smoke')
    expect(result.ok, formatCoverage(result)).toBe(true)
  })

  it('demos/<id>/api.json 与当前覆盖率一致（改了 API 或 demo 后运行 `neg coverage --write`）', () => {
    expect(result.demos.length).toBeGreaterThan(0)
    for (const d of result.demos) {
      const file = join(ROOT, d.dir, 'api.json')
      expect(existsSync(file), `${file} 不存在 — 运行 neg coverage --write`).toBe(true)
      const committed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
      const expected = { demo: d.id, modules: d.modules, total: d.total, covered: d.covered, exports: d.exports }
      expect(committed, `${d.id}/api.json 过期`).toEqual(expected)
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
