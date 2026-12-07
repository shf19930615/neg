import type { Browser, Page } from 'playwright'
import { listDemos, listGames, loadProject } from '@neg/core-api'
import { pageUrl, startDevServer, type DevServer } from './dev'
import { launchChromium } from './screenshot'
import { inRepoProject, type ProjectKind, type ProjectRef } from './project'

/**
 * 压力测试（T4）：真实 Chromium（无头 + SwiftShader）里跑 `?stress=L&bot=` 的页面，测两样互不相同的东西：
 * 1. **每帧成本**（主线程：固定步进 + 同步 + 绘制提交 + `gl.finish()` 等软件光栅化做完）—— 引擎 / 游戏能负责的数字，门禁看它；
 * 2. **帧节奏**（rAF 间隔）—— 由浏览器合成器节流，同一台机器上空画布也可能只有 30 fps，所以先量"环境基线"再比较。
 * 可选 soak（长跑内存 + 场景树规模 → 泄漏）。
 * 诚实边界：SwiftShader 是软件光栅化，成本是真机的上界；真机 60 fps 由 `neg ship` 的真机清单人工确认。
 * 教训（T3 适合度测试）：曾只看帧节奏 —— 一张 2D 画布 fillRect 都 33 ms 的环境里，把 30 fps 当成游戏的问题查了半天渲染器。
 */

export interface StressBudget {
  /** 帧节奏 p95 上限（ms）；环境基线的 2 倍比它大时以基线为准（合成器节流不是页面的问题） */
  maxP95Ms: number
  maxP99Ms: number
  /** 每帧成本 p50 上限（ms）：压力负载是刻意超载，要求中位数仍在半个 60 Hz 帧预算内 */
  maxWorkP50Ms: number
  /** 每帧成本 p95 上限（ms）：最差 5% 也装得进一个 60 Hz 帧 */
  maxWorkP95Ms: number
  /** 成本 > 40 ms（≥ 3 个 vsync 间隔：真机上也会卡顿）的帧数上限 */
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
  /** 节奏：> 17 ms 的帧；成本：成本 > 17 ms 的帧（会掉出 60 fps） */
  over16: number
  over33: number
}

/** 环境基线：同一浏览器里一张只做 fillRect 的 2D 画布的 rAF 节奏 —— 任何画布在这个环境里的节奏上限 */
export interface StressFloor {
  p50: number
  p95: number
  samples: number
}

export interface StressResult {
  demo: string
  project: ProjectKind
  level: number
  bot: string | null
  seconds: number
  /** 帧节奏（rAF 间隔） */
  perf: StressPerf
  /** 每帧主线程成本（含软件光栅化）；页面没有 WebGL（没有 app.render 可包）时 samples = 0 */
  work: StressPerf
  floor: StressFloor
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
  /** 哪个多页项目（默认 demos）。给了 ref 时忽略 */
  project?: ProjectKind
  demo: string
  /** 项目坐标（仓库外的项目 / 任意目录）；不给 = 仓库内 <root>/<project>/<demo> */
  ref?: ProjectRef
  level?: number
  seconds?: number
  soak?: number
  bot?: string | null
  /** 复用已启动的 dev server / 浏览器（--all） */
  shared?: { dev: DevServer; browser: Browser; floors?: Map<string, StressFloor> }
}

export const DEFAULT_STRESS_BUDGET: StressBudget = { maxP95Ms: 34, maxP99Ms: 50, maxWorkP50Ms: 8, maxWorkP95Ms: 17, maxOver33: 0, maxMemoryGrowthPct: 30, maxNodeGrowth: 0 }

const round = (v: number, d = 2): number => Math.round(v * 10 ** d) / 10 ** d

type PerfRaw = { samples: number; seconds: number; fps: number; p50: number; p95: number; p99: number; max: number; mean: number; over16: number; over33: number }

const roundPerf = (p: PerfRaw): StressPerf => ({ ...p, p50: round(p.p50), p95: round(p.p95), p99: round(p.p99), max: round(p.max), mean: round(p.mean), fps: round(p.fps, 1), seconds: round(p.seconds, 2) })

/** 强制 GC 后读堆（MB）：两次取最小 */
async function sampleMemoryMb(page: Page, cdp: { send(method: string): Promise<unknown> }): Promise<number> {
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

const readNodes = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __neg: { renderer?: { nodeCount?: number } } }).__neg.renderer?.nodeCount ?? -1)

