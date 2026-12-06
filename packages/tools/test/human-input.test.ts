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
    await page.waitForFunction(() => (window as unknown as { __neg?: { isReady?: boolean } }).__neg?.isReady === true, null, { timeout: 120_000 })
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

describe('直播页面：文字变了只改 Text.text，不重建视图（13-render）', () => {
  it('hero 标签每 tick 变内容：显示对象是同一个实例，文字跟着变（曾每 tick 销毁 + 新建 PIXI.Text）', async () => {
    const dev = await startDevServer(resolve(ROOT, 'demos'), { logLevel: 'silent' })
    const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] })
    try {
      const page = await browser.newPage({ viewport: { width: 1100, height: 900 } })
      await page.goto(demoUrl(dev.url, '13-render'))
      await page.waitForFunction(() => (window as unknown as { __neg?: { isReady?: boolean } }).__neg?.isReady === true, null, { timeout: 120_000 })
      await page.waitForTimeout(800)
      const first = await page.evaluate(() => {
        type V = { spec: { type: string }; display: { text?: string; destroyed?: boolean } }
        const h = window as unknown as { __neg: { renderer: { views: Map<number, V> } } }
        const entry = [...h.__neg.renderer.views.entries()].find(([, v]) => v.spec.type === 'text' && typeof v.display.text === 'string' && v.display.text.startsWith('hero '))
        if (!entry) throw new Error('no hero text view')
        ;(window as unknown as { __held: unknown }).__held = entry[1].display
        return entry[1].display.text
      })
      await page.keyboard.down('ArrowRight') // hero 动起来 → 标签内容每 tick 变
      await page.waitForTimeout(400)
      await page.keyboard.up('ArrowRight')
      const after = await page.evaluate(() => {
        type V = { spec: { type: string }; display: { text?: string; destroyed?: boolean } }
        const h = window as unknown as { __neg: { renderer: { views: Map<number, V> } }; __held: V['display'] }
        const held = h.__held
        const same = [...h.__neg.renderer.views.values()].some((v) => v.display === held)
        return { same, text: held.text, destroyed: held.destroyed }
      })
      expect(after.same).toBe(true) // 同一个显示对象留在场景里
      expect(after.destroyed).toBeFalsy()
      expect(after.text).not.toBe(first) // 内容确实在变
      await page.close()
    } finally {
      await browser.close()
      await dev.close()
    }
  })
})

describe('直播页面：平台跳跃游戏响应真人键盘（climb-peak）', () => {
  it('→ 走动 x 前进、空格起跳 jumps +1、松开 → 停下；Esc 请求重开', async () => {
    const dev = await startDevServer(resolve(ROOT, 'games'), { logLevel: 'silent' })
    const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] })
    try {
      const page = await browser.newPage({ viewport: { width: 1100, height: 900 } })
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(demoUrl(dev.url, 'climb-peak'))
      await page.waitForFunction(() => (window as unknown as { __neg?: { isReady?: boolean } }).__neg?.isReady === true, null, { timeout: 120_000 })
      await page.waitForTimeout(500)
      const read = (): Promise<{ px: number; jumps: number; restarts: number; tick: number; driven: string }> =>
        page.evaluate(() => {
          const h = window as unknown as { __neg: { world: { tick: number; blackboard: Map<string, unknown> } } }
          const b = h.__neg.world.blackboard
          return { px: Number(b.get('px')), jumps: Number(b.get('jumps')), restarts: Number(b.get('restarts')), tick: h.__neg.world.tick, driven: document.querySelector('#hud')?.textContent ?? '' }
        })
      const a = await read()
      expect(a.driven).toContain('你：键盘 / 鼠标') // 直播页面默认不跑 bot（曾默认跑 screenshot.bot → 真人按键被覆盖）
      await page.keyboard.down('ArrowRight')
      await page.waitForTimeout(700)
      await page.keyboard.press('Space')
      await page.waitForTimeout(500)
      await page.keyboard.up('ArrowRight')
      const b = await read()
      expect(b.px).toBeGreaterThan(a.px + 20) // 150 px/s × 1.2 s，第一步是 1 格台阶：至少前进 20 px
      expect(b.jumps).toBeGreaterThanOrEqual(a.jumps + 1)
      await page.waitForTimeout(400)
      const c = await read()
      expect(Math.abs(c.px - b.px)).toBeLessThan(30) // 松开 → 停下（可能还在惯性 / 重力里，但不会再匀速前进）
      // Esc = 重开：游戏记下 restartRequested，壳整页重载回到初始世界（出生点 px = 40）
      const reloaded = page.waitForEvent('load', { timeout: 8000 })
      await page.keyboard.press('Escape')
      await reloaded
      await page.waitForFunction(() => (window as unknown as { __neg?: { isReady?: boolean } }).__neg?.isReady === true, null, { timeout: 120_000 })
      const d = await read()
      expect(d.restarts).toBe(0)
      expect(d.px).toBeLessThan(60)
      expect(errors).toEqual([])
      await page.close()
    } finally {
      await browser.close()
      await dev.close()
    }
  })
})

