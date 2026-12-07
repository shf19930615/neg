import { existsSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { gate } from './_gates'
import { findChromiumExecutable, firstScreenSizes, runShip } from '../src'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const ROOT = resolve(HERE, '..', '..', '..')
const hasDeps = existsSync(join(ROOT, 'packages', 'core-api', 'dist', 'index.js')) && !!findChromiumExecutable()

describe.skipIf(gate(hasDeps, 'core-api dist 与 Playwright Chromium'))('neg ship（T5）', () => {
  it('生产构建：入口都在产物里；首屏字节含共享 chunk（Pixi）；构建产物在 Chromium 里能跑且与无头哈希一致；预算可收紧', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'neg-ship-'))
    const r = await runShip({ root: ROOT, only: ['00-smoke', '99-showcase'], outDir })
    expect(r.problems).toEqual([])
    expect(r.ok).toBe(true)
    expect(r.entries.map((e) => e.id)).toEqual(['00-smoke', '99-showcase'])
    // 17 个 demo 页 + hub 都进了产物（曾漏掉 rollupOptions.input：vite build 只打出 hub）
    expect(readdirSync(outDir).filter((d) => existsSync(join(outDir, d, 'index.html'))).length).toBe(17)
    expect(r.totalMb).toBeLessThan(5)
    const smoke = r.entries[0]!
    expect(smoke.firstScreenKb).toBeGreaterThan(300) // Pixi 在共享 chunk 里（modulepreload）：曾漏算成 12 KB
    expect(smoke.firstScreenKb).toBeLessThan(1500)
    expect(smoke.files).toBeGreaterThanOrEqual(5)
    expect(r.smoke.every((s) => s.ok && s.hash.length === 16)).toBe(true)
    expect(r.smoke.map((s) => s.matchesHeadless)).toEqual([true, true]) // 同一台机器：构建产物 = 无头
    expect(r.checklist.length).toBeGreaterThanOrEqual(6)
    // 预算收紧 → 问题；复用产物不重构建
    const tight = await runShip({ root: ROOT, only: ['00-smoke'], outDir, maxKb: 100, skipBuild: true, skipSmoke: true })
    expect([tight.ok, tight.problems[0]]).toEqual([false, expect.stringContaining('00-smoke: 首屏')])
    expect(tight.smoke).toEqual([])
    // 没有的入口
    expect((await runShip({ root: ROOT, only: ['nope'], outDir, skipBuild: true, skipSmoke: true })).problems).toEqual(['nope: 构建产物里没有这个入口'])
    // 直接算首屏：modulepreload + 压缩 import 都算进去
    const fs = firstScreenSizes(join(outDir, '00-smoke', 'index.html'))
    expect(fs.jsKb).toBeGreaterThan(300)
  }, 240_000)
})