/** 环境基线：空白页 + 一张每帧 fillRect 的 2D 画布（同视口）；按视口缓存（--all 复用同一浏览器）。前 0.5 s 是启动抖动，不计 */
export async function measureFloor(browser: Browser, width: number, height: number, seconds = 1.5): Promise<StressFloor> {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
  try {
    await page.setContent(`<!doctype html><body style="margin:0"><canvas id="c" width="${width}" height="${height}"></canvas>`)
    const raw = await page.evaluate(
      async ([sec, warmupMs]) => {
        const ctx = (document.getElementById('c') as HTMLCanvasElement).getContext('2d')!
        const gaps: number[] = []
        let last = 0
        let start = 0
        await new Promise<void>((done) => {
          const loop = (ts: number): void => {
            if (!start) start = ts
            if (last > 0 && ts - start > warmupMs) gaps.push(ts - last)
            last = ts
            ctx.fillStyle = '#123'
            ctx.fillRect(0, 0, 1, 1)
            if (ts - start > warmupMs + sec * 1000) done()
            else requestAnimationFrame(loop)
          }
          requestAnimationFrame(loop)
        })
        const sorted = [...gaps].sort((a, b) => a - b)
        const at = (p: number): number => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))] ?? 0
        return { p50: at(0.5), p95: at(0.95), samples: sorted.length }
      },
      [seconds, 500] as const,
    )
    return { p50: round(raw.p50, 1), p95: round(raw.p95, 1), samples: raw.samples }
  } finally {
    await page.close()
  }
}

/**
 * 让每帧成本包含软件光栅化：包一层 app.render，画完立刻 gl.finish()（等 GPU 进程把本帧命令执行完）。
 * 不包的话成本只是"提交命令"的时间（SwiftShader 的光栅化在另一个进程里异步做），几百个全屏精灵也看不出来。
 */
async function withGpuFinish(page: Page): Promise<void> {
  await page.evaluate(() => {
    const h = window as unknown as { __neg: { renderer?: { app?: { render(): void; renderer?: { gl?: WebGLRenderingContext } } } } }
    const app = h.__neg.renderer?.app
    const gl = app?.renderer?.gl
    if (!app || !gl) return
    const real = app.render.bind(app)
    app.render = () => {
      real()
      gl.finish()
    }
  })
}

/** 门禁判定（纯函数：测试不开浏览器也能核对每条规则） */
export function stressProblems(r: { perf: StressPerf; work: StressPerf; floor: StressFloor; budget: StressBudget; soak: SoakResult | null }): string[] {
  const { perf, work, floor, budget, soak } = r
  const problems: string[] = []
  // 每帧成本：引擎 / 游戏能负责的数字
  if (work.samples > 0) {
    if (work.p50 > budget.maxWorkP50Ms) problems.push(`每帧成本 p50 ${work.p50} ms > ${budget.maxWorkP50Ms}（固定步进 + 同步 + 软件光栅化：中位数必须留在半个 60 Hz 帧预算内；先看是不是 O(n²)）`)
    if (work.p95 > budget.maxWorkP95Ms) problems.push(`每帧成本 p95 ${work.p95} ms > ${budget.maxWorkP95Ms}`)
    if (work.over33 > budget.maxOver33) problems.push(`成本 > 40 ms 的帧 ${work.over33} 个 > ${budget.maxOver33}（真机上也会卡顿）`)
  }
  // 帧节奏：合成器节流后的实际间隔 —— 环境基线（空画布的节奏上限）的 2 倍以内都算"合成器的事"，之外才是页面自己的问题
  // （基线 33 ms 的机器上，成本 9 ms 的页面也会有 5% 的帧掉到 50 ms：合成路径本身吃掉了大半预算）
  const cadenceP95 = Math.max(budget.maxP95Ms, round(floor.p95 * 2, 1))
  const cadenceP99 = Math.max(budget.maxP99Ms, round(floor.p95 * 2, 1))
  if (perf.p95 > cadenceP95) problems.push(`帧节奏 p95 ${perf.p95} ms > ${cadenceP95}（环境基线 ${floor.p95} ms 的 2 倍 / 预算 ${budget.maxP95Ms} 取大）`)
  if (perf.p99 > cadenceP99) problems.push(`帧节奏 p99 ${perf.p99} ms > ${cadenceP99}`)
  if (work.samples === 0 && perf.over33 > budget.maxOver33) problems.push(`卡顿帧（rAF 间隔 > 40 ms）${perf.over33} 个 > ${budget.maxOver33}`)
  if (soak) {
    if (soak.memoryGrowthPct > budget.maxMemoryGrowthPct) problems.push(`soak ${soak.seconds}s 内存增长 ${soak.memoryGrowthPct}% > ${budget.maxMemoryGrowthPct}%（${soak.memoryStartMb} → ${soak.memoryEndMb} MB）`)
    // 池填满：前半段涨、后半段趋平（≤ 前半的 10%）；泄漏：后半段继续涨
    const pooling = soak.nodeGrowthSecondHalf <= Math.max(2, soak.nodeGrowthFirstHalf * 0.1)
    if (soak.nodeGrowth > budget.maxNodeGrowth && !pooling) problems.push(`soak ${soak.seconds}s 场景树持续增长 +${soak.nodeGrowth}（${soak.nodesStart} → ${soak.nodesMid} → ${soak.nodesEnd}）：视图泄漏？`)
  }
  return problems
}

export async function stressTargets(root: string, project: 'demos' | 'games' = 'demos'): Promise<string[]> {
  const out: string[] = []
  for (const d of (project === 'games' ? listGames(root) : listDemos(root))) {
    const p = await loadProject(d.dir)
    if (p.demo?.stress) out.push(d.id)
  }
  return out
}

