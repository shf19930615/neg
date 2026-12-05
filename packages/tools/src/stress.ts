import { join } from 'node:path'
import type { Browser } from 'playwright'
import { listDemos, listGames, loadProject } from '@neg/core-api'
import { demoUrl, startDevServer, type DevServer } from './dev'
import { launchChromium } from './screenshot'

/**
 * 压力测试（T4）：真实 Chromium（无头 + SwiftShader）里跑 `?stress=L&bot=` 的页面，测渲染帧时间分位数 / 掉帧，
 * 可选 soak（长跑内存 + 场景树规模 → 泄漏）。
 * 诚实边界：SwiftShader 是软件渲染，帧时间是真机的上界 —— 预算抓的是 O(n²) / 失控，不是"60 fps 已证"；
 * 真机 60 fps 由 `neg ship` 的真机清单人工确认。
 */

export interface StressBudget {
  maxP95Ms: number
  maxP99Ms: number
  /** 窗口内 > 40 ms（≥ 3 个 vsync 间隔）的卡顿帧数上限 */
  maxOver33: number
  /** soak 内存增长上限（%） */
  maxMemoryGrowthPct: number
  /** soak 场景树节点增长上限（静态负载应为 0；池化的视图允许前半段填满、后半段趋平） */
  maxNodeGrowth: number
}

export interface SoakResult {
  seconds: number
  /** 强制 GC（CDP HeapProfiler.collectGarbage）后的堆：取两次最小值 —— 不强制 GC 时 V8 的 usedJSHeapSize 波动 ±40%，会把噪声当成泄漏 */
  memoryStartMb: number
  memoryEndMb: number
  memoryGrowthPct: number
  nodesStart: number
  nodesMid: number
  nodesEnd: number
  nodeGrowth: number
  /** 场景树在前 / 后半段的增长：池填满是"前多后少"，泄漏是"一直涨" */
  nodeGrowthFirstHalf: number
  nodeGrowthSecondHalf: number
}

export interface StressPerf {
  samples: number
  seconds: number
  fps: number
  p50: number
  p95: number
  p99: number
  max: number
  mean: number
  over16: number
  over33: number
}

export interface StressResult {
  demo: string
  project: 'demos' | 'games'
  level: number
  bot: string | null
  seconds: number
  perf: StressPerf
  /** 测量窗口结束时的绘制统计（batches / visible） */
  batches: number
  visible: number
  budget: StressBudget
  soak: SoakResult | null
  problems: string[]
  ok: boolean
}

export interface StressOptions {
  root: string
  project?: 'demos' | 'games'
  demo: string
  level?: number
  seconds?: number
  soak?: number
  bot?: string | null
  /** 复用已启动的 dev server / 浏览器（--all） */
  shared?: { dev: DevServer; browser: Browser }
}

export const DEFAULT_STRESS_BUDGET: StressBudget = { maxP95Ms: 34, maxP99Ms: 50, maxOver33: 0, maxMemoryGrowthPct: 30, maxNodeGrowth: 0 }

const round = (v: number, d = 2): number => Math.round(v * 10 ** d) / 10 ** d

/** 强制 GC 后读堆（MB）：两次取最小 */
async function sampleMemoryMb(page: import('playwright').Page, cdp: { send(method: string): Promise<unknown> }): Promise<number> {
  let min = Infinity
  for (let i = 0; i < 2; i++) {
    await cdp.send('HeapProfiler.collectGarbage')
    await page.waitForTimeout(250)
    const bytes = await page.evaluate(() => {
      const m = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory
      return m?.usedJSHeapSize ?? 0
    })
    if (bytes > 0 && bytes < min) min = bytes
  }
  return min === Infinity ? 0 : min / (1024 * 1024)
}

const readNodes = (page: import('playwright').Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __neg: { renderer?: { nodeCount?: number } } }).__neg.renderer?.nodeCount ?? -1)

export async function stressTargets(root: string, project: 'demos' | 'games' = 'demos'): Promise<string[]> {
  const out: string[] = []
  for (const d of (project === 'games' ? listGames(root) : listDemos(root))) {
    const p = await loadProject(d.dir)
    if (p.demo?.stress) out.push(d.id)
  }
  return out
}

