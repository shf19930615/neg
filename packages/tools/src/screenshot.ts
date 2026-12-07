import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { chromium, type Browser } from 'playwright'
import { PNG } from 'pngjs'
import { pageUrl, startDevServer, type DevServer } from './dev'
import { shotName } from './visual-diff'
import { inRepoProject, type ProjectKind, type ProjectRef } from './project'

/**
 * 确定性截图 + 页面健康检查：vite dev + Playwright Chromium 打开 ?deterministic=1 的 demo 页 → window.__neg.stepTo(tick) → 截 #game。
 * 契约（demo web shell 必须满足）：<canvas id="game">、window.__neg = { isReady: boolean, stepTo(tick) → { tick, hash }, stats?() → RenderStats }。
 * 同输入 → 像素级一致（visual-diff 用）。
 *
 * 健康 = 没有页面错误 / console.error、画面非空白（色数 ≥ 8 且墨水比 ≥ 0.5%）、绘制预算（demo.screenshot.budget）不超。
 * 教训：弱断言放过了不可见的岛 —— "isReady 超时"只是间接信号，这里把它变成可读的证据。
 */

export interface ScreenshotBudget {
  /** Pixi batch 插件 flush 次数上限（draw call 代理） */
  maxBatches?: number
  /** buildFrame 可见条目数下 / 上限 */
  minVisible?: number
  maxVisible?: number
  /** 不同颜色数下限（默认 8） */
  minColors?: number
}

export interface ScreenshotOptions {
  /** 哪个多页项目（默认 demos；games = 用引擎做的游戏）。给了 ref 时忽略 */
  project?: ProjectKind
  root: string
  demo: string
  /** 项目坐标（仓库外的项目 / 任意目录）；不给 = 仓库内 <root>/<project>/<demo> */
  ref?: ProjectRef
  tick: number
  bot?: string | null
  seed?: number
  out?: string
  width?: number
  height?: number
  budget?: ScreenshotBudget
}

export interface RenderStatsLike {
  views: number
  visible: number
  batches: number
  culled: number
  texts: number
}

export interface ImageStats {
  colors: number
  /** 非背景像素占比（背景 = 出现最多的颜色） */
  inkRatio: number
}

export interface ScreenshotResult {
  path: string
  hash: string
  width: number
  height: number
  tick: number
  jsErrors: string[]
  image: ImageStats
  stats: RenderStatsLike | null
  budget: ScreenshotBudget | null
  /** 健康检查：无 JS 错误 + 非空白 + 预算 */
  ok: boolean
  problems: string[]
  demo?: string
}

const SWIFTSHADER_ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl']

/** NEG_CHROMIUM_PATH → 本机 ms-playwright 缓存里的 Chromium（Windows 开发机）→ playwright install 装的那份（它自己知道路径：Linux / macOS 的 CI）*/
export function findChromiumExecutable(): string | null {
  const env = process.env['NEG_CHROMIUM_PATH']
  if (env && existsSync(env)) return env
  const cache = join(homedir(), 'AppData', 'Local', 'ms-playwright')
  if (existsSync(cache)) {
    const dirs: string[] = []
    try {
      dirs.push(...readdirSync(cache).filter((d) => d.startsWith('chromium-')).sort())
    } catch {
      /* ignore */
    }
    for (const d of dirs.reverse()) {
      for (const rel of ['chrome-win/chrome.exe', 'chrome-win64/chrome.exe', 'chrome-win/headless_shell.exe']) {
        const p = join(cache, d, rel)
        if (existsSync(p)) return p
      }
    }
  }
  // 曾只认 Windows 的缓存路径：Linux CI 上找不到 → 严格门禁下所有要 Chromium 的套件直接失败
  try {
    const p = chromium.executablePath()
    if (existsSync(p)) return p
  } catch {
    /* 没装 */
  }
  return null
}

export async function launchChromium(extraArgs: string[] = []): Promise<Browser> {
  const exe = findChromiumExecutable()
  return chromium.launch({ headless: true, args: [...SWIFTSHADER_ARGS, ...extraArgs], ...(exe ? { executablePath: exe } : {}) })
}

/** 截图落点：<reportsDir>/shots/<name>.png */
export function defaultShotPath(reportsDir: string, name: string): string {
  return join(reportsDir, 'shots', `${name}.png`)
}

