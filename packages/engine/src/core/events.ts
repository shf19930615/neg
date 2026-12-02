/**
 * @neg/engine/core/events —— 带记录的事件总线。
 * emit 只入队；flush 在 tick 的固定位置按序派发（含派发期间再发出的事件），并写入 ring buffer 供工具层导出。
 */

export interface GameEvent<T = unknown> {
  readonly tick: number
  readonly type: string
  readonly payload: T
}

export type EventHandler<T = unknown> = (event: GameEvent<T>) => void

export class EventBus {
  private queue: GameEvent[] = []
  private readonly log: GameEvent[] = []
  private readonly handlers = new Map<string, Set<EventHandler>>()
  private readonly anyHandlers = new Set<EventHandler>()
  private flushing = false

  constructor(
    private readonly tickFn: () => number,
    private readonly logSize = 1024,
    private readonly maxPerTick = 10_000,
  ) {}

  emit<T>(type: string, payload: T): void {
    this.queue.push({ tick: this.tickFn(), type, payload })
  }

  on<T>(type: string, handler: (event: GameEvent<T>) => void): () => void {
    let set = this.handlers.get(type)
    if (!set) {
      set = new Set()
      this.handlers.set(type, set)
    }
    set.add(handler as EventHandler)
    return () => {
      set!.delete(handler as EventHandler)
    }
  }

  onAny(handler: EventHandler): () => void {
    this.anyHandlers.add(handler)
    return () => {
      this.anyHandlers.delete(handler)
    }
  }

  /** 派发队列里的全部事件（含派发期间新发出的）。返回派发数量；超过 maxPerTick 抛错（事件风暴守卫）。 */
  flush(): number {
    if (this.flushing) throw new Error('EventBus.flush: re-entered (flush inside a handler?)')
    this.flushing = true
    let n = 0
    try {
      while (this.queue.length > 0) {
        const e = this.queue.shift()!
        n++
        if (n > this.maxPerTick) {
          this.queue.length = 0
          throw new Error(`EventBus: more than ${this.maxPerTick} events in one tick — event storm`)
        }
        const set = this.handlers.get(e.type)
        if (set) for (const h of set) h(e)
        for (const h of this.anyHandlers) h(e)
        this.log.push(e)
        if (this.log.length > this.logSize) this.log.shift()
      }
    } finally {
      this.flushing = false
    }
    return n
  }

  /** 尚未派发的事件数。 */
  get pending(): number {
    return this.queue.length
  }

  /** 最近 n 条已派发事件（旧 → 新）。 */
  recent(n: number): GameEvent[] {
    return n >= this.log.length ? [...this.log] : this.log.slice(this.log.length - n)
  }

  /** 事件类型计数（基于 ring log）。 */
  counts(): Record<string, number> {
    const out: Record<string, number> = {}
    for (const e of this.log) out[e.type] = (out[e.type] ?? 0) + 1
    return out
  }

  clearLog(): void {
    this.log.length = 0
  }
}