describe('直播页面：没写 w/h 的精灵 = 纹理原尺寸 × Visual.scale，不看 Collider（lights-out）', () => {
  it('装饰星：16×16 纹理 + 32×32 碰撞盒 + spec 无 w/h → baseScale = 1（曾拿 Collider 当画法尺寸 → 星星画成 2 倍大）', async () => {
    const dev = await startDevServer(resolve(ROOT, 'games'), { logLevel: 'silent' })
    const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] })
    try {
      const page = await browser.newPage({ viewport: { width: 1000, height: 700 } })
      await page.goto(demoUrl(dev.url, 'lights-out', { deterministic: '1' }))
      await page.waitForFunction(() => (window as unknown as { __neg?: { isReady?: boolean } }).__neg?.isReady === true, null, { timeout: 120_000 })
      const stars = await page.evaluate(() => {
        ;(window as unknown as { __neg: { stepTo(t: number): void } }).__neg.stepTo(30)
        type V = { key: string; spec: { w?: number }; baseScaleX: number; display: { scale: { x: number }; texture: { width: number } } }
        const h = window as unknown as { __neg: { renderer: { views: Map<number, V> } } }
        return [...h.__neg.renderer.views.values()].filter((v) => v.key === 'star_off').map((v) => ({ base: v.baseScaleX, scale: v.display.scale.x, tex: v.display.texture.width, specW: v.spec.w }))
      })
      expect(stars.length).toBeGreaterThan(10)
      for (const s of stars) {
        expect(s.specW).toBeUndefined()
        expect(s.tex).toBe(16)
        expect(s.base).toBe(1)
      }
      // 14 颗装饰星：Visual.scale 0.15–0.7（星星 2–11 px）；3 颗评价星：starScale 1.25
      const deco = stars.filter((s) => s.scale < 0.8)
      expect(deco.length).toBeGreaterThanOrEqual(10)
      for (const s of deco) expect(s.scale).toBeGreaterThan(0.1)
      expect(stars.filter((s) => s.scale === 1.25)).toHaveLength(3)
      await page.close()
    } finally {
      await browser.close()
      await dev.close()
    }
  })
})

describe('直播页面：VisualSpec.sprite 的 w/h 生效（13-render）', () => {
  it('orb 规格 14×14、纹理 16×16 → 视图 scale = 14/16（曾被 sync 重设为 1：规格尺寸被忽略；三游戏适合度测试抓到）', async () => {
    const dev = await startDevServer(resolve(ROOT, 'demos'), { logLevel: 'silent' })
    const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] })
    try {
      const page = await browser.newPage({ viewport: { width: 1100, height: 900 } })
      await page.goto(demoUrl(dev.url, '13-render'))
      await page.waitForFunction(() => (window as unknown as { __neg?: { isReady?: boolean } }).__neg?.isReady === true, null, { timeout: 120_000 })
      await page.waitForTimeout(1500)
      const scales = await page.evaluate(() => {
        const h = window as unknown as { __neg: { renderer: { views: Map<number, { spec: { type: string; w?: number }; display: { scale: { x: number; y: number } } }> } } }
        const out: Array<{ type: string; w?: number; sx: number; sy: number }> = []
        for (const v of h.__neg.renderer.views.values()) out.push({ type: v.spec.type, w: v.spec.w, sx: v.display.scale.x, sy: v.display.scale.y })
        return out
      })
      const orbs = scales.filter((s) => s.type === 'sprite' && s.w === 14)
      expect(orbs.length).toBeGreaterThan(50)
      for (const o of orbs) {
        expect(o.sx).toBeCloseTo(14 / 16, 6)
        expect(o.sy).toBeCloseTo(14 / 16, 6)
      }
      await page.close()
    } finally {
      await browser.close()
      await dev.close()
    }
  })
})

describe('直播页面：粒子视图不累积（12-particles）', () => {
  it('跑 3 秒后世界层子节点数有界，粒子视图数 = 发射器数；暂停后粒子归零', async () => {
    const dev = await startDevServer(resolve(ROOT, 'demos'), { logLevel: 'silent' })
    const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] })
    try {
      const page = await browser.newPage({ viewport: { width: 1100, height: 900 } })
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(demoUrl(dev.url, '12-particles'))
      await page.waitForFunction(() => (window as unknown as { __neg?: { isReady?: boolean } }).__neg?.isReady === true, null, { timeout: 120_000 })
      await page.waitForTimeout(3000)
      const state = async (): Promise<{ children: number; views: number; frames: number; count: number }> =>
        page.evaluate(() => {
          const h = window as unknown as { __neg: { frames: number; renderer: { app: { stage: { children: Array<{ children: unknown[] }> } }; particleViews: { size: number } }; world: { blackboard: Map<string, unknown> } } }
          const r = h.__neg.renderer
          return { children: r.app.stage.children[0]!.children.length as number, views: r.particleViews.size, frames: h.__neg.frames, count: Number(h.__neg.world.blackboard.get('_particlesCount') ?? 0) }
        })
      const a = await state()
      expect(a.frames).toBeGreaterThan(10)
      expect(a.views, '每个发射器一个粒子视图').toBe(3)
      expect(a.children, `世界层子节点有界（3 发射器 + 3 发射器点 + 3 粒子视图；实际 ${a.children}）`).toBeLessThan(20)
      expect(a.count).toBeGreaterThan(50)
      await page.keyboard.press('KeyX') // B = 暂停
      await page.waitForTimeout(3000)
      const b = await state()
      expect(b.count, '暂停后粒子全部消失').toBe(0)
      expect(b.children).toBeLessThan(20)
      expect(errors).toEqual([])
      await page.close()
    } finally {
      await browser.close()
      await dev.close()
    }
  })
})
