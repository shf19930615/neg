import { FixedStepLoop, WebInput, WebPlatform, WebStorage, startGame, type Game } from '@neg/platform'
import { PixiRenderer, TextureStore, type RenderStats, type TilePalette, type VisualRegistry } from '@neg/render-pixi'
import type { DemoDef } from '@neg/core-api'
import type { World } from '@neg/engine'
import { renderApiPanel, type ApiInfo } from './panel'
import { renderHud, type HudRow } from './hud'
import { renderGuide } from './guide'

/**
 * demo 浏览器壳：canvas + 验收指南（应看到 / 试一试 / 页面内跑 probes）+ HUD + "API 覆盖"面板 + startGame + window.__neg 调试句柄 + yaml 热重载。
 * 契约（neg screenshot 依赖）：<canvas id="game">、window.__neg.isReady、window.__neg.stepTo(tick)。
 * URL 参数：deterministic=1（不启动循环，供截图）、seed=、bot=、stress=<n>（负载倍率 → world.data stress，neg stress 用）。
 */

export interface ShellOptions {
  data?: Record<string, unknown>
  hud?: (world: World, game: Game, stats: RenderStats) => HudRow[]
  api?: ApiInfo
  /** 额外注册的纹理（sprite 视觉用） */
  textures?: TextureStore
  /** 瓦片调色板（TileLayer 实体） */
  tiles?: TilePalette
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
}

declare global {
  interface Window {
    __neg?: Game & { isReady: boolean; version: string; stats?: () => RenderStats; renderer?: PixiRenderer }
  }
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
  canvas.style.width = `${viewSize.w}px`
  canvas.style.height = `${viewSize.h}px`

  const platform = new WebPlatform(canvas, viewSize)
  const textures = opts.textures ?? new TextureStore()
  const renderer = new PixiRenderer({ visuals: view, width: viewSize.w, height: viewSize.h, background: demo.background, enableFx: !deterministic, textures, tiles: opts.tiles })
  const bot = botKey ? (demo.bots?.[botKey] ?? null) : null
  const game: Game = startGame({ platform, scene: demo.scene, renderer, canvas, data: stressLevel > 0 ? { ...opts.data, stress: stressLevel } : opts.data, seed, bot, deterministic })

  // stats()：neg screenshot 的绘制预算检查读它（Pixi 实测 batches / visible）
  // renderer 也挂在句柄上：页面内调试 / 健康检查可读场景树
  const handle: Window['__neg'] = Object.assign(game, { isReady: false, version: '0.1.0', stats: () => renderer.stats(), renderer })
  window.__neg = handle
  void game.ready.then(() => {
    handle.isReady = true
    document.title = `${demo.id} ✓ ${demo.title}`
  })

  if (opts.api) renderApiPanel(document.getElementById('api'), opts.api)
  // 验收指南：应看到 / 试一试 / 一键运行 demo.probes（页面自证功能正常）
  renderGuide(document.getElementById('guide'), demo, { data: opts.data ?? {}, components: demo.components ?? [] })

  const hudEl = document.getElementById('hud')
  // HUD 用独立的 FixedStepLoop 节流（每渲染帧一次，但不进模拟）
  const hudLoop = new FixedStepLoop(platform, () => {
    if (!opts.hud || !hudEl) return
    renderHud(hudEl, [
      ['tick', game.world.tick],
      ['hash', game.world.hash().slice(0, 8)],
      ['frames', game.frames],
      ['driven by', bot ? `bot ${botKey}` : '你：键盘 / 鼠标'],
      ...(stressLevel > 0 ? [(['stress', `×${stressLevel}`] as HudRow)] : []),
      ['keys', 'a=空格/Z/Enter · b=X · x=C · y=V · start=Esc/P · 方向=WASD/箭头'],
      ['batches', renderer.stats().batches],
      ...opts.hud(game.world, game, renderer.stats()),
    ])
  })
  if (opts.hud && hudEl) void game.ready.then(() => hudLoop.start())

  import.meta.hot?.on('neg:content', (payload: { key: string; value: unknown }) => {
    game.reloadKey(payload.key, payload.value)
    console.info('[neg:content] reloaded', payload.key)
  })
  import.meta.hot?.on('neg:content-error', (payload: { key: string; message: string }) => {
    console.error('[neg:content] invalid (old data kept):', payload.message)
  })

  const restart = (): void => {
    location.reload()
  }
  return { demo, game, platform, input: platform.input, storage: platform.storage, renderer, textures, canvas, hudLoop, restart }
}
