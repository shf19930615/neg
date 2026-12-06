/**
 * 帧时间环形缓冲（表现层度量，不进哈希）：startGame 每个渲染帧记录 rAF 间隔（ms），
 * `neg stress` 在真实 Chromium 里读分位数 / 掉帧数 / 长跑内存与场景树规模。
 * 注意：无头 Chromium 用 SwiftShader（软件渲染），帧时间是真机的上界 —— 用来抓 O(n²) / 泄漏，不当作 60 fps 的证据。
 */

export interface PerfStats {
  /** 样本数（跳过 dt = 0 的首帧） */
  samples: number
  /** 覆盖的时长（秒） */
  seconds: number
  /** 平均帧率（samples / seconds） */
  fps: number
  /** 分位数与均值（ms） */
  p50: number
  p95: number
  p99: number
  max: number
  mean: number
  /** 超过 17 ms（掉出 60 fps：vsync 量子 16.67 ms，16.7 不算）的帧数 */
  over16: number
  /** 超过 40 ms（≥ 3 个 vsync 间隔：肉眼可见的卡顿；33.3 ms 只是掉到 30 fps）的帧数 */
  over33: number
}

export class FrameTimes {
  private readonly buf: Float64Array
  private n = 0
  private i = 0

  constructor(readonly capacity = 1200) {
    if (!(capacity >= 1)) throw new Error('FrameTimes: capacity must be ≥ 1')
    this.buf = new Float64Array(capacity)
  }

  /** 记录一帧（秒）。dt ≤ 0（首帧 / 时钟回拨）不计 */
  push(dtSeconds: number): void {
    this.pushMs(dtSeconds * 1000)
  }

  /** 直接记毫秒（startGame 的每帧主线程耗时用 Platform.now() 量，单位本来就是 ms）；≤ 0 不计 */
  pushMs(ms: number): void {
    if (!(ms > 0)) return
    this.buf[this.i] = ms
    this.i = (this.i + 1) % this.capacity
    if (this.n < this.capacity) this.n++
  }

  reset(): void {
    this.n = 0
    this.i = 0
  }

  stats(): PerfStats {
    const n = this.n
    if (n === 0) return { samples: 0, seconds: 0, fps: 0, p50: 0, p95: 0, p99: 0, max: 0, mean: 0, over16: 0, over33: 0 }
    const sorted = Array.from(this.buf.subarray(0, n)).sort((a, b) => a - b)
    const at = (p: number): number => sorted[Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1))]!
    let sum = 0
    let over16 = 0
    let over33 = 0
    for (let k = 0; k < n; k++) {
      const v = sorted[k]!
      sum += v
      if (v > 17) over16++
      if (v > 40) over33++
    }
    const seconds = sum / 1000
    return {
      samples: n,
      seconds,
      fps: seconds > 0 ? n / seconds : 0,
      p50: at(0.5),
      p95: at(0.95),
      p99: at(0.99),
      max: sorted[n - 1]!,
      mean: sum / n,
      over16,
      over33,
    }
  }
}
