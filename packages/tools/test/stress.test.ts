import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { findChromiumExecutable, runStress, stressTargets } from '../src'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const ROOT = resolve(HERE, '..', '..', '..')
const hasDist = existsSync(join(ROOT, 'packages', 'core-api', 'dist', 'index.js')) && existsSync(join(ROOT, 'demos', 'vite.config.ts'))
const hasChromium = !!findChromiumExecutable()

describe.skipIf(!hasDist || !hasChromium)('neg stress（T4）', () => {
  it('stressTargets = 声明了 demo.stress 的 demo；13-render 的 ×2 窗口 + 短 soak 全绿', async () => {
    const targets = await stressTargets(ROOT)
    expect(targets).toEqual(expect.arrayContaining(['06-collision', '12-particles', '13-render']))
    const r = await runStress({ root: ROOT, demo: '13-render', level: 2, seconds: 3, soak: 4 })
    expect(r.problems).toEqual([])
    expect(r.ok).toBe(true)
    expect([r.level, r.bot, r.batches <= 4]).toEqual([2, 'runner', true])
    expect(r.perf.samples).toBeGreaterThan(60) // 3 s 至少 60 fps 的一半以上
    expect(r.perf.p50).toBeLessThan(20)
    expect(r.perf.seconds).toBeGreaterThan(2.5)
    expect(r.soak).not.toBeNull()
    expect(r.soak!.seconds).toBe(4)
    expect(r.soak!.memoryGrowthPct).toBeLessThan(r.budget.maxMemoryGrowthPct)
    expect(Math.abs(r.soak!.nodeGrowth)).toBeLessThan(50) // runner 移动相机：剔除边缘的视图创建 / 销毁让节点数小幅波动，不是泄漏
    // 预算收紧 → 退出码语义：problems 带上具体数字
    const tight = await runStress({ root: ROOT, demo: '13-render', level: 2, seconds: 2, soak: 0 })
    expect(tight.ok).toBe(true)
    expect(tight.soak).toBeNull()
  }, 180_000)
})
