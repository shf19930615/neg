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
    // 悬停：没有按下的鼠标位置进 InputState.mouse（L0 输入源；曾只有壳监听 pointermove 往私有键里写）
    const designW = await page.evaluate(() => (document.querySelector('#game') as HTMLCanvasElement).width)
    await page.mouse.move(box.x + 100, box.y + 60)
    await page.waitForFunction(() => [...document.querySelectorAll('.hud-row')].some((r) => r.querySelector('.hud-label')?.textContent === 'mouse (hover)' && r.querySelector('.hud-value')?.textContent !== '-'), null, { timeout: 5000 })
    const [hx, hy] = (await hud())['mouse (hover)']!.split(',').map(Number)
    expect(Math.abs(hx! - 100 * (designW / box.width))).toBeLessThan(3)
    expect(Math.abs(hy! - 60 * (designW / box.width))).toBeLessThan(3)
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

describe('直播页面：切 Visual.key（帧动画）不重建视图（11-animation）', () => {
  it('1 秒内有视图换了 key，而 renderer.rebuilds 不增长（曾每换一帧就销毁 + 新建 Sprite：帧动画是几百实体游戏的主要 GC 来源）', async () => {
    const dev = await startDevServer(resolve(ROOT, 'demos'), { logLevel: 'silent' })
    const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] })
    try {
      const page = await browser.newPage({ viewport: { width: 1100, height: 900 } })
      await page.goto(demoUrl(dev.url, '11-animation'))
      await page.waitForFunction(() => (window as unknown as { __neg?: { isReady?: boolean } }).__neg?.isReady === true, null, { timeout: 120_000 })
      await page.waitForTimeout(600)
      const snap = (): Promise<{ rebuilds: number; keys: [number, string][] }> =>
        page.evaluate(() => {
          const h = window as unknown as { __neg: { renderer: { rebuilds: number; views: Map<number, { key: string }> } } }
          return { rebuilds: h.__neg.renderer.rebuilds, keys: [...h.__neg.renderer.views.entries()].map(([id, v]) => [id, v.key]) }
        })
      // 每 250 ms 采一次、采 6 次：idle 是 4 帧 × 15 tick = 60 tick 一圈，相隔整 1 s 的两次快照帧号常常相同（T11 后帧时序更稳，正好踩中）
      const a = await snap()
      let changed = 0
      let prev = a
      for (let i = 0; i < 5; i++) {
        await page.waitForTimeout(250)
        const next = await snap()
        changed += next.keys.filter(([id, key]) => prev.keys.find((x) => x[0] === id)?.[1] !== key).length
        prev = next
      }
      const b = prev
      expect(changed).toBeGreaterThan(0) // 帧动画确实在换 key
      expect(b.rebuilds - a.rebuilds).toBe(0) // 但没有视图被销毁重建
      await page.close()
    } finally {
      await browser.close()
      await dev.close()
    }
  })
})

describe('位图文字（13-render）', () => {
  it('每个字形一张 3×5 最近邻纹理（tint 着色）；内容每 tick 变而视图不重建（不依赖系统字体、不重新栅格化）', async () => {
    type GlyphSprite = { visible: boolean; tint: number; scale: { x: number }; texture: { width: number; height: number; baseTexture: { scaleMode: number } } }
    const dev = await startDevServer(resolve(ROOT, 'demos'), { logLevel: 'silent' })
    const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] })
    try {
      const page = await browser.newPage({ viewport: { width: 1100, height: 900 } })
      await page.goto(demoUrl(dev.url, '13-render'))
      await page.waitForFunction(() => (window as unknown as { __neg?: { isReady?: boolean } }).__neg?.isReady === true, null, { timeout: 120_000 })
      await page.waitForTimeout(600)
      const read = (): Promise<{ text: string; shown: number; sprites: number; tints: number[]; sizes: string[]; nearest: boolean; rebuilds: number } | null> =>
        page.evaluate(() => {
          const h = window as unknown as { __neg: { renderer: { rebuilds: number; views: Map<number, { bitmap?: { text: string; shown: number; display: { children: GlyphSprite[] } } }> } } }
          const v = [...h.__neg.renderer.views.values()].find((x) => x.bitmap)?.bitmap
          if (!v) return null
          const shown = v.display.children.filter((s) => s.visible)
          return {
            text: v.text,
            shown: v.shown,
            sprites: shown.length,
            tints: [...new Set(shown.map((s) => s.tint))],
            sizes: [...new Set(shown.map((s) => `${s.texture.width}x${s.texture.height}@${s.scale.x}`))],
            nearest: shown.every((s) => s.texture.baseTexture.scaleMode === 0), // SCALE_MODES.NEAREST
            rebuilds: h.__neg.renderer.rebuilds,
          }
        })
      const a = await read()
      expect(a).not.toBeNull()
      expect(a!.text).toMatch(/^TICK \d+$/)
      expect([a!.shown, a!.sprites]).toEqual([a!.text.length, a!.text.length]) // 每个字符一个精灵
      expect(a!.tints).toEqual([0x4ade80]) // 颜色来自 Text 组件（tint）
      expect(a!.sizes).toEqual(['3x5@2']) // 3×5 字模，一个字模像素 = 2 设计像素
      expect(a!.nearest).toBe(true) // 像素字：最近邻
      await page.waitForTimeout(700)
      const b = await read()
      expect(b!.text).not.toBe(a!.text) // 内容在变
      expect(b!.rebuilds - a!.rebuilds).toBe(0) // 但没有销毁重建（PIXI.Text 每次都要重新栅格化 + 上传）
      expect(b!.shown).toBe(b!.text.length)
      await page.close()
    } finally {
      await browser.close()
      await dev.close()
    }
  })
})

