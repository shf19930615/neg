import type { AudioBridge, EntityId, PartialInput, Rng, SceneDef, StorageBridge, World } from '@neg/engine'

/**
 * 平台抽象层（PAL）：L0 不感知平台；浏览器 / 微信 / Steam 各实现一份。
 * 表现层（Renderer）接口也定义在这里，bootstrap 只认接口。
 */

export interface PlatformEnv {
  target: 'web' | 'wechat' | 'steam'
  language: string
  pixelRatio: number
  screen: { w: number; h: number }
  /** 物理像素安全区；平台不提供时为 null */
  safeArea: { x: number; y: number; w: number; h: number } | null
}

/** 每个 tick 采样一次：返回当前按住态 + 指针集合（整体替换）。 */
export interface InputBridge {
  sample(): PartialInput
  /** 松开全部按下的键/指针（失焦、切换场景、bot 结束时） */
  releaseAll(): void
}

export type { AudioBridge, StorageBridge } from '@neg/engine'


export interface AnalyticsBridge {
  event(name: string, params?: Record<string, unknown>): void
}

export interface LifecycleBridge {
  onHide(cb: () => void): void
  onShow(cb: () => void): void
}

export interface Renderer {
  init(canvas: HTMLCanvasElement): Promise<void> | void
  /** 每渲染帧：读 L0 状态（按 alpha 插值）→ 显示。不得回写 L0。 */
  sync(world: World, alpha: number): void
  resize(w: number, h: number): void
  destroy(): void
}

export interface Platform {
  readonly env: PlatformEnv
  readonly input: InputBridge
  readonly storage: StorageBridge
  readonly audio: AudioBridge
  readonly analytics: AnalyticsBridge
  readonly lifecycle: LifecycleBridge
  requestAnimationFrame(cb: (ts: number) => void): number
  cancelAnimationFrame(handle: number): void
  /**
   * 单调时钟（ms，与 rAF 时间戳同源）。只给表现层度量用（startGame 记录每帧主线程耗时 → neg stress）；
   * 逻辑层禁用（单一时钟：逻辑只用 world.tick；eslint no-restricted-properties 挡 performance.now）。
   */
  now(): number
  readonly viewSize: { w: number; h: number }
}

/** 浏览器侧 bot（与 @neg/core-api 的 Bot 结构一致） */
export interface BotLike {
  readonly name: string
  readonly selfTag?: string
  decide(world: World, self: EntityId | null, ctx: { rng: Rng; tick: number }): PartialInput
  reset?(ctx: { rng: Rng }): void
}

export interface GameOptions {
  platform: Platform
  scene: SceneDef
  renderer: Renderer
  canvas: HTMLCanvasElement
  data?: Record<string, unknown>
  seed?: number
  bot?: BotLike | null
  /** 不启动循环，只允许 stepTo(tick) 精确推进 —— 截图与视觉回归的基础 */
  deterministic?: boolean
  maxCatchUp?: number
  onFrame?: (game: Game, dt: number) => void   // dt = 本渲染帧的间隔（秒）：震屏衰减、tween 驱动的表现用
  /** 首帧渲染之前（renderer.init 之后、render(0) 之前）：在这里上传纹理，首帧不会是品红占位 */
  beforeFirstRender?: (world: World) => void
}

export interface PerfStatsLike {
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

export interface Game {
  readonly world: World
  readonly over: boolean
  readonly ready: Promise<void>
  readonly frames: number
  /** 固定步长循环是否在跑 */
  readonly running: boolean
  step(n?: number): void
  stepTo(tick: number): { tick: number; hash: string }
  render(alpha?: number): void
  start(): void
  stop(): void
  reload(data: Record<string, unknown>): void
  reloadKey(key: string, value: unknown): void
  data(): Record<string, unknown>
  /** 渲染帧节奏（rAF 间隔）分位数 / 掉帧（环形缓冲，表现层度量）；reset = 清空后重新采（neg stress 的测量窗口） */
  perf(): PerfStatsLike
  /**
   * 每帧主线程耗时（ms：固定步进 + 渲染器 sync，从 rAF 回调开始到结束）的同一组分位数。
   * 与 perf() 的区别：帧节奏由浏览器合成器节流（无头软件合成下任何画布都只有 30 fps），每帧成本才是引擎 / 游戏自己决定的数字。
   * over16 / over33 = 成本超过一个 60 Hz 帧 / 三个 vsync 间隔的帧数（真机上也会掉帧 / 卡顿的帧）。
   */
  work(): PerfStatsLike
  /** 清空两个缓冲（节奏 + 成本），开一个新测量窗口 */
  perfReset(): void
}
