import { isIdleInput, type Axes, type ButtonName, type HoverState, type PartialInput, type PointerInput } from '@neg/engine'
import { WebAudio } from './audio'
import type { AudioBridge } from '@neg/engine'
import type { AnalyticsBridge, InputBridge, LifecycleBridge, Platform, PlatformEnv, StorageBridge } from './types'

/**
 * Web 平台：键盘 → 轴/按钮，Pointer Events（鼠标 + 触摸）→ 指针，localStorage，visibilitychange 生命周期。
 * 全部用结构化接口（WindowLike / CanvasLike）以便在 Node 里用假对象测试。
 */

export interface ListenerTarget {
  addEventListener(type: string, fn: (e: any) => void): void
  removeEventListener(type: string, fn: (e: any) => void): void
}

export interface CanvasLike extends ListenerTarget {
  getBoundingClientRect(): { left: number; top: number; width: number; height: number }
}

export interface WindowLike extends ListenerTarget {
  requestAnimationFrame(cb: (ts: number) => void): number
  cancelAnimationFrame(handle: number): void
  navigator?: { language?: string }
  devicePixelRatio?: number
  innerWidth?: number
  innerHeight?: number
  /** 单调时钟；非 DOM 环境（fallbackWindow）没有 → now() 返回 0 */
  performance?: { now(): number }
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface KeyLike {
  code: string
  preventDefault?(): void
}

export interface PointerLike {
  pointerId: number
  clientX: number
  clientY: number
  preventDefault?(): void
}

/** 键 → 轴增量 */
export const KEY_AXES: Record<string, Partial<Axes>> = {
  ArrowLeft: { x: -1 },
  KeyA: { x: -1 },
  ArrowRight: { x: 1 },
  KeyD: { x: 1 },
  ArrowUp: { y: -1 },
  KeyW: { y: -1 },
  ArrowDown: { y: 1 },
  KeyS: { y: 1 },
}

/** 键 → 按钮 */
export const KEY_BUTTONS: Record<string, ButtonName> = {
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  Space: 'a',
  Enter: 'a',
  KeyZ: 'a',
  KeyX: 'b',
  KeyC: 'x',
  KeyV: 'y',
  Escape: 'start',
  KeyP: 'start',
}

const MAPPED_BUTTONS = [...new Set(Object.values(KEY_BUTTONS))] as ButtonName[]

export class WebInput implements InputBridge {
  private readonly keys = new Set<string>()
  /** 自上次 sample 后新按下的键（用来识别一帧之内的 down+up） */
  private readonly freshKeys = new Set<string>()
  /** 一帧之内按下并抬起：下次采样当 1 tick 的按住（否则快速轻点会整个丢失） */
  private quickTaps = new Set<string>()
  private readonly pointers = new Map<number, PointerInput>()
  private released: PointerInput[] = []
  private offs: Array<() => void> = []
  /** 悬停位置（设计坐标）：没按下时也跟随 pointermove；离开画布 = null。hoverSeen = 自上次 sample 后变过 */
  private hover: HoverState | null = null
  private hoverSeen = false

  constructor(readonly view: { w: number; h: number }) {}

  attach(win: ListenerTarget, canvas: CanvasLike): () => void {
    const on = (t: ListenerTarget, type: string, fn: (e: any) => void): void => {
      t.addEventListener(type, fn)
      this.offs.push(() => t.removeEventListener(type, fn))
    }
    on(win, 'keydown', (e: KeyLike) => this.keyDown(e))
    on(win, 'keyup', (e: KeyLike) => this.keyUp(e))
    on(win, 'blur', () => this.releaseAll())
    on(canvas, 'pointerdown', (e: PointerLike) => this.pointerDown(e, canvas))
    on(canvas, 'pointermove', (e: PointerLike) => this.pointerMove(e, canvas))
    on(canvas, 'pointerup', (e: PointerLike) => this.pointerUp(e, canvas))
    on(canvas, 'pointercancel', (e: PointerLike) => this.pointerUp(e, canvas))
    on(canvas, 'pointerleave', () => {
      this.hover = null
      this.hoverSeen = true
    })
    return () => {
      for (const off of this.offs) off()
      this.offs = []
    }
  }