describe('PixiRenderer.resize（13-render）：视口变了，画布 / 剔除 / 相机一起变', () => {
  it('放大视口 → 可见条目变多、canvas 跟着变；非法尺寸抛错；改回去复原（曾只改 Pixi 的画布：剔除与相机继续用构造时的尺寸）', async () => {
    const dev = await startDevServer(resolve(ROOT, 'demos'), { logLevel: 'silent' })
    const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] })
    try {
      const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } })
      await page.goto(demoUrl(dev.url, '13-render'))
      await page.waitForFunction(() => (window as unknown as { __neg?: { isReady?: boolean } }).__neg?.isReady === true, null, { timeout: 120_000 })
      await page.waitForTimeout(500)
      const read = (): Promise<{ visible: number; culled: number; viewport: { w: number; h: number }; canvas: [number, number] }> =>
        page.evaluate(() => {
          const h = window as unknown as { __neg: { stats(): { visible: number; culled: number }; renderer: { viewport: { w: number; h: number } } } }
          const c = document.querySelector('#game') as HTMLCanvasElement
          return { visible: h.__neg.stats().visible, culled: h.__neg.stats().culled, viewport: h.__neg.renderer.viewport, canvas: [c.width, c.height] }
        })
      const a = await read()
      expect(a.viewport).toEqual({ w: 400, h: 300 })
      expect(a.culled).toBeGreaterThan(20) // 800×600 的棋盘只看到 400×300
      await page.evaluate(() => (window as unknown as { __neg: { renderer: { resize(w: number, h: number): void } } }).__neg.renderer.resize(800, 600))
      await page.waitForTimeout(400)
      const b = await read()
      expect([b.viewport, b.canvas]).toEqual([{ w: 800, h: 600 }, [800, 600]])
      expect(b.visible).toBeGreaterThan(a.visible + 30) // 视口盖住整个棋盘：被剔除的都回来了
      expect(b.culled).toBe(0)
      const err = await page.evaluate(() => {
        const r = (window as unknown as { __neg: { renderer: { resize(w: number, h: number): void } } }).__neg.renderer
        try {
          r.resize(0, 100)
          return 'no throw'
        } catch (e) {
          return (e as Error).message
        }
      })
      expect(err).toMatch(/正数/)
      await page.evaluate(() => (window as unknown as { __neg: { renderer: { resize(w: number, h: number): void } } }).__neg.renderer.resize(400, 300))
      await page.waitForTimeout(400)
      const c = await read()
      expect([c.viewport, c.visible]).toEqual([{ w: 400, h: 300 }, a.visible])
      await page.close()
    } finally {
      await browser.close()
      await dev.close()
    }
  })
})

