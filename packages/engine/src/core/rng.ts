/**
 * @neg/engine/core/rng —— 种子随机。mulberry32（32 位，分布足够、速度快）。
 * 每个用途一个命名流：新增一个用途不会扰动其他流，旧回放不失效。
 */

export class Rng {
  private s: number

  constructor(seed: number) {
    this.s = seed | 0
  }

  /** 内部状态（int32）。快照 / 回放 / 哈希用。 */
  get state(): number {
    return this.s
  }

  set state(v: number) {
    this.s = v | 0
  }

  /** [0, 1) */
  next(): number {
    this.s = (this.s + 0x6d2b79f5) | 0
    let t = this.s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  /** [min, max) */
  range(min: number, max: number): number {
    return min + (max - min) * this.next()
  }

  /** 闭区间 [min, max] 的整数 */
  int(min: number, max: number): number {
    if (max < min) throw new Error(`Rng.int: max (${max}) < min (${min})`)
    return min + Math.floor(this.next() * (max - min + 1))
  }

  chance(p: number): boolean {
    return this.next() < p
  }

  /** -1 或 1 */
  sign(): number {
    return this.next() < 0.5 ? -1 : 1
  }

  pick<T>(arr: readonly T[]): T {
    if (arr.length === 0) throw new Error('Rng.pick: empty array')
    return arr[Math.floor(this.next() * arr.length)] as T
  }

  /** 从本流抽一个数作为种子派生新流（本流状态前进一步）。 */
  fork(): Rng {
    return new Rng(Math.floor(this.next() * 4294967296))
  }
}

/** FNV-1a 32 位字符串哈希（流名的种子派生用）。 */
export function hashString(s: string): number {
  let h = 0x811c9dc5 | 0
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** 命名随机流集合：`stream('spawn')`、`stream('loot')`…… 同名同种子 → 同序列。 */
export class RngStreams {
  private readonly streams = new Map<string, Rng>()

  constructor(readonly seed: number) {}

  stream(name: string): Rng {
    let r = this.streams.get(name)
    if (!r) {
      r = new Rng((hashString(name) ^ this.seed) >>> 0)
      this.streams.set(name, r)
    }
    return r
  }

  /** 全部流的名字 → 状态（按名字排序，便于稳定序列化）。 */
  snapshot(): Record<string, number> {
    const out: Record<string, number> = {}
    for (const name of [...this.streams.keys()].sort()) {
      out[name] = this.streams.get(name)!.state
    }
    return out
  }

  restore(snap: Record<string, number>): void {
    this.streams.clear()
    for (const name of Object.keys(snap)) this.streams.set(name, new Rng(snap[name] as number))
  }
}
