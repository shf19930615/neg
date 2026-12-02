import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { chromium, type Browser } from 'playwright'
import { demoUrl, startDevServer, type DevServer } from './dev'
import { shotName } from './visual-diff'

/**
 * 确定性截图：vite dev + Playwright Chromium 打开 ?deterministic=1 的 demo 页 → window.__neg.stepTo(tick) → 截 #game。
 * 契约（demo web shell 必须满足）：<canvas id="game">、window.__neg = { isReady: boolean, stepTo(tick) → { tick, hash } }。
 * 同输入 → 像素级一致（visual-diff 用）。
 */

export interface ScreenshotOptions {
  root: string
  demo: string
  tick: number
  bot?: string | null
  seed?: number
  out?: string
  width?: number
  height?: number
}

export interface ScreenshotResult {
  path: string
  hash: string
  width: number
  height: number
  tick: number
}

const SWIFTSHADER_ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl']

/** 优先 Playwright 自带；缺失时回退到本机 ms-playwright 缓存里的任一 Chromium；或 NEG_CHROMIUM_PATH */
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
  return null
}

export async function launchChromium(): Promise<Browser> {
  const exe = findChromiumExecutable()
  return chromium.launch({ headless: true, args: SWIFTSHADER_ARGS, ...(exe ? { executablePath: exe } : {}) })
}

export function defaultShotPath(root: string, name: string): string {
  return join(root, 'reports', 'shots', `${name}.png`)
}

export async function takeScreenshot(opts: ScreenshotOptions): Promise<ScreenshotResult> {
  const demosDir = join(opts.root, 'demos')
  let dev: DevServer | null = null
  let browser: Browser | null = null
  try {
    dev = await startDevServer(demosDir, { logLevel: 'silent' })
    browser = await launchChromium()
    const page = await browser.newPage({ viewport: { width: opts.width ?? 800, height: opts.height ?? 600 }, deviceScaleFactor: 1 })
    const url = demoUrl(dev.url, opts.demo, { deterministic: '1', seed: opts.seed ?? 0, bot: opts.bot ?? undefined })
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(() => (window as unknown as { __neg?: { isReady?: boolean } }).__neg?.isReady === true, null, { timeout: 60_000 })
    const stepped = await page.evaluate((tick) => (window as unknown as { __neg: { stepTo(t: number): { tick: number; hash: string } } }).__neg.stepTo(tick), opts.tick)
    const size = await page.evaluate(() => {
      const c = document.querySelector('#game') as HTMLCanvasElement | null
      return c ? { width: c.width, height: c.height } : { width: 0, height: 0 }
    })
    const name = shotName(opts.demo, opts.tick, opts.bot, opts.seed)
    const out = opts.out ?? defaultShotPath(opts.root, name)
    mkdirSync(dirname(out), { recursive: true })
    await page.locator('#game').screenshot({ path: out })
    return { path: out, hash: stepped.hash, width: size.width, height: size.height, tick: stepped.tick }
  } finally {
    await browser?.close()
    await dev?.close()
  }
}