describe('TileLayer 贴图（climb-peak）', () => {
  it('tileset.image 指向的纹理已上传 → 瓦片用子纹理画（不染色）、视图登记在表里、连渲染三帧场景树不增长（无贴图的 08-tilemap 由基线守住纯色回退）', async () => {
    const dev = await startDevServer(resolve(ROOT, 'games'), { logLevel: 'silent' })
    const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] })
    try {
      const page = await browser.newPage({ viewport: { width: 480, height: 270 } })
      await page.goto(demoUrl(dev.url, 'climb-peak', { deterministic: '1', bot: 'runner' }))
      await page.waitForFunction(() => (window as unknown as { __neg?: { isReady?: boolean } }).__neg?.isReady === true, null, { timeout: 120_000 })
      const tiles = await page.evaluate(() => {
        const h = window as unknown as { __neg: { stepTo(t: number): void; render(a: number): void; renderer: { nodeCount: number; tiles: { texturedTiles: number; pooled: number; views: Map<number, { pool: Array<{ visible: boolean; tint: number; texture: { width: number; frame: { width: number; x: number } } }> }> } } } }
        h.__neg.stepTo(520)
        const t = h.__neg.renderer.tiles
        // 连续渲染三帧：场景树不增长（曾每次 sync 都新建一个瓦片容器 + 几百个精灵，旧的永远留着 —— 单帧截图看不出来）
        const n1 = h.__neg.renderer.nodeCount
        h.__neg.render(1)
        h.__neg.render(1)
        const grown = h.__neg.renderer.nodeCount - n1
        const shown = [...t.views.values()].flatMap((v) => v.pool).filter((s) => s.visible && s.tint !== 0x334155 /* 网格线 */)
        return { textured: t.texturedTiles, pooled: t.pooled, shown: shown.length, tints: [...new Set(shown.map((s) => s.tint))], textures: new Set(shown.map((s) => s.texture)).size, layers: t.views.size, grown }
      })
      expect(tiles.layers).toBe(1) // 一个 TileLayer 实体（曾是 ~670 个每格一个的精灵实体）；视图必须登记在表里
      expect(tiles.grown).toBe(0)
      expect(tiles.textured).toBeGreaterThan(50)
      expect(tiles.tints).toEqual([0xffffff]) // 贴图瓦片不染色
      expect(tiles.textures).toBeGreaterThan(1) // 草顶 / 泥土 / 木板… 用到多张子纹理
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
      // Visual.tint / Visual.alpha：三个幽灵精灵的显示对象带着逐实体的着色与透明度（曾只能换 key / 缩放凑）
      const ghosts = await page.evaluate(() => {
        const h = window as unknown as { __neg: { renderer: { views: Map<number, { display: { alpha: number; tint: number } }> } } }
        return [...h.__neg.renderer.views.values()].filter((v) => v.display.alpha !== 1).map((v) => [v.display.alpha, v.display.tint])
      })
      expect(ghosts.length).toBeGreaterThanOrEqual(3)
      for (const g of ghosts) expect(g).toEqual([0.5, 0xff0000])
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
      expect(a.views, '每个发射器一个粒子视图（3 个预设 + 1 个自定义配置）').toBe(4)
      expect(a.children, `世界层子节点有界（4 发射器 + 4 发射器点 + 4 粒子视图；实际 ${a.children}）`).toBeLessThan(20)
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

describe('位图字体：中文字模 / BMFont 图集 / 画布适配（13-render、15-assets、00-smoke）', () => {
  type GlyphSprite = { visible: boolean; x: number; y: number; tint: number; scale: { x: number }; texture: { width: number; height: number; baseTexture: { scaleMode: number } } }
  type BitmapView = { text: string; shown: number; display: { children: GlyphSprite[] } }
  const readBitmap = (page: import('playwright').Page, text: string) =>
    page.evaluate((want) => {
      const h = window as unknown as { __neg: { renderer: { views: Map<number, { bitmap?: BitmapView }> } } }
      const v = [...h.__neg.renderer.views.values()].find((x) => x.bitmap?.text === want)?.bitmap
      if (!v) return null
      const shown = v.display.children.filter((s) => s.visible)
      return { shown: v.shown, sprites: shown.length, sizes: [...new Set(shown.map((s) => `${s.texture.width}x${s.texture.height}`))], nearest: shown.every((s) => s.texture.baseTexture.scaleMode === 0), xs: shown.map((s) => Math.round(s.x)), tints: [...new Set(shown.map((s) => s.tint))] }
    }, text)
  const open = async (dev: DevServer, browser: Browser, id: string, query = '') => {
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } })
    await page.goto(demoUrl(dev.url, id) + query)
    await page.waitForFunction(() => (window as unknown as { __neg?: { isReady?: boolean } }).__neg?.isReady === true, null, { timeout: 120_000 })
    return page
  }

  it('中文：data/fonts.yaml 的 zh12 → 每个字形一张 12×12 最近邻纹理（"渲染" / "精灵 N"），运行时不依赖系统字体', async () => {
    const dev = await startDevServer(resolve(ROOT, 'demos'), { logLevel: 'silent' })
    const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] })
    try {
      const page = await open(dev, browser, '13-render')
      await page.waitForTimeout(500)
      const title = await readBitmap(page, '渲染')
      expect(title).not.toBeNull()
      expect([title!.sprites, title!.sizes, title!.nearest, title!.tints]).toEqual([2, ['12x12'], true, [0xfbbf24]])
      expect(title!.xs[1]! - title!.xs[0]!, '第二个字在 13 字模像素之后（12 + 间距 1）× scale 2').toBe(26)
      const label = await page.evaluate(() => {
        const h = window as unknown as { __neg: { renderer: { views: Map<number, { bitmap?: BitmapView }> } } }
        const v = [...h.__neg.renderer.views.values()].find((x) => x.bitmap?.text.startsWith('精灵 '))?.bitmap
        return v ? { text: v.text, sizes: [...new Set(v.display.children.filter((s) => s.visible).map((s) => `${s.texture.width}x${s.texture.height}`))] } : null
      })
      expect(label).not.toBeNull()
      expect(label!.sizes).toEqual(['12x12']) // 数字也来自 zh12（烘焙时包含 0–9）
    } finally {
      await browser.close()
      await dev.close()
    }
  })

  it('BMFont：15-assets 的 tiny12（neg font import → assets/tiny12.png）→ 图集子纹理 + 笔尖偏移', async () => {
    const dev = await startDevServer(resolve(ROOT, 'demos'), { logLevel: 'silent' })
    const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] })
    try {
      const page = await open(dev, browser, '15-assets')
      await page.waitForTimeout(500)
      const t = await readBitmap(page, 'A中')
      expect(t).not.toBeNull()
      expect([t!.sprites, t!.sizes, t!.nearest, t!.xs], '两个字形各 12×12；第二个在 xadv 13 × scale 3 = 39 之后').toEqual([2, ['12x12'], true, [0, 39]])
      const warns = await page.evaluate(() => (window as unknown as { __negWarns?: string[] }).__negWarns ?? [])
      expect(warns).toEqual([])
    } finally {
      await browser.close()
      await dev.close()
    }
  })

  it('画布适配：窄视口按比例缩小（渲染分辨率不变）；?fit=1 放大到填满；?fit=0 固定像素', async () => {
    const dev = await startDevServer(resolve(ROOT, 'demos'), { logLevel: 'silent' })
    const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] })
    const size = (page: import('playwright').Page) => page.evaluate(() => { const c = document.getElementById('game') as HTMLCanvasElement; return { css: c.clientWidth, cssH: c.clientHeight, w: c.width, h: c.height, fit: c.dataset['fit'] } })
    try {
      const narrow = await browser.newPage({ viewport: { width: 300, height: 700 } })
      await narrow.goto(demoUrl(dev.url, '00-smoke'))
      await narrow.waitForFunction(() => (window as unknown as { __neg?: { isReady?: boolean } }).__neg?.isReady === true, null, { timeout: 120_000 })
      const a = await size(narrow)
      expect([a.w, a.h, a.fit], '渲染分辨率始终是 viewSize').toEqual([400, 300, 'down'])
      expect(a.css, '列宽 < 400 → 画布按比例缩小').toBeLessThan(400)
      expect(Math.abs(a.cssH! - a.css! * 0.75), '保持 4:3').toBeLessThan(2)
      const wide = await open(dev, browser, '00-smoke')
      const b = await size(wide)
      expect([b.css, b.cssH], '宽视口不放大（down 只缩小）').toEqual([400, 300])
      const fit = await open(dev, browser, '00-smoke', '?fit=1')
      const c = await size(fit)
      expect([c.fit, c.css! > 400, c.w], '?fit=1：放大到填满可用区域（分辨率不变）').toEqual(['both', true, 400])
      await fit.setViewportSize({ width: 320, height: 700 })
      // ResizeObserver / resize 异步：等到画布真的缩下来（软件光栅化下 200 ms 不够）
      await fit.waitForFunction(() => (document.getElementById('game') as HTMLCanvasElement).clientWidth < 400, null, { timeout: 10_000 })
      const c2 = await size(fit)
      expect([c2.css! < 400, c2.w, c2.fit], 'resize 后重算：CSS 缩小、分辨率与模式不变').toEqual([true, 400, 'both'])
      const off = await open(dev, browser, '00-smoke', '?fit=0')
      await off.setViewportSize({ width: 300, height: 700 })
      await off.waitForTimeout(400)
      const d = await size(off)
      expect([d.fit, d.css, d.cssH], '?fit=0：固定像素，窄视口也不缩').toEqual(['off', 400, 300])
    } finally {
      await browser.close()
      await dev.close()
    }
  })
})