export async function runStress(opts: StressOptions): Promise<StressResult> {
  const ref = opts.ref ?? inRepoProject(opts.root, opts.project === 'games' ? 'games' : 'demos', opts.demo)
  const project = ref.kind
  const p = await loadProject(ref.dir)
  if (!p.demo) throw new Error(`${ref.dir} has no demo.ts`)
  const sc = p.demo.stress ?? {}
  const level = opts.level ?? sc.level ?? 1
  const seconds = opts.seconds ?? sc.seconds ?? 10
  const soakSeconds = opts.soak ?? sc.soak ?? 0
  const bot = opts.bot === undefined ? (sc.bot ?? p.demo.screenshot?.bot ?? null) : opts.bot
  const budget: StressBudget = { ...DEFAULT_STRESS_BUDGET, ...(sc.budget ?? {}), maxOver33: sc.budget?.maxOver33 ?? Math.round(seconds * 30 * 0.05) }
  const own = !opts.shared
  const dev = opts.shared?.dev ?? (await startDevServer(ref.viteRoot, { logLevel: 'silent' }))
  const browser = opts.shared?.browser ?? (await launchChromium(soakSeconds > 0 ? ['--enable-precise-memory-info'] : []))
  try {
    const width = p.demo.viewSize?.w ?? 800
    const height = p.demo.viewSize?.h ?? 600
    // 环境基线（按视口缓存）：帧节奏只能相对它解读
    const floors = opts.shared?.floors ?? new Map<string, StressFloor>()
    const floorKey = `${width}x${height}`
    let floor = floors.get(floorKey)
    if (!floor) {
      floor = await measureFloor(browser, width, height)
      floors.set(floorKey, floor)
      if (opts.shared && !opts.shared.floors) opts.shared.floors = floors
    }
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    // 资源加载失败按响应 URL 判（favicon 不算）；console 里的 'Failed to load resource' 没有 URL，交给 response 处理
    page.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('favicon')) errors.push(`${r.status()} ${r.url()}`) })
    page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('Failed to load resource')) errors.push(m.text()) })
    const url = pageUrl(dev.url, ref.page, { stress: level, seed: p.demo.screenshot?.seed ?? 0, bot: bot ?? undefined })
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(() => (window as unknown as { __neg?: { isReady: boolean } }).__neg?.isReady === true, null, { timeout: 120_000 })
    await page.waitForTimeout(2000) // 预热：JIT / 纹理上传 / 首帧
    await withGpuFinish(page)
    await page.evaluate(() => (window as unknown as { __neg: { perfReset(): void } }).__neg.perfReset())
    await page.waitForTimeout(seconds * 1000)
    const raw = await page.evaluate(() => {
      const h = window as unknown as { __neg: { perf(): PerfRaw; work(): PerfRaw; stats(): { batches: number; visible: number }; renderer?: { nodeCount?: number }; world: { stats(): { entities: number } } } }
      const s = h.__neg.stats()
      return { perf: h.__neg.perf(), work: h.__neg.work(), batches: s.batches, visible: s.visible, nodes: h.__neg.renderer?.nodeCount ?? -1, entities: h.__neg.world.stats().entities }
    })
    const perf = roundPerf(raw.perf)
    const work = roundPerf(raw.work)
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
    const problems: string[] = [...errors.map((e) => `JS 错误：${e}`), ...stressProblems({ perf, work, floor, budget, soak })]
    await page.close()
    return { demo: ref.id, project, level, bot, seconds, perf, work, floor, batches: raw.batches, visible: raw.visible, budget, soak, problems, ok: problems.length === 0 }
  } finally {
    if (own) {
      await browser.close()
      await dev.close()
    }
  }
}

export function formatStress(r: StressResult): string {
  const f = r.floor
  const lines = [
    `${r.ok ? '✓' : '✗'} ${r.demo} ×${r.level}${r.bot ? ` bot ${r.bot}` : ''}：节奏 p50 ${r.perf.p50} / p95 ${r.perf.p95} ms（环境基线 ${f.p50} / ${f.p95}）· ${r.perf.fps} fps` +
      (r.work.samples > 0 ? ` · 每帧成本 p50 ${r.work.p50} / p95 ${r.work.p95} / p99 ${r.work.p99} ms · 成本 > 17 ms ${r.work.over16} 帧 / > 40 ms ${r.work.over33} 帧` : ' · 每帧成本：页面没有 WebGL，未量') +
      `（${r.perf.samples} 帧 / ${r.perf.seconds} s）· batches ${r.batches} · visible ${r.visible}`,
  ]
  if (r.soak) lines.push(`  soak ${r.soak.seconds}s（GC 后）：内存 ${r.soak.memoryStartMb} → ${r.soak.memoryEndMb} MB（${r.soak.memoryGrowthPct}%）· 场景树 ${r.soak.nodesStart} → ${r.soak.nodesMid} → ${r.soak.nodesEnd}（+${r.soak.nodeGrowth}；池填满则前多后少）`)
  for (const x of r.problems) lines.push(`  ✗ ${x}`)
  return lines.join('\n')
}
