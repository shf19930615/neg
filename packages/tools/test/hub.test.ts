import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { chromium } from 'playwright'
import { gate } from './_gates'
import { findChromiumExecutable, pageUrl, startDevServer } from '../src'
import { listDemos, listGames } from '@neg/core-api'

/**
 * hub 页闸门：demos/ 与 games/ 的目录页必须在浏览器里列出全部条目。
 * games 的 hub 靠 import.meta.glob 自动发现 games/<name>/demo.ts —— 曾把相对路径写成 ../../..（仓库根），
 * 一个都匹配不到，hub 从 B11 起一直空着（用户打开 http://127.0.0.1:5174/ 只看到标题）才发现。
 */
const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..')
const hasDeps = !!findChromiumExecutable() && !!listDemos(ROOT).length

describe.skipIf(gate(hasDeps, 'Playwright Chromium 与 demos/'))('hub 页（demos / games 的目录页）', () => {
  it('每个目录页都列出全部条目，链接指向各自的 index.html', async () => {
    const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] })
    try {
      for (const [dir, expected] of [
        ['demos', listDemos(ROOT).map((d) => d.id)],
        ['games', listGames(ROOT).map((g) => g.id)],
      ] as const) {
        const dev = await startDevServer(resolve(ROOT, dir), { logLevel: 'silent' })
        try {
          const page = await browser.newPage({ viewport: { width: 1100, height: 900 } })
          const errors: string[] = []
          page.on('pageerror', (e) => errors.push(e.message))
          page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
          await page.goto(pageUrl(dev.url, 'index.html'), { waitUntil: 'load' })
          await page.waitForSelector('.hub a', { timeout: 30_000 })
          const links = await page.$$eval('.hub a', (as) => as.map((a) => ({ href: a.getAttribute('href') ?? '', text: a.textContent ?? '' })))
          expect(links.map((l) => l.href.replace(/^\.\//, '').replace(/\/index\.html$/, '')).sort(), `${dir} hub`).toEqual([...expected].sort())
          for (const l of links) expect(l.href, `${dir} hub 链接`).toMatch(/^\.\/[a-z0-9-]+\/index\.html$/)
          expect(errors, `${dir} hub 的 JS 错误`).toEqual([])
          await page.close()
        } finally {
          await dev.close()
        }
      }
    } finally {
      await browser.close()
    }
  }, 120_000)
})
