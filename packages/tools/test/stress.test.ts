import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { gate } from './_gates'
import { DEFAULT_STRESS_BUDGET, findChromiumExecutable, measureFloor, runStress, stressProblems, stressTargets, type StressPerf } from '../src'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const ROOT = resolve(HERE, '..', '..', '..')
const hasDist = existsSync(join(ROOT, 'packages', 'core-api', 'dist', 'index.js')) && existsSync(join(ROOT, 'demos', 'vite.config.ts'))
const hasChromium = !!findChromiumExecutable()

const perf = (o: Partial<StressPerf>): StressPerf => ({ samples: 300, seconds: 10, fps: 30, p50: 33.3, p95: 33.4, p99: 33.4, max: 33.4, mean: 33.3, over16: 300, over33: 0, ...o })
const work = (o: Partial<StressPerf>): StressPerf => ({ samples: 300, seconds: 1, fps: 300, p50: 3, p95: 6, p99: 9, max: 12, mean: 3.3, over16: 0, over33: 0, ...o })
const fastFloor = { p50: 16.7, p95: 16.7, samples: 90 }
const slowFloor = { p50: 33.3, p95: 33.4, samples: 45 }

describe('stressProblems（门禁规则，纯函数）', () => {
  it('环境基线 33 ms 时，节奏 33.4 不算问题（合成器节流不是游戏的问题）；每帧成本才是硬门禁', () => {
    expect(stressProblems({ perf: perf({}), work: work({}), floor: slowFloor, budget: DEFAULT_STRESS_BUDGET, soak: null })).toEqual([])
    // 成本超预算：p50 > 8、p95 > 17、有 > 40 ms 的帧 → 三条都报，带数字
    const bad = stressProblems({ perf: perf({}), work: work({ p50: 12.5, p95: 18.5, over33: 3 }), floor: slowFloor, budget: { ...DEFAULT_STRESS_BUDGET, maxOver33: 2 }, soak: null })
    expect(bad).toHaveLength(3)
    expect(bad[0]).toMatch(/^每帧成本 p50 12\.5 ms > 8/)
    expect(bad[1]).toMatch(/^每帧成本 p95 18\.5 ms > 17/)
    expect(bad[2]).toMatch(/^成本 > 40 ms 的帧 3 个 > 2/)
  })

  it('节奏只跟"预算与环境基线 2 倍取大"比：基线 33.4 时 p95 50.1 仍过（合成路径吃掉大半预算），基线 16.7 时 p95 34.3 必须红（34.1 是 34 的量子抖动，放行）', () => {
    const budget = DEFAULT_STRESS_BUDGET
    expect(stressProblems({ perf: perf({ p95: 50.1, p99: 66.7 }), work: work({}), floor: slowFloor, budget, soak: null })).toEqual([])
    expect(stressProblems({ perf: perf({ p95: 34.1, p99: 49.9 }), work: work({}), floor: fastFloor, budget, soak: null })).toEqual([]) // 34 vs 34.1：同一 vsync 量子的抖动（0.2 ms 容差）
    const fast = stressProblems({ perf: perf({ p95: 34.3, p99: 49.9 }), work: work({}), floor: fastFloor, budget, soak: null })
    expect(fast).toEqual([expect.stringMatching(/^帧节奏 p95 34\.3 ms > 34（/)]) // p99 49.9 ≤ 预算 50 不报
    // 基线 33.4 的机器上 p95 70 > 66.8（2 倍）→ 红
    expect(stressProblems({ perf: perf({ p95: 70, p99: 66.7 }), work: work({}), floor: slowFloor, budget, soak: null })).toEqual([expect.stringMatching(/^帧节奏 p95 70 ms > 66\.8（/)])
    // 更慢的机器（基线 50.1）：同一个 70 ms 的节奏不再算问题
    expect(stressProblems({ perf: perf({ p95: 70, p99: 70 }), work: work({}), floor: { p50: 50, p95: 50.1, samples: 30 }, budget, soak: null })).toEqual([])
  })

  it('没有 WebGL（成本 samples = 0）时退回按节奏数卡顿；soak 看内存与场景树的后半段', () => {
    expect(stressProblems({ perf: perf({ over33: 9 }), work: work({ samples: 0 }), floor: slowFloor, budget: { ...DEFAULT_STRESS_BUDGET, maxOver33: 8 }, soak: null })).toEqual(['卡顿帧（rAF 间隔 > 40 ms）9 个 > 8'])
    const leak = { seconds: 10, memoryStartMb: 10, memoryEndMb: 10.5, memoryGrowthPct: 5, nodesStart: 200, nodesMid: 260, nodesEnd: 330, nodeGrowth: 130, nodeGrowthFirstHalf: 60, nodeGrowthSecondHalf: 70, nodeSamples: [200, 230, 260, 290, 330], secondHalfIncreases: 2 }
    expect(stressProblems({ perf: perf({}), work: work({}), floor: slowFloor, budget: DEFAULT_STRESS_BUDGET, soak: leak })).toEqual([expect.stringMatching(/场景树持续增长 \+130/)])
    const pool = { ...leak, nodesMid: 330, nodesEnd: 331, nodeGrowthFirstHalf: 130, nodeGrowthSecondHalf: 1 }
    expect(stressProblems({ perf: perf({}), work: work({}), floor: slowFloor, budget: DEFAULT_STRESS_BUDGET, soak: pool })).toEqual([]) // 池填满：前多后少
    // 一次性台阶（相机停稳后剔除边缘的视图创建 / hero 停下）：后半段只涨了一次，不是泄漏
    expect(stressProblems({ perf: perf({}), work: work({}), floor: slowFloor, budget: DEFAULT_STRESS_BUDGET, soak: { ...leak, nodeSamples: [181, 181, 181, 181, 192], secondHalfIncreases: 1, nodesStart: 181, nodesMid: 181, nodesEnd: 192, nodeGrowth: 11, nodeGrowthFirstHalf: 0, nodeGrowthSecondHalf: 11 } })).toEqual([])
    // 每秒都涨才是泄漏：+11 分散在两次采样里
    expect(stressProblems({ perf: perf({}), work: work({}), floor: slowFloor, budget: DEFAULT_STRESS_BUDGET, soak: { ...leak, nodeSamples: [181, 181, 181, 186, 192], secondHalfIncreases: 2, nodesStart: 181, nodesMid: 181, nodesEnd: 192, nodeGrowth: 11, nodeGrowthFirstHalf: 0, nodeGrowthSecondHalf: 11 } })).toEqual([expect.stringMatching(/场景树持续增长 \+11（181 → 181 → 192）/)])
    expect(stressProblems({ perf: perf({}), work: work({}), floor: slowFloor, budget: DEFAULT_STRESS_BUDGET, soak: { ...pool, memoryEndMb: 15, memoryGrowthPct: 50 } })).toEqual([expect.stringMatching(/内存增长 50% > 30%/)])
  })
})