  keyDown(e: KeyLike): void {
    if (KEY_AXES[e.code] || KEY_BUTTONS[e.code]) {
      this.keys.add(e.code)
      this.freshKeys.add(e.code)
      e.preventDefault?.()
    }
  }

  keyUp(e: KeyLike): void {
    this.keys.delete(e.code)
    if (this.freshKeys.delete(e.code)) this.quickTaps.add(e.code)
  }

  /** canvas 物理坐标 → 设计坐标 */
  toDesign(e: PointerLike, canvas: CanvasLike): { x: number; y: number } {
    const r = canvas.getBoundingClientRect()
    const sx = r.width > 0 ? this.view.w / r.width : 1
    const sy = r.height > 0 ? this.view.h / r.height : 1
    return { x: (e.clientX - r.left) * sx, y: (e.clientY - r.top) * sy }
  }

  pointerDown(e: PointerLike, canvas: CanvasLike): void {
    e.preventDefault?.()
    const p = this.toDesign(e, canvas)
    this.hover = p
    this.hoverSeen = true
    this.pointers.set(e.pointerId, { id: e.pointerId, x: p.x, y: p.y, down: true })
  }

  /** 曾只更新"已按下"的指针：没有按下的鼠标位置拿不到 → 俯视射击的"鼠标瞄准"没有 L0 输入源（T3 swarm-arena） */
  pointerMove(e: PointerLike, canvas: CanvasLike): void {
    const p = this.toDesign(e, canvas)
    this.hover = p
    this.hoverSeen = true
    const cur = this.pointers.get(e.pointerId)
    if (!cur) return
    cur.x = p.x
    cur.y = p.y
  }

  pointerUp(e: PointerLike, canvas: CanvasLike): void {
    const cur = this.pointers.get(e.pointerId)
    if (!cur) return
    const p = this.toDesign(e, canvas)
    this.released.push({ id: e.pointerId, x: p.x, y: p.y, down: false })
    this.pointers.delete(e.pointerId)
  }

  /** 每个逻辑 tick 调一次：返回完整按住态（含 false）与指针集合。 */
  sample(): PartialInput {
    const axes: Axes = { x: 0, y: 0 }
    const buttons: Partial<Record<ButtonName, boolean>> = {}
    for (const b of MAPPED_BUTTONS) buttons[b] = false
    for (const code of new Set([...this.keys, ...this.quickTaps])) {
      const ax = KEY_AXES[code]
      if (ax) {
        axes.x += ax.x ?? 0
        axes.y += ax.y ?? 0
      }
      const b = KEY_BUTTONS[code]
      if (b) buttons[b] = true
    }
    axes.x = Math.max(-1, Math.min(1, axes.x))
    axes.y = Math.max(-1, Math.min(1, axes.y))
    const pointers = [...this.pointers.values(), ...this.released].map((p) => ({ ...p }))
    this.released = []
    this.freshKeys.clear()
    this.quickTaps = new Set()
    // 悬停位置只在变过时带上（省略 = 保持上一 tick）；离开画布 = null
    const mouse = this.hoverSeen ? (this.hover ? { x: this.hover.x, y: this.hover.y } : null) : undefined
    this.hoverSeen = false
    return mouse === undefined ? { axes, buttons, pointers } : { axes, buttons, pointers, mouse }
  }

  releaseAll(): void {
    this.keys.clear()
    for (const p of this.pointers.values()) this.released.push({ ...p, down: false })
    this.pointers.clear()
  }

  /** 测试 / 调试：是否没有任何按住 */
  get idle(): boolean {
    return isIdleInput(this.sample())
  }
}

export class WebStorage implements StorageBridge {
  constructor(
    private readonly storage: StorageLike,
    private readonly prefix = 'neg:',
  ) {}