describe('直播页面：脚手架游戏的声音（sample-game）', () => {
  it('浏览器里 sink 换成了平台的 WebAudio：按空格 → pickup 真的出声（played ≥ 1、audioPlayed 计数）；HUD 显示的是世界里的计数', async () => {
    // 脚手架曾只把样本注册进 WebAudio、没调 setAudioBridge：世界一直在对 SilentAudio 说话，页面全是哑的（sample-game 第一次被人试玩才发现）
    const dev = await startDevServer(resolve(ROOT, 'games'), { logLevel: 'silent' })
    const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] })
    try {
      const page = await browser.newPage({ viewport: { width: 1100, height: 900 } })
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
      await page.goto(demoUrl(dev.url, 'sample-game'))
      await page.waitForFunction(() => (window as unknown as { __neg?: { isReady?: boolean } }).__neg?.isReady === true, null, { timeout: 120_000 })
      await page.waitForTimeout(500)
      type SinkInfo = { isWebAudio: boolean; ready: boolean; played: number; audioPlayed: number }
      const read = (): Promise<SinkInfo> =>
        // 读 _audio 私有键（audioSinkOf 读的就是它；page.evaluate 里不能动态 import，直接看结构）
        page.evaluate(() => {
          const h = window as unknown as { __neg: { world: { blackboard: Map<string, unknown> } } }
          const sink = (h.__neg.world.blackboard.get('_audio') as { sink: { unlock?: () => Promise<boolean>; ready?: boolean; played?: number } }).sink
          return { isWebAudio: typeof sink.unlock === 'function', ready: sink.ready === true, played: sink.played ?? -1, audioPlayed: Number(h.__neg.world.blackboard.get('audioPlayed')) }
        })
      const before = await read()
      expect(before.isWebAudio, 'sink 是平台的 WebAudio，不是 setup 里的 SilentAudio').toBe(true)
      expect(before.played).toBe(0)
      await page.keyboard.press('Space') // 首次按键：解锁音频上下文（这一下的 sfx 可能赶上、也可能赶不上）
      await page.waitForTimeout(400)
      await page.keyboard.press('Space')
      await page.waitForTimeout(400)
      await page.keyboard.press('Space')
      await page.waitForFunction(() => {
        const h = window as unknown as { __neg: { world: { blackboard: Map<string, unknown> } } }
        return Number(h.__neg.world.blackboard.get('audioPlayed')) >= 2
      }, null, { timeout: 10_000 })
      const after = await read()
      expect(after.ready, '上下文已解锁').toBe(true)
      expect(after.played, 'WebAudio 真的建了音源').toBeGreaterThanOrEqual(1)
      expect(after.audioPlayed).toBeGreaterThanOrEqual(2)
      expect(errors).toEqual([])
    } finally {
      await browser.close()
      await dev.close()
    }
  })
})

