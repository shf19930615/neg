/**
 * Tween（纯逻辑，不进哈希；放 blackboard 私有键）：31 种缓动、to / sequence / parallel、repeat / yoyo、delay、kill / pause / resume。
 */

export const linear = (t: number): number => t

function poly(n: number, out: boolean, inout: boolean): (t: number) => number {
  return (t) => {
    if (inout) return t < 0.5 ? out ? Math.pow(2 * t, n) / 2 : Math.pow(2 * t, -n) / 2 : out ? 1 - Math.pow(2 - 2 * t, n) / 2 : 1 - Math.pow(2 - 2 * t, -n) / 2
    return out ? 1 - Math.pow(1 - t, n) : Math.pow(t, n)
  }
}

const sineIn = (t: number): number => 1 - Math.cos((t * Math.PI) / 2)
const sineOut = (t: number): number => Math.sin((t * Math.PI) / 2)
const sineInOut = (t: number): number => -(Math.cos(Math.PI * t) - 1) / 2
const expoIn = (t: number): number => (t <= 0 ? 0 : Math.pow(2, 10 * t - 10))
const expoOut = (t: number): number => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t))
const expoInOut = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? Math.pow(2, 20 * t - 10) / 2 : (2 - Math.pow(2, -20 * t + 10)) / 2)
const circIn = (t: number): number => 1 - Math.sqrt(1 - Math.pow(t, 2))
const circOut = (t: number): number => Math.sqrt(1 - Math.pow(t - 1, 2))
const circInOut = (t: number): number => (t < 0.5 ? (1 - Math.sqrt(1 - Math.pow(2 * t, 2))) / 2 : (Math.sqrt(1 - Math.pow(-2 * t + 2, 2)) + 1) / 2)
const backIn = (t: number): number => 2.70158 * t * t * t - 1.70158 * t * t
const backOut = (t: number): number => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2)
const backInOut = (t: number): number => {
  const c = 1.70158 * 1.525
  return t < 0.5 ? (Math.pow(2 * t, 2) * ((c + 1) * 2 * t - c)) / 2 : (Math.pow(2 * t - 2, 2) * ((c + 1) * (t * 2 - 2) + c) + 2) / 2
}
const elasticIn = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : -Math.pow(2, 10 * t - 10) * Math.sin((t * 10 - 10.75) * ((2 * Math.PI) / 3)))
const elasticOut = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1)
const elasticInOut = (t: number): number => {
  const c = (2 * Math.PI) / 4.5
  return t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? -(Math.pow(2, 20 * t - 10) * Math.sin((20 * t - 11.125) * c)) / 2 : (Math.pow(2, -20 * t + 10) * Math.sin((20 * t - 11.125) * c)) / 2 + 1
}
const bounceOut = (t: number): number => {
  const n = 7.5625
  const d = 2.75
  if (t < 1 / d) return n * t * t
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375
  return n * (t -= 2.625 / d) * t + 0.984375
}
const bounceIn = (t: number): number => 1 - bounceOut(1 - t)
const bounceInOut = (t: number): number => (t < 0.5 ? (1 - bounceOut(1 - 2 * t)) / 2 : (1 + bounceOut(2 * t - 1)) / 2)

export const easings: Record<string, (t: number) => number> = {
  linear,
  quadIn: poly(2, false, false), quadOut: poly(2, true, false), quadInOut: poly(2, true, true),
  cubicIn: poly(3, false, false), cubicOut: poly(3, true, false), cubicInOut: poly(3, true, true),
  quartIn: poly(4, false, false), quartOut: poly(4, true, false), quartInOut: poly(4, true, true),
  quintIn: poly(5, false, false), quintOut: poly(5, true, false), quintInOut: poly(5, true, true),
  sineIn, sineOut, sineInOut,
  expoIn, expoOut, expoInOut,
  circIn, circOut, circInOut,
  backIn, backOut, backInOut,
  elasticIn, elasticOut, elasticInOut,
  bounceIn, bounceOut, bounceInOut,
}

export const EASE_NAMES: string[] = Object.keys(easings)

