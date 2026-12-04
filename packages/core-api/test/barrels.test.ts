import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { computeCoverage } from '../src'

/**
 * 运行时 barrel 校验（计划 §4）：静态枚举（TS 编译器 API）说"导出了"，运行时就必须真的有 ——
 * 抓"导出但未定义"（循环导入拿到 undefined、重导出链断掉、tsup 入口漏掉）。
 * 对每个模块：import 该包的子路径 → Object.keys 必须等于静态枚举的 value 集合。
 */
const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..')

function importPath(module: string): string {
  if (module.startsWith('@neg/')) return module
  return `@neg/engine/${module}`
}

describe('barrels：运行时导出 = 静态导出', () => {
  const result = computeCoverage(ROOT)

  it('发现的模块与包', () => {
    expect(result.modules.length).toBeGreaterThan(15)
  })

  for (const m of result.modules) {
    it(`${m.module}`, async () => {
      const mod = (await import(importPath(m.module))) as Record<string, unknown>
      const runtime = Object.keys(mod).filter((k) => k !== 'default').sort()
      const expected = m.exports.filter((e) => e.kind === 'value').map((e) => e.name).sort()
      expect(runtime, `${m.module}：运行时 keys ≠ 静态 value 导出`).toEqual(expected)
      for (const name of expected) expect(mod[name], `${m.module}.${name} 运行时为 undefined`).not.toBeUndefined()
    })
  }
})