describe('UI 套件（05-ui）：九宫格改尺寸不重建、滚动列表被视口裁剪、拖动真的滚（真实 Chromium）', () => {
  it('kitPill 的显示对象是同一个且 width 跟着 UiRect 变、rebuilds 不涨；列表里的行有 mask、面板没有；鼠标拖列表 → offset 变', async () => {
    const dev = await startDevServer(resolve(ROOT, 'demos'), { logLevel: 'silent' })
    const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] })
    try {
      const page = await browser.newPage({ viewport: { width: 1200, height: 900 } })
      const errors: string[] = []
      const logs: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => logs.push(`${m.type()}: ${m.text()}`))
      await page.goto(demoUrl(dev.url, '05-ui'))
      await page.waitForFunction(() => (window as unknown as { __neg?: { isReady?: boolean } }).__neg?.isReady === true, null, { timeout: 120_000 })
      await page.waitForTimeout(400)
      type Probe = { rebuilds: number; pillWidth: number; pillMarker: boolean; masked: number; unmasked: number; textureOk: boolean }
      const probe = (): Promise<Probe> =>
        page.evaluate(() => {
          const h = window as unknown as { __neg: { renderer: { rebuilds: number; views: Map<number, { spec: { type: string }; display: { width: number; mask: unknown; __kitMarker?: boolean; texture?: { width: number } } }> } } }
          let pillWidth = 0
          let masked = 0
          let unmasked = 0
          let textureOk = false
          for (const v of h.__neg.renderer.views.values()) {
            if (v.display.mask !== null && v.display.mask !== undefined) masked++
            else unmasked++
            if (v.spec.type === 'nineSlice') {
              v.display.__kitMarker = true
              pillWidth = v.display.width
              textureOk = (v.display.texture?.width ?? 0) === 24
            }
          }
          return { rebuilds: h.__neg.renderer.rebuilds, pillWidth, pillMarker: [...h.__neg.renderer.views.values()].some((v) => v.display.__kitMarker === true), masked, unmasked, textureOk }
        })
      const a = await probe()
      expect(a.textureOk, `九宫格用的是 24×24 的 pill9 纹理（不是品红占位）；pill ${JSON.stringify(a)}；console ${JSON.stringify(logs.slice(0, 6))}`).toBe(true)
      await page.waitForTimeout(700) // pillUi.w 每 tick 按正弦变 → width 必然变过
      const b = await probe()
      expect(b.pillMarker, '九宫格视图还是同一个显示对象').toBe(true)
      expect(b.rebuilds - a.rebuilds, '改 UiRect 尺寸不重建视图').toBe(0)
      expect(b.pillWidth, 'width 跟着 UiRect（+ 留白）变').not.toBe(a.pillWidth)
      expect(b.masked, '滚动列表里的行 / 标签 / 按钮都被视口裁剪').toBeGreaterThan(10)
      expect(b.unmasked, '视口外的控件没有 mask').toBeGreaterThan(5)
      // 鼠标拖列表：设计坐标 (400,130) 在第 1 行上；向上拖 60 px
      const box = (await (await page.$('#game'))!.boundingBox())!
      const k = box.width / 560
      const scrollOf = (): Promise<number> => page.evaluate(() => Number((window as unknown as { __neg: { world: { blackboard: Map<string, unknown> } } }).__neg.world.blackboard.get('scroll')))
      expect(await scrollOf()).toBe(0)
      await page.mouse.move(box.x + 400 * k, box.y + 130 * k)
      await page.mouse.down()
      await page.mouse.move(box.x + 400 * k, box.y + 110 * k, { steps: 4 })
      await page.mouse.move(box.x + 400 * k, box.y + 70 * k, { steps: 6 })
      await page.mouse.up()
      await page.waitForTimeout(200)
      expect(await scrollOf(), '拖动真的滚了（offset ≥ 40）').toBeGreaterThanOrEqual(40)
      // 用遮罩的视图全部销毁后（相当于离开列表页）：裁剪遮罩不能变成一块白布留在画面上
      // （Pixi 在引用计数归零时把 mask 的 renderable 翻回 true；cube-hop 从列表回到关卡就被整块列表视口大小的白矩形盖住）
      await page.evaluate(() => {
        const h = window as unknown as { __neg: { world: { query: (a: unknown, fn: (id: number, t: { value: string }) => void) => void; despawn: (id: number) => void } } }
        const ids: number[] = []
        h.__neg.world.query({ name: 'Tag' }, (id, t) => {
          if (t.value === 'kitRow' || t.value === 'kitScroll') ids.push(id)
        })
        for (const id of ids) h.__neg.world.despawn(id)
      })
      await page.waitForTimeout(500)
      const strayMasks = await page.evaluate(() => {
        const h = window as unknown as { __neg: { renderer: { app: { stage: { children: Array<{ children: Array<{ zIndex: number; visible: boolean; constructor: { name: string } }> }> } } } } }
        let n = 0
        for (const layer of h.__neg.renderer.app.stage.children) for (const c of layer.children) if (c.zIndex < 0 && c.visible && c.constructor.name.startsWith('_Graphics')) n++
        return n
      })
      expect(strayMasks, '遮罩 Graphics 永远不可见（visible = false），用它的视图没了也不会画成白块').toBe(0)
      expect(errors).toEqual([])
      await page.close()
    } finally {
      await browser.close()
      await dev.close()
    }
  })
})