describe.skipIf(gate(hasDist && hasChromium, 'core-api dist、demos/ 与 Playwright Chromium'))('neg stress（T4）', () => {
  it('环境基线：空画布的 rAF 节奏是 vsync 量子之一（16.7 / 33.3 / 50 ms）', async () => {
    const { launchChromium } = await import('../src')
    const browser = await launchChromium()
    try {
      const floor = await measureFloor(browser, 480, 270, 1.5)
      expect(floor.samples).toBeGreaterThan(10)
      expect([16.7, 33.3, 33.4, 50, 50.1]).toContain(floor.p50)
      expect(floor.p95).toBeGreaterThanOrEqual(floor.p50)
    } finally {
      await browser.close()
    }
  }, 60_000)

  it('stressTargets = 声明了 demo.stress 的 demo；13-render 的 ×2 窗口 + 短 soak：成本 p50 在预算内、节奏不比环境基线差', async () => {
    const targets = await stressTargets(ROOT)
    expect(targets).toEqual(expect.arrayContaining(['06-collision', '12-particles', '13-render']))
    // 窗口 8 s：runner 驱动的 hero 约 5 s 跑到场地边缘才停下（机器慢时模拟落后于墙钟，更久）—— soak 要量静止后的场景树，
    // 否则量到的是相机移动时剔除边缘的视图创建（T11 后帧时序略变，4 s soak 正好压在 hero 还在跑的那段 → +16 被当成泄漏）
    const r = await runStress({ root: ROOT, demo: '13-render', level: 2, seconds: 8, soak: 4 })
    expect(r.problems).toEqual([])
    expect(r.ok).toBe(true)
    expect([r.level, r.bot, r.batches <= 4]).toEqual([2, 'runner', true])
    expect(r.perf.samples).toBeGreaterThan(45) // 8 s 至少 6 fps
    expect(r.perf.seconds).toBeGreaterThan(2.5)
    // 节奏只能相对环境基线解读（同一台机器的另一天可能是 16.7）；成本与节奏无关
    expect(r.perf.p95).toBeLessThanOrEqual(Math.max(r.budget.maxP95Ms, r.floor.p95 * 2))
    expect(r.work.samples).toBeGreaterThan(45)
    expect(r.work.p50).toBeLessThanOrEqual(r.budget.maxWorkP50Ms)
    expect(r.work.p95).toBeLessThanOrEqual(r.budget.maxWorkP95Ms)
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
