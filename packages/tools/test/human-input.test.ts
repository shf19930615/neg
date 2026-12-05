import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chromium, type Browser } from 'playwright'
import { demoUrl, startDevServer, type DevServer } from '../src/dev'

/**
 * 真人输入回归（真实 Chromium）：直播页面必须响应键盘与鼠标。
 * 2026-12-05 用户反馈：03-input 按键、点击都没反应 —— 两个 bug 叠加：
 *   1. startGame 从不采样平台输入（只有 bot 在 setInput）
 *   2. 直播页面默认跑 demo.screenshot.bot，真人输入即使采了样也被 bot 覆盖
 * 以及一帧之内的快速点击 / 轻点被整段丢掉。bot / 脚本输入的检查全部绿，只有真人能发现。
 */
const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..')

describe('直播页面响应真人输入（03-input）', () => {
  let dev: DevServer
  let browser: Browser
  beforeAll(async () => {
    dev = await startDevServer(resolve(ROOT, 'demos'), { logLevel: 'silent' })
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] })
  })
  afterAll(async () => {
    await browser?.close()
    await dev?.close()
  })

  it('键盘移动光标、空格闪白、鼠标点击算 tap、按住算 longPress、拖动算 swipe', async () => {
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } })
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(demoUrl(dev.url, '03-input'))
    await page.waitForFunction(() => (window as unknown as { __neg?: { isReady?: boolean } }).__neg?.isReady === true, null, { timeout: 30_000 })
    await page.waitForTimeout(400)
    const hud = async (): Promise<Record<string, string>> => Object.fromEntries(await page.$$eval('.hud-row', (rows) => rows.map((r) => [r.querySelector('.hud-label')?.textContent ?? '', r.querySelector('.hud-value')?.textContent ?? ''])))
    expect((await hud())['driven by']).toBe('你：键盘 / 鼠标')
    const box = (await (await page.$('#game'))!.boundingBox())!
    const x0 = Number((await hud())['cursor x'])
    await page.keyboard.down('KeyD')
    await page.waitForTimeout(250)
    expect((await hud())['held'], '按住 D').toBe('right')
    await page.keyboard.up('KeyD')
    await page.waitForTimeout(100)
    expect(Number((await hud())['cursor x']), '光标右移').toBeGreaterThan(x0)
    await page.keyboard.press('Space')
    await page.waitForTimeout(100)
    expect((await hud())['flashes'], '空格闪白').toBe('1')
    await page.mouse.click(box.x + 120, box.y + 60)
    await page.waitForTimeout(100)
    expect((await hud())['counts']).toContain('tap:1')
    await page.mouse.move(box.x + 100, box.y + 150)
    await page.mouse.down()
    await page.waitForTimeout(650)
    await page.mouse.up()
    await page.waitForTimeout(100)
    expect((await hud())['counts']).toContain('longPress:1')
    await page.mouse.move(box.x + 60, box.y + 200)
    await page.mouse.down()
    await page.mouse.move(box.x + 200, box.y + 200, { steps: 6 })
    await page.mouse.up()
    await page.waitForTimeout(100)
    expect((await hud())['counts']).toContain('swipe:1')
    expect(errors).toEqual([])
    await page.close()
  })
})
