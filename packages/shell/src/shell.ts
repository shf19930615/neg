import { FixedStepLoop, WebInput, WebPlatform, WebStorage, startGame, type Game } from '@neg/platform'
import { PixiRenderer, TextureStore, type RenderStats, type TilePalette, type VisualRegistry } from '@neg/render-pixi'
import type { DemoDef } from '@neg/core-api'
import type { BitmapFont, World } from '@neg/engine'
import { renderApiPanel, type ApiInfo } from './panel'
import { renderHud, type HudRow } from './hud'
import { renderGuide } from './guide'

/**
 * demo 浏览器壳：canvas + 验收指南（应看到 / 试一试 / 页面内跑 probes）+ HUD + "API 覆盖"面板 + startGame + window.__neg 调试句柄 + yaml 热重载。
 * 契约（neg screenshot 依赖）：<canvas id="game">、window.__neg.isReady、window.__neg.stepTo(tick)。
 * URL 参数：deterministic=1（不启动循环，供截图）、seed=、bot=、stress=<n>（负载倍率 → world.data stress，neg stress 用）。
 * 页面节点（都可以没有；没有就不画那一块）：<canvas id="game">、#guide / #hud / #api（一般在 <aside> 里）。
 */

export interface ShellOptions {
  data?: Record<string, unknown>
  hud?: (world: World, game: Game, stats: RenderStats) => HudRow[]
  api?: ApiInfo
  /** 额外注册的纹理（sprite 视觉用） */
  textures?: TextureStore
  /** 瓦片调色板（TileLayer 实体） */
  tiles?: TilePalette
  /** 首帧渲染之前执行（renderer.init 之后）：在这里上传 forge 像素纹理，首帧不会是品红占位 */
  beforeFirstFrame?: (world: World) => void
  /**
   * 页面异步就绪（ready 之后）：fetch assets/ 换入文件纹理这类事放在这里 —— `window.__neg.isReady` 会等它完成。
   * 曾不等：截图工具看到 isReady 就 stepTo，而文件 fetch 是否已经换入取决于机器快慢 → 同一张基线一天是占位符、一天是美术稿（15-assets）
   */
  settle?: () => Promise<void> | void
  /**
   * 每个渲染帧之后（startGame 的 onFrame）：震屏衰减、tween 驱动的表现……放这里，不必再自己开第三个 rAF 循环
   * （T3：lights-out 之外的两个游戏与 99-showcase 都为震屏各开了一个 FixedStepLoop）。
   */
  onFrame?: (ctx: { world: World; game: Game; renderer: PixiRenderer; stats: RenderStats; dt: number }) => void
  /**
   * 画布适配（CSS 尺寸，渲染分辨率始终是 viewSize）：
   *   - 'down'（默认）：视口 / 列比画布小时按比例缩小（手机竖屏、窄窗口），放大不变形 —— 纯 CSS（max-width 100%），横竖屏切换自动跟随
   *   - 'both'：小的缩、大的也放大到填满可用区域（?fit=1）：JS 在 resize / orientationchange 时按 min(可用宽/画布宽, 可用高/画布高) 重算
   *   - false：固定 viewSize 像素（?fit=0）
   * 输入坐标不受影响：WebInput 按 canvas 的 bounding rect 换算成设计坐标。
   * neg screenshot 把视口设成桌面布局的宽度（画布不缩放），所以基线与这里的适配无关
   */
  fit?: false | 'down' | 'both'
  /** 位图字体表（data/fonts.yaml → parseFontFile）：bitmapText 视图按 spec.font 取；中文走这里 */
  fonts?: Readonly<Record<string, BitmapFont>>
}

export type { HudRow, ApiInfo }

export interface Shell {
  demo: DemoDef
  game: Game
  platform: WebPlatform
  input: WebInput
  storage: WebStorage
  renderer: PixiRenderer
  textures: TextureStore
  canvas: HTMLCanvasElement
  /** HUD 节流循环（FixedStepLoop 的第二个真实用例） */
  hudLoop: FixedStepLoop
  /** 手动重启（整页重载，回到初始世界） */
  restart: () => void
  /** 当前生效的画布适配模式 */
  fit: false | 'down' | 'both'
}