  get(key: string): string | null {
    try {
      return this.storage.getItem(this.prefix + key)
    } catch {
      return null
    }
  }

  set(key: string, value: string): void {
    try {
      this.storage.setItem(this.prefix + key, value)
    } catch {
      /* 配额 / 隐私模式：静默 */
    }
  }

  remove(key: string): void {
    try {
      this.storage.removeItem(this.prefix + key)
    } catch {
      /* ignore */
    }
  }
}

export const silentAudio: AudioBridge = {
  play() {},
  bgm() {},
  setVolume() {},
  mute() {},
}

export interface WebPlatformOptions {
  win?: WindowLike
  doc?: ListenerTarget
  storage?: StorageLike
  /** 音频上下文工厂（测试注入假上下文）；默认浏览器 AudioContext */
  audioContext?: () => import('./audio').AudioContextLike
}

export class WebPlatform implements Platform {
  readonly env: PlatformEnv
  readonly input: WebInput
  readonly storage: WebStorage
  readonly audio: WebAudio
  readonly analytics: AnalyticsBridge = { event: (name, params) => console.debug('[analytics]', name, params ?? {}) }
  readonly lifecycle: LifecycleBridge
  readonly viewSize: { w: number; h: number }
  readonly detach: () => void
  private readonly win: WindowLike

  constructor(canvas: CanvasLike, view: { w: number; h: number }, opts: WebPlatformOptions = {}) {
    const win = opts.win ?? (typeof window !== 'undefined' ? (window as unknown as WindowLike) : fallbackWindow())
    const doc = opts.doc ?? (typeof document !== 'undefined' ? (document as unknown as ListenerTarget) : { addEventListener() {}, removeEventListener() {} })
    this.win = win
    this.viewSize = view
    this.env = {
      target: 'web',
      language: win.navigator?.language ?? 'en',
      pixelRatio: win.devicePixelRatio ?? 1,
      screen: { w: win.innerWidth ?? view.w, h: win.innerHeight ?? view.h },
      safeArea: null,
    }
    this.input = new WebInput(view)
    this.detach = this.input.attach(win, canvas)
    this.audio = new WebAudio(opts.audioContext ? { context: opts.audioContext } : {})
    // autoplay 策略：第一次按键 / 按下指针时解锁音频上下文
    const unlock = (): void => {
      void this.audio.unlock()
      win.removeEventListener('keydown', unlock)
      canvas.removeEventListener('pointerdown', unlock)
    }
    win.addEventListener('keydown', unlock)
    canvas.addEventListener('pointerdown', unlock)
    this.storage = new WebStorage(opts.storage ?? (typeof localStorage !== 'undefined' ? localStorage : memoryStorage()))
    const hide: Array<() => void> = []
    const show: Array<() => void> = []
    const onVis = (): void => {
      if (typeof document !== 'undefined' && document.hidden) for (const cb of hide) cb()
      else for (const cb of show) cb()
    }
    doc.addEventListener('visibilitychange', onVis)
    this.lifecycle = {
      onHide: (cb) => hide.push(cb),
      onShow: (cb) => show.push(cb),
    }
  }

  requestAnimationFrame(cb: (ts: number) => void): number {
    return this.win.requestAnimationFrame(cb)
  }

  cancelAnimationFrame(handle: number): void {
    this.win.cancelAnimationFrame(handle)
  }

  now(): number {
    return this.win.performance?.now() ?? 0
  }

  destroy(): void {
    this.detach()
  }
}

function fallbackWindow(): WindowLike {
  let n = 0
  const queue = new Map<number, (ts: number) => void>()
  return {
    addEventListener() {},
    removeEventListener() {},
    requestAnimationFrame: (cb) => {
      queue.set(++n, cb)
      return n
    },
    cancelAnimationFrame: (h) => {
      queue.delete(h)
    },
  }
}

function memoryStorage(): StorageLike {
  const m = new Map<string, string>()
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  }
}
