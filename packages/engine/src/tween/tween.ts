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

/** 一个 tween 的内部状态（纯数据，JSON 可往返）：from 起点值、是否已捕获起点、已推进时间、完成 / 暂停 */
export interface TweenState {
  id: number
  from: Record<string, number>
  started: boolean
  elapsed: number
  done: boolean
  paused: boolean
  finishedTick: number
}

/**
 * TweenManager 的快照：管理器 tick + 当时活动（含已完成但本 tick 还没清掉）的 tween 状态，按创建顺序。
 * 只在**同一个 TweenManager 实例**里有意义（tween 的 spec / 目标对象 / 回调是闭包，不在这里）：world.restore() 之后
 * 调 manager.restore(snapshot) 就能回到那个时刻，不必"重建 + 逐步 update 寻址"（lights-out 的绕法）。
 */
export interface TweenSnapshot {
  tick: number
  tweens: TweenState[]
}

/**
 * 纯数据的补间轨道（标量）：可进 blackboard / 组件 → 随存档、回滚、跨会话。
 * 与 TweenManager 的 tween 不同，它没有实例状态：值完全由 (轨道, 时刻 t) 决定 —— 用 world.tick 算 t 就是确定性的，
 * save() 出去的 JSON 里只有轨道与起点 tick，load() 回来接着算，不需要回填任何对象（T11：跨存档的 tween）。
 */
export interface TweenTrack {
  from: number
  to: number
  /** 时长（秒，一遍） */
  duration: number
  delay?: number
  /** 重复次数（0 = 不重复；Infinity = 永远） */
  repeat?: number
  yoyo?: boolean
  ease?: string
}

/**
 * 时刻 t 的遍历参数：t ∈ [0, 1] 是这一遍内的进度；reverse = yoyo 的返程；finished = 全部遍数走完（含 delay）。
 * Tween.applyAt 与 sampleTween 共用这一段，保证两种补间的节奏逐位一致。
 */
function traverse(elapsed: number, dur: number, delay: number, repeat: number, yoyo: boolean): { t: number; reverse: boolean; finished: boolean } {
  const local = Math.max(0, elapsed - delay)
  const traversals = repeat + 1 // 总遍数（repeat=0 → 1 遍）
  let cycle = Math.floor(local / dur)
  let t = (local - cycle * dur) / dur
  let finished = false
  if (cycle >= traversals) {
    cycle = traversals - 1
    t = 1
    finished = true
  }
  return { t, reverse: yoyo && cycle % 2 === 1, finished }
}

/** 轨道在时刻 t（秒，从轨道起点算）的值：纯函数，同一个轨道同一个 t 永远同一个值 */
export function sampleTween(track: TweenTrack, t: number): number {
  const ease = easings[track.ease ?? 'linear'] ?? linear
  const { t: k, reverse } = traverse(Math.max(0, t), Math.max(track.duration, 1e-9), track.delay ?? 0, track.repeat ?? 0, track.yoyo === true)
  const e = ease(reverse ? 1 - k : k)
  return track.from + (track.to - track.from) * e
}

/** 轨道在时刻 t 是否已走完全部遍数（含 delay）；repeat = Infinity 永远 false */
export function tweenFinished(track: TweenTrack, t: number): boolean {
  return traverse(Math.max(0, t), Math.max(track.duration, 1e-9), track.delay ?? 0, track.repeat ?? 0, track.yoyo === true).finished
}

let tweenSeq = 0

export class Tween {
  readonly spec: TweenSpec
  /** 管理器内的编号（快照用它找回同一个 Tween 对象；不进哈希） */
  readonly id: number = ++tweenSeq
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
    if (this.applyAt()) {
      this.done_ = true
      this.finishedTick = this.managerTick()
      this.spec.onComplete?.()
    }
  }

  /** 按当前 elapsed 把目标值写到位；返回 true = 这一帧走完全部遍数（节奏与 sampleTween 共用 traverse） */
  private applyAt(): boolean {
    const { t, reverse, finished } = traverse(this.elapsed, Math.max(this.spec.duration, 1e-9), this.spec.delay ?? 0, this.spec.repeat ?? 0, this.spec.yoyo === true)
    this.apply(reverse ? 1 - t : t)
    return finished
  }

  /** 内部状态的纯数据形态（给 TweenManager.snapshot；不含 spec / 目标对象 / 回调） */
  state(): TweenState {
    return { id: this.id, from: { ...this.from }, started: this.started, elapsed: this.elapsed, done: this.done_, paused: this.paused, finishedTick: this.finishedTick }
  }

  /** 回填内部状态并把目标值写回对应时刻（不触发 onComplete；已经完成的保持完成） */
  setState(s: TweenState): void {
    this.from = { ...s.from }
    this.started = s.started
    this.elapsed = s.elapsed
    this.done_ = s.done
    this.paused = s.paused
    this.finishedTick = s.finishedTick
    if (this.started && this.elapsed >= (this.spec.delay ?? 0)) this.applyAt()
  }

  /** 由管理器注入：当前 tick（用于 sequence 的同 tick 保护） */
  managerTick: () => number = () => 0
}

export class TweenManager {
  private readonly tweens: Tween[] = []
  /** 本管理器创建过的全部 tween（按 id）：完成的会从活动列表移除，但快照回滚时要能找回来 */
  private readonly all = new Map<number, Tween>()
  private tick = 0

  get active(): number {
    return this.tweens.filter((t) => !t.done).length
  }

  to(spec: TweenSpec): Tween {
    const tw = new Tween(spec)
    tw.managerTick = () => this.tick
    this.all.set(tw.id, tw)
    // 回滚能力只保留最近 256 个 tween（每个都抓着目标对象与回调；不封顶就是长跑会话的泄漏）
    if (this.all.size > 256) this.all.delete(this.all.keys().next().value as number)
    this.tweens.push(tw)
    return tw
  }

  /** 当前时刻的纯数据快照（可与 world.snapshot() 存在一起；tween 本身不进世界快照） */
  snapshot(): TweenSnapshot {
    return { tick: this.tick, tweens: this.tweens.map((t) => t.state()) }
  }

  /**
   * 回到快照时刻：活动列表 = 快照里的那些 tween（已完成被移除的重新挂回来），每个的内部状态与目标值写回。
   * 找不到的 id（管理器被重建过）跳过 —— 跨存档的动画请用 tick 的纯函数或重建后寻址
   */
  restore(s: TweenSnapshot): void {
    this.tick = s.tick
    this.tweens.length = 0
    for (const st of s.tweens) {
      const tw = this.all.get(st.id)
      if (!tw) continue
      tw.setState(st)
      this.tweens.push(tw)
    }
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