export interface TweenSpec {
  /** 被插值的对象（数值字段） */
  target: Record<string, number>
  /** 终值（只列要变的字段） */
  to: Record<string, number>
  /** 时长（秒） */
  duration: number
  delay?: number
  /** 重复次数（0 = 不重复；Infinity = 永远） */
  repeat?: number
  yoyo?: boolean
  ease?: string
  onComplete?: () => void
}

export class Tween {
  readonly spec: TweenSpec
  private from: Record<string, number> = {}
  private started = false
  private elapsed = 0
  private done_ = false
  private paused = false
  /** 阻塞条件：返回 false 时不推进（sequence 用） */
  gate: () => boolean = () => true
  /** 完成时的管理器 tick（-1 = 未完成）；sequence 用它避免同一 tick 内接续 */
  finishedTick = -1

  constructor(spec: TweenSpec) {
    this.spec = { ease: 'linear', ...spec }
  }

  get done(): boolean {
    return this.done_
  }

  /** 已完成的遍数比例（含 delay 之前为 0） */
  get progress(): number {
    const dur = Math.max(this.spec.duration, 1e-9)
    const local = Math.max(0, this.elapsed - (this.spec.delay ?? 0))
    return Math.min(1, local / dur)
  }

  pause(): void {
    this.paused = true
  }

  resume(): void {
    this.paused = false
  }

  kill(): void {
    this.done_ = true
  }

  private capture(): void {
    for (const k of Object.keys(this.spec.to)) this.from[k] = this.spec.target[k] ?? 0
    this.started = true
  }

  private apply(t: number): void {
    const ease = easings[this.spec.ease ?? 'linear'] ?? linear
    const e = ease(Math.max(0, Math.min(1, t)))
    for (const k of Object.keys(this.spec.to)) {
      const a = this.from[k] ?? 0
      const b = this.spec.to[k] ?? a
      this.spec.target[k] = a + (b - a) * e
    }
  }

  update(dt: number): void {
    if (this.done_ || this.paused || !this.gate()) return
    this.elapsed += dt
    const delay = this.spec.delay ?? 0
    if (this.elapsed < delay) return
    if (!this.started) this.capture()
    const dur = Math.max(this.spec.duration, 1e-9)
    const local = this.elapsed - delay
    const traversals = (this.spec.repeat ?? 0) + 1 // 总遍数（repeat=0 → 1 遍）
    let cycle = Math.floor(local / dur)
    let t = (local - cycle * dur) / dur
    let finished = false
    if (cycle >= traversals) {
      cycle = traversals - 1
      t = 1
      finished = true
    }
    const reverse = this.spec.yoyo === true && cycle % 2 === 1
    this.apply(reverse ? 1 - t : t)
    if (finished) {
      this.done_ = true
      this.finishedTick = this.managerTick()
      this.spec.onComplete?.()
    }
  }

  /** 由管理器注入：当前 tick（用于 sequence 的同 tick 保护） */
  managerTick: () => number = () => 0
}

export class TweenManager {
  private readonly tweens: Tween[] = []
  private tick = 0

  get active(): number {
    return this.tweens.filter((t) => !t.done).length
  }

  to(spec: TweenSpec): Tween {
    const tw = new Tween(spec)
    tw.managerTick = () => this.tick
    this.tweens.push(tw)
    return tw
  }

  /** 顺序：前一个完成后的下一个 tick 才开始（不在同一 tick 里接续，否则会吞掉前者的 dt） */
  sequence(...tweens: Tween[]): Tween[] {
    for (let i = 1; i < tweens.length; i++) {
      const prev = tweens[i - 1]!
      const cur = tweens[i]!
      const inner = cur.gate
      cur.gate = () => inner() && prev.done && prev.finishedTick !== cur.managerTick()
    }
    return tweens
  }

  /** 并行：同时推进（默认行为，保留以便表达意图） */
  parallel(...tweens: Tween[]): Tween[] {
    return tweens
  }

  update(dt: number): void {
    this.tick++
    for (const t of this.tweens) t.update(dt)
    for (let i = this.tweens.length - 1; i >= 0; i--) if (this.tweens[i]!.done) this.tweens.splice(i, 1)
  }

  killAll(): void {
    for (const t of this.tweens) t.kill()
    this.tweens.length = 0
  }
}