/** PNG 像素统计：不同颜色数 + 墨水比（背景 = 出现最多的颜色） */
export function imageStats(pngBytes: Buffer): ImageStats {
  const png = PNG.sync.read(pngBytes)
  const counts = new Map<number, number>()
  const total = png.width * png.height
  for (let i = 0; i < total; i++) {
    const o = i * 4
    const key = ((png.data[o]! << 16) | (png.data[o + 1]! << 8) | png.data[o + 2]!) >>> 0
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  let bg = 0
  for (const n of counts.values()) if (n > bg) bg = n
  return { colors: counts.size, inkRatio: total > 0 ? 1 - bg / total : 0 }
}

type NegHandle = { isReady?: boolean; stepTo(t: number): { tick: number; hash: string }; stats?: () => RenderStatsLike }

export async function takeScreenshot(opts: ScreenshotOptions): Promise<ScreenshotResult> {
  const ref = opts.ref ?? inRepoProject(opts.root, opts.project === 'games' ? 'games' : 'demos', opts.demo)
  let dev: DevServer | null = null
  let browser: Browser | null = null
  const jsErrors: string[] = []
  try {
    dev = await startDevServer(ref.viteRoot, { logLevel: 'silent' })
    browser = await launchChromium()
    // 视口 = 桌面布局的宽度（画布 + 右侧面板 + 边距）：壳的 fit 默认只缩小不放大会把窄视口里的画布缩小，基线必须是设计尺寸的像素
    const page = await browser.newPage({ viewport: { width: (opts.width ?? 800) + 360, height: (opts.height ?? 600) + 32 }, deviceScaleFactor: 1 })
    page.on('pageerror', (e) => jsErrors.push(`pageerror: ${e.message}`))
    page.on('console', (m) => {
      // "Failed to load resource" 由下面的 response 监听带 URL 记录，这里不重复
      if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) jsErrors.push(`console.error: ${m.text()}`)
    })
    page.on('response', (r) => {
      if (r.status() >= 400 && !r.url().endsWith('/favicon.ico')) jsErrors.push(`http ${r.status()}: ${r.url()}`)
    })
    const url = pageUrl(dev.url, ref.page, { deterministic: '1', seed: opts.seed ?? 0, bot: opts.bot ?? undefined })
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(() => (window as unknown as { __neg?: NegHandle }).__neg?.isReady === true, null, { timeout: 60_000 })
    const stepped = await page.evaluate((tick) => (window as unknown as { __neg: NegHandle }).__neg.stepTo(tick), opts.tick)
    const stats = await page.evaluate(() => (window as unknown as { __neg: NegHandle }).__neg.stats?.() ?? null)
    const size = await page.evaluate(() => {
      const c = document.querySelector('#game') as HTMLCanvasElement | null
      return c ? { width: c.width, height: c.height } : { width: 0, height: 0 }
    })
    const name = shotName(ref.id, opts.tick, opts.bot, opts.seed)
    const out = opts.out ?? defaultShotPath(ref.reportsDir, name)
    mkdirSync(dirname(out), { recursive: true })
    await page.locator('#game').screenshot({ path: out })
    const image = imageStats(readFileSync(out))
    const problems = checkHealth({ jsErrors, image, stats, budget: opts.budget ?? null })
    return { path: out, hash: stepped.hash, width: size.width, height: size.height, tick: stepped.tick, jsErrors, image, stats, budget: opts.budget ?? null, ok: problems.length === 0, problems, demo: opts.demo }
  } finally {
    await browser?.close()
    await dev?.close()
  }
}

/** 健康规则：无 JS 错误；色数 ≥ minColors（默认 8）且墨水比 ≥ 0.5%；预算不超 */
export function checkHealth(r: { jsErrors: string[]; image: ImageStats; stats: RenderStatsLike | null; budget: ScreenshotBudget | null }): string[] {
  const problems = [...r.jsErrors]
  const minColors = r.budget?.minColors ?? 8
  if (r.image.colors < minColors) problems.push(`画面色数 ${r.image.colors} < ${minColors}（疑似空白）`)
  if (r.image.inkRatio < 0.005) problems.push(`墨水比 ${(r.image.inkRatio * 100).toFixed(2)}% < 0.5%（疑似空白）`)
  const b = r.budget
  if (b) {
    if (!r.stats) problems.push('有绘制预算但页面没有暴露 window.__neg.stats()')
    else {
      if (b.maxBatches !== undefined && r.stats.batches > b.maxBatches) problems.push(`batches ${r.stats.batches} > ${b.maxBatches}`)
      if (b.minVisible !== undefined && r.stats.visible < b.minVisible) problems.push(`visible ${r.stats.visible} < ${b.minVisible}`)
      if (b.maxVisible !== undefined && r.stats.visible > b.maxVisible) problems.push(`visible ${r.stats.visible} > ${b.maxVisible}`)
    }
  }
  return problems
}

export function formatHealth(r: ScreenshotResult): string {
  const s = r.stats
  const stats = s ? `batches ${s.batches} visible ${s.visible}/${s.views}` : 'stats -'
  return `${r.ok ? '✓' : '✗'} ${r.demo ? `${r.demo} ` : ''}colors ${r.image.colors} ink ${(r.image.inkRatio * 100).toFixed(1)}% ${stats} jsErrors ${r.jsErrors.length}${r.problems.length ? `\n      ${r.problems.join('\n      ')}` : ''}`
}