/**
 * 画布 CSS 适配：'both' 时把画布放大 / 缩小到可用区域（保持比例），并在视口变化时重算。
 * 可用宽 = 画布所在列的内容宽（桌面两列布局里是 body 的第一列；手机单列布局里就是视口减 padding）；可用高 = 视口高减 padding。
 */
export function applyFit(canvas: HTMLCanvasElement, viewW: number, viewH: number, mode: false | 'down' | 'both'): () => void {
  canvas.style.maxWidth = ''
  canvas.style.width = `${viewW}px`
  canvas.style.height = `${viewH}px`
  canvas.dataset['fit'] = mode === false ? 'off' : mode
  if (mode === false) return () => {}
  if (mode === 'down') {
    // 纯 CSS：style.css 里 canvas#game[data-fit='down'] { max-width: 100%; height: auto }
    canvas.style.width = ''
    canvas.style.height = ''
    return () => {}
  }
  const parent = canvas.parentElement ?? document.body
  const relayout = (): void => {
    const availW = Math.max(1, parent.clientWidth - 0.5)
    const availH = Math.max(1, window.innerHeight - 32)
    const s = Math.min(availW / viewW, availH / viewH)
    canvas.style.width = `${Math.floor(viewW * s)}px`
    canvas.style.height = `${Math.floor(viewH * s)}px`
  }
  relayout()
  // 三种触发：窗口 resize（桌面拖窗口）、orientationchange（手机横竖屏）、父元素尺寸变化（布局换列、面板折叠）
  window.addEventListener('resize', relayout)
  window.addEventListener('orientationchange', relayout)
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(relayout)
  observer?.observe(parent)
  return () => {
    window.removeEventListener('resize', relayout)
    window.removeEventListener('orientationchange', relayout)
    observer?.disconnect()
  }
}

declare global {
  interface Window {
    __neg?: Game & { isReady: boolean; version: string; stats?: () => RenderStats; renderer?: PixiRenderer }
  }
}

/** @neg/content 的 vite 插件广播的热重载载荷（neg:content / neg:content-error） */
interface NegContentPayload {
  key: string
  project?: string
  value?: unknown
  message?: string
}

