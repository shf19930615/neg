import { Accumulator, FIXED_DT } from '@neg/engine'
import type { Platform } from './types'

/**
 * 固定步长循环：rAF 时间戳 → Accumulator → 本帧步数 + 插值 alpha。
 * 帧时间来自平台（不是 performance.now），逻辑永远只走 world.tick。
 */
export class FixedStepLoop {
  private raf = 0
  private last: number | null = null
  private _running = false
  readonly acc: Accumulator

  constructor(
    private readonly platform: Platform,
    private readonly onFrame: (steps: number, alpha: number, dt: number) => void,
    fixedDt = FIXED_DT,
    maxCatchUp = 5,
  ) {
    this.acc = new Accumulator(fixedDt, maxCatchUp)
  }

  get running(): boolean {
    return this._running
  }

  start(): void {
    if (this._running) return
    this._running = true
    this.last = null
    this.acc.reset()
    this.raf = this.platform.requestAnimationFrame(this.frame)
  }

  stop(): void {
    if (!this._running) return
    this._running = false
    this.platform.cancelAnimationFrame(this.raf)
  }

  private frame = (ts: number): void => {
    if (!this._running) return
    // 首帧 dt=0；不能用 last 的真值判断 —— rAF 时间戳为 0 是合法的
    const dt = this.last === null ? 0 : (ts - this.last) / 1000
    this.last = ts
    const steps = this.acc.push(dt)
    this.onFrame(steps, this.acc.alpha, dt)
    if (this._running) this.raf = this.platform.requestAnimationFrame(this.frame)
  }
}
