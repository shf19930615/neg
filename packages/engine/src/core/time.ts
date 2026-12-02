/**
 * @neg/engine/core/time —— 固定步长时间。逻辑只知道 tick；累加器把渲染帧时间转成"本帧该走几步"。
 */

export const FIXED_DT = 1 / 60

const EPS = 1e-9

export function tickToSec(ticks: number): number {
  return ticks * FIXED_DT
}

export function secToTick(sec: number): number {
  return Math.round(sec / FIXED_DT)
}

/**
 * 固定步长累加器：push(帧 dt) → 本帧应执行的步数（0..maxCatchUp）。
 * 单帧 dt 上限 0.25s；追帧超过上限则丢弃剩余累加（卡顿后不"快进"）。
 * alpha = 累加余量 / fixedDt，供渲染插值。
 */
export class Accumulator {
  private acc = 0

  constructor(
    readonly fixedDt: number = FIXED_DT,
    readonly maxCatchUp = 5,
  ) {}

  push(dt: number): number {
    this.acc += Math.min(Math.max(dt, 0), 0.25)
    let steps = 0
    // epsilon：16.67ms 的帧在浮点里可能比 1/60 小 1e-9，不应因此少走一步
    while (this.acc + EPS >= this.fixedDt && steps < this.maxCatchUp) {
      this.acc -= this.fixedDt
      steps++
    }
    if (steps === this.maxCatchUp && this.acc + EPS >= this.fixedDt) this.acc = 0
    if (this.acc < 0) this.acc = 0
    return steps
  }

  /** 渲染插值系数 ∈ [0, 1)。 */
  get alpha(): number {
    return this.acc / this.fixedDt
  }

  reset(): void {
    this.acc = 0
  }
}
