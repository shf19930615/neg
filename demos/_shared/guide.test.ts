import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { listDemos, loadProject } from '@neg/core-api'

/**
 * 页面验收指南闸门：每个 demo 都要告诉看页面的人"应看到什么、怎么试"（demo.guide），
 * 功能验收由壳在页面里一键跑 demo.probes（与 neg probe 同一份代码）。
 */
const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..')

describe('demo guide（页面验收指南）', () => {
  const demos = listDemos(ROOT)

  it('每个 demo 都有 guide：≥ 2 条「应看到」、≥ 1 步「试一试」，且文字不是占位', () => {
    expect(demos.length).toBeGreaterThan(10)
    for (const d of demos) {
      const text = readGuide(d.dir)
      expect(text, `${d.id} 没有 demo.guide`).not.toBeNull()
      expect(text!.shouldSee.length, `${d.id}.guide.shouldSee`).toBeGreaterThanOrEqual(2)
      expect(text!.try.length, `${d.id}.guide.try`).toBeGreaterThanOrEqual(1)
      for (const s of [...text!.shouldSee, ...text!.try.map((t) => `${t.do} ${t.expect}`)]) {
        expect(s.trim().length, `${d.id}: 空的指南条目`).toBeGreaterThan(4)
        expect(/TODO|待补|占位[:：]/.test(s), `${d.id}: 指南还是占位：${s}`).toBe(false)
      }
    }
  })

  it('每个 demo 都有可在页面里一键跑的 probes', async () => {
    for (const d of demos) {
      const p = await loadProject(d.dir)
      expect((p.demo?.probes ?? []).length, `${d.id} 没有 probes`).toBeGreaterThan(0)
    }
  })
})

/** 静态读 demo.ts 里的 guide 字面量（eval 一个只含数据的对象字面量） */
function readGuide(dir: string): { shouldSee: string[]; try: Array<{ do: string; expect: string }> } | null {
  const text = readFileSync(join(dir, 'demo.ts'), 'utf8')
  const m = /\n {2}guide: (\{[\s\S]*?\n {2}\}),\n/.exec(text)
  if (!m) return null
  return new Function('return ' + m[1])() as { shouldSee: string[]; try: Array<{ do: string; expect: string }> }
}