export async function runStress(opts: StressOptions): Promise<StressResult> {
  const project = opts.project ?? 'demos'
  const p = await loadProject(join(opts.root, project, opts.demo))
  if (!p.demo) throw new Error(`${opts.demo} has no demo.ts`)
  const sc = p.demo.stress ?? {}
  const level = opts.level ?? sc.level ?? 1
  const seconds = opts.seconds ?? sc.seconds ?? 10
  const soakSeconds = opts.soak ?? sc.soak ?? 0
  const bot = opts.bot === undefined ? (sc.bot ?? p.demo.screenshot?.bot ?? null) : opts.bot
  const budget: StressBudget = { ...DEFAULT_STRESS_BUDGET, ...(sc.budget ?? {}), maxOver33: sc.budget?.maxOver33 ?? Math.round(seconds * 30 * 0.05) }
  const own = !opts.shared
  const dev = opts.shared?.dev ?? (await startDevServer(join(opts.root, project), { logLevel: 'silent' }))
  const browser = opts.shared?.browser ?? (await launchChromium(soakSeconds > 0 ? ['--enable-precise-memory-info'] : []))
  try {
    const page = await browser.newPage({ viewport: { width: p.demo.viewSize?.w ?? 800, height: p.demo.viewSize?.h ?? 600 }, deviceScaleFactor: 1 })
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    // 资源加载失败按响应 URL 判（favicon 不算）；console 里的 'Failed to load resource' 没有 URL，交给 response 处理
    page.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('favicon')) errors.push(`${r.status()} ${r.url()}`) })
    page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('Failed to load resource')) errors.push(m.text()) })
    const url = demoUrl(dev.url, opts.demo, { stress: level, seed: p.demo.screenshot?.seed ?? 0, bot: bot ?? undefined })
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(() => (window as unknown as { __neg?: { isReady: boolean } }).__neg?.isReady === true, null, { timeout: 60_000 })
    await page.waitForTimeout(2000) // 预热：JIT / 纹理上传 / 首帧
    await page.evaluate(() => (window as unknown as { __neg: { perfReset(): void } }).__neg.perfReset())
    await page.waitForTimeout(seconds * 1000)
    const raw = await page.evaluate(() => {
      const h = window as unknown as { __neg: { perf(): StressPerf; stats(): { batches: number; visible: number }; renderer?: { nodeCount?: number }; world: { stats(): { entities: number } } } }
      const s = h.__neg.stats()
      return { perf: h.__neg.perf(), batches: s.batches, visible: s.visible, nodes: h.__neg.renderer?.nodeCount ?? -1, entities: h.__neg.world.stats().entities }
    })
    const perf: StressPerf = { ...raw.perf, p50: round(raw.perf.p50), p95: round(raw.perf.p95), p99: round(raw.perf.p99), max: round(raw.perf.max), mean: round(raw.perf.mean), fps: round(raw.perf.fps, 1), seconds: round(raw.perf.seconds, 2) }
    let soak: SoakResult | null = null
    if (soakSeconds > 0) {
      const cdp = await page.context().newCDPSession(page)
      const memoryStart = await sampleMemoryMb(page, cdp)
      const nodesStart = await readNodes(page)
      await page.waitForTimeout((soakSeconds / 2) * 1000)
      const nodesMid = await readNodes(page)
      await page.waitForTimeout((soakSeconds / 2) * 1000)
      const memoryEnd = await sampleMemoryMb(page, cdp)
      const nodesEnd = await readNodes(page)
      await cdp.detach()
      soak = {
        seconds: soakSeconds,
        memoryStartMb: round(memoryStart),
        memoryEndMb: round(memoryEnd),
        memoryGrowthPct: memoryStart > 0 ? round(((memoryEnd - memoryStart) / memoryStart) * 100, 1) : 0,
        nodesStart,
        nodesMid,
        nodesEnd,
        nodeGrowth: nodesEnd - nodesStart,
        nodeGrowthFirstHalf: nodesMid - nodesStart,
        nodeGrowthSecondHalf: nodesEnd - nodesMid,
      }
    }
    const problems: string[] = [...errors.map((e) => `JS 错误：${e}`)]
    if (perf.p95 > budget.maxP95Ms) problems.push(`p95 帧时间 ${perf.p95} ms > ${budget.maxP95Ms}（SwiftShader 上界；先看是不是 O(n²)）`)
    if (perf.p99 > budget.maxP99Ms) problems.push(`p99 帧时间 ${perf.p99} ms > ${budget.maxP99Ms}`)
    if (perf.over33 > budget.maxOver33) problems.push(`卡顿帧（> 40 ms）${perf.over33} 个 > ${budget.maxOver33}`)
    if (soak) {
      if (soak.memoryGrowthPct > budget.maxMemoryGrowthPct) problems.push(`soak ${soak.seconds}s 内存增长 ${soak.memoryGrowthPct}% > ${budget.maxMemoryGrowthPct}%（${soak.memoryStartMb} → ${soak.memoryEndMb} MB）`)
      // 池填满：前半段涨、后半段趋平（≤ 前半的 10%）；泄漏：后半段继续涨
      const pooling = soak.nodeGrowthSecondHalf <= Math.max(2, soak.nodeGrowthFirstHalf * 0.1)
      if (soak.nodeGrowth > budget.maxNodeGrowth && !pooling) problems.push(`soak ${soak.seconds}s 场景树持续增长 +${soak.nodeGrowth}（${soak.nodesStart} → ${soak.nodesMid} → ${soak.nodesEnd}）：视图泄漏？`)
      else if (soak.nodeGrowth > budget.maxNodeGrowth) problems.length += 0 // 池填满：记录在 soak 里，不算问题
    }
    await page.close()
    return { demo: opts.demo, project, level, bot, seconds, perf, batches: raw.batches, visible: raw.visible, budget, soak, problems, ok: problems.length === 0 }
  } finally {
    if (own) {
      await browser.close()
      await dev.close()
    }
  }
}

export function formatStress(r: StressResult): string {
  const lines = [
    `${r.ok ? '✓' : '✗'} ${r.demo} ×${r.level}${r.bot ? ` bot ${r.bot}` : ''}：p50 ${r.perf.p50} ms · p95 ${r.perf.p95} ms · p99 ${r.perf.p99} ms · ${r.perf.fps} fps · 掉帧(>17ms) ${r.perf.over16} / 卡顿(>40ms) ${r.perf.over33}（${r.perf.samples} 帧 / ${r.perf.seconds} s）· batches ${r.batches} · visible ${r.visible}`,
  ]
  if (r.soak) lines.push(`  soak ${r.soak.seconds}s（GC 后）：内存 ${r.soak.memoryStartMb} → ${r.soak.memoryEndMb} MB（${r.soak.memoryGrowthPct}%）· 场景树 ${r.soak.nodesStart} → ${r.soak.nodesMid} → ${r.soak.nodesEnd}（+${r.soak.nodeGrowth}；池填满则前多后少）`)
  for (const x of r.problems) lines.push(`  ✗ ${x}`)
  return lines.join('\n')
}