export function mountDemo(demo: DemoDef, view: VisualRegistry, opts: ShellOptions = {}): Shell {
  const params = new URLSearchParams(location.search)
  const seed = Number(params.get('seed') ?? demo.screenshot?.seed ?? 0)
  const deterministic = params.get('deterministic') === '1'
  // 直播页面默认由人操作：只有 ?bot= 显式指定才跑 bot；截图 / 确定性模式才回退到 demo.screenshot.bot
  // （曾经直播页也默认跑 screenshot.bot → 平台输入被 bot 覆盖，真人按键永远没反应）
  const botKey = params.get('bot') ?? (deterministic ? (demo.screenshot?.bot ?? null) : null)
  // 负载倍率：demo 的 setup 读 world.data.get('stress')（正整数）放大实体数；不给 = 正常负载
  const stressLevel = Math.max(0, Math.floor(Number(params.get('stress') ?? 0) || 0))
  const canvas = document.getElementById('game') as HTMLCanvasElement | null
  if (!canvas) throw new Error('demo page needs <canvas id="game">')
  const viewSize = demo.viewSize ?? { w: 800, h: 600 }
  canvas.width = viewSize.w
  canvas.height = viewSize.h
  // 画布适配：?fit=1 放大到填满 / ?fit=0 固定像素 / 默认 ShellOptions.fit（'down'：只缩小）
  const fitParam = params.get('fit')
  const fit: false | 'down' | 'both' = fitParam === '1' ? 'both' : fitParam === '0' ? false : (opts.fit ?? 'down')
  applyFit(canvas, viewSize.w, viewSize.h, fit)

  const platform = new WebPlatform(canvas, viewSize)
  const textures = opts.textures ?? new TextureStore()
  const renderer = new PixiRenderer({ visuals: view, width: viewSize.w, height: viewSize.h, background: demo.background, enableFx: !deterministic, textures, tiles: opts.tiles, fonts: opts.fonts })
  const bot = botKey ? (demo.bots?.[botKey] ?? null) : null
  const game: Game = startGame({
    platform,
    scene: demo.scene,
    renderer,
    canvas,
    data: stressLevel > 0 ? { ...opts.data, stress: stressLevel } : opts.data,
    seed,
    bot,
    deterministic,
    beforeFirstRender: opts.beforeFirstFrame,
    // 每帧表现回调：首帧（ready 里的 render(0)）不走循环，所以 onFrame 只在循环里触发
    onFrame: opts.onFrame ? (g, dt) => opts.onFrame!({ world: g.world, game: g, renderer, stats: renderer.stats(), dt }) : undefined,
  })

  // stats()：neg screenshot 的绘制预算检查读它（Pixi 实测 batches / visible）
  // renderer 也挂在句柄上：页面内调试 / 健康检查可读场景树
  const handle: Window['__neg'] = Object.assign(game, { isReady: false, version: '0.1.0', stats: () => renderer.stats(), renderer })
  window.__neg = handle
  // isReady = 首帧已渲染 + 页面异步部分（settle）已完成：截图 / 压力测试从这一刻开始观测
  const settled = game.ready.then(() => opts.settle?.())
  void settled.then(() => {
    handle.isReady = true
    document.title = `${demo.id} ✓ ${demo.title}`
  })

  if (opts.api) renderApiPanel(document.getElementById('api'), opts.api)
  // 验收指南：应看到 / 试一试 / 一键运行 demo.probes（页面自证功能正常）
  renderGuide(document.getElementById('guide'), demo, { data: opts.data ?? {}, components: demo.components ?? [] })

  const hudEl = document.getElementById('hud')
  let hashShown = '--------'
  let hashTickAt = -30
  // HUD 用独立的 FixedStepLoop 节流到 10 Hz（不进模拟）。曾每渲染帧一次：world.hash() 是 O(实体数) 的调试工具，
  // 几百实体的游戏每帧哈希 + 重建 DOM 就吃掉一半帧预算（T3 climb-peak：p50 33 ms → 修后 60 fps）
  const hudLoop = new FixedStepLoop(
    platform,
    () => {
      if (!opts.hud || !hudEl) return
      // 哈希再降频：每 30 tick 采样一次（HUD 只需要"变了没有"的观感；探针 / 回放才要精确）
      if (game.world.tick - hashTickAt >= 30 || game.world.tick < hashTickAt) {
        hashTickAt = game.world.tick
        hashShown = game.world.hash().slice(0, 8)
      }
      renderHud(hudEl, [
        ['tick', game.world.tick],
        ['hash', hashShown],
        ['frames', game.frames],
        ['driven by', bot ? `bot ${botKey}` : '你：键盘 / 鼠标'],
        ...(stressLevel > 0 ? [(['stress', `×${stressLevel}`] as HudRow)] : []),
        ['keys', 'a=空格/Z/Enter · b=X · x=C · y=V · start=Esc/P · 方向=WASD/箭头'],
        ['batches', renderer.stats().batches],
        ...opts.hud(game.world, game, renderer.stats()),
      ])
    },
    0.1,
  )
  if (opts.hud && hudEl) void game.ready.then(() => hudLoop.start())

  // 只应用本项目的数据：多个页面共享一个 dev server，别的 demo / 游戏改 yaml 也会广播（曾把别人的 tuning 灌进本页）。
  // HMR 句柄不引 vite 的类型（本包不依赖 vite）：有 vite dev server 就热重载，生产构建 / 仓库外没有 vite 时就是普通页面
  const hot = (import.meta as unknown as { hot?: { on(event: string, cb: (payload: NegContentPayload) => void): void } }).hot
  const own = (payload: NegContentPayload): boolean => payload.project === undefined || payload.project === demo.id
  hot?.on('neg:content', (payload) => {
    if (!own(payload)) return
    game.reloadKey(payload.key, payload.value)
    console.info('[neg:content] reloaded', payload.key)
  })
  hot?.on('neg:content-error', (payload) => {
    if (!own(payload)) return
    console.error('[neg:content] invalid (old data kept):', payload.message)
  })

  const restart = (): void => {
    location.reload()
  }
  return { demo, game, platform, input: platform.input, storage: platform.storage, renderer, textures, canvas, hudLoop, restart, fit }
}

/** 同一个壳，游戏视角的名字（games/ 与仓库外项目用 mountGame；不传 api 就没有"API 覆盖"面板） */
export const mountGame = mountDemo
