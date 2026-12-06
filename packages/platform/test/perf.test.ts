import { describe, expect, it } from 'vitest'
import { Position, defineScene } from '@neg/engine'
import { FrameTimes, startGame, type Game, type Platform, type Renderer } from '../src'

// ── 假平台 / 假渲染器：手动按时间戳驱动 rAF ────────────────────────────────────
class FakePlatform implements Platform {
  env = { target: 'web' as const, language: 'en', pixelRatio: 1, screen: { w: 800, h: 600 }, safeArea: null }
  input = { sample: () => ({}), releaseAll() {} }
  storage = { get: () => null, set() {}, remove() {} }
  audio = { play() {}, bgm() {}, setVolume() {}, mute() {} }
  analytics = { event() {} }
  lifecycle = { onHide() {}, onShow() {} }
  viewSize = { w: 400, h: 300 }
  private cb: ((ts: number) => void) | null = null
  private h = 0
  requestAnimationFrame(cb: (ts: number) => void): number {
    this.cb = cb
    return ++this.h
  }
  cancelAnimationFrame(h: number): void {
    if (h === this.h) this.cb = null
  }
  /** 假时钟 = 最近一次 rAF 时间戳；渲染器"花时间"= 把它往前拨 */
  clock = 0
  now(): number {
    return this.clock
  }
  frame(ts: number): void {
    this.clock = ts
    const cb = this.cb
    this.cb = null
    cb?.(ts)
  }
}

/** sync 花 costMs（拨快假时钟）：第 i 帧的成本由 costs[i] 给 */
class CostlyRenderer implements Renderer {
  frame = 0
  constructor(
    private readonly platform: FakePlatform,
    private readonly costs: number[],
  ) {}
  init(): void {}
  sync(): void {
    this.platform.clock += this.costs[this.frame++] ?? 0
  }
  resize(): void {}
  destroy(): void {}
}

class FakeRenderer implements Renderer {
  init(): void {}
  sync(): void {}
  resize(): void {}
  destroy(): void {}
  stats() {
    return { views: 0, visible: 0, batches: 0, culled: 0, texts: 0 }
  }
}

describe('FrameTimes / Game.perf', () => {
  it('分位数（最近秩）、掉帧 / 卡顿计数、首帧 dt=0 不计、环形覆盖、reset', () => {
    const ft = new FrameTimes(5)
    expect(ft.stats()).toMatchObject({ samples: 0, p50: 0, fps: 0 })
    ft.push(0) // 首帧
    for (const ms of [16.7, 16.7, 33.4, 50, 16.7, 16.7]) ft.push(ms / 1000)
    const s = ft.stats()
    expect(s.samples).toBe(5) // 容量 5：最早的 16.7 被覆盖
    expect([s.p50, s.p95, s.max]).toEqual([16.7, 50, 50]) // 排序后 [16.7, 16.7, 16.7, 33.4, 50]
    expect([s.over16, s.over33]).toEqual([2, 1]) // > 17 ms：33.4 与 50；> 40 ms：50
    expect(s.fps).toBeCloseTo(5 / ((16.7 * 3 + 33.4 + 50) / 1000), 6)
    expect(s.seconds).toBeCloseTo((16.7 * 3 + 33.4 + 50) / 1000, 6)
    expect(s.mean).toBeCloseTo((16.7 * 3 + 33.4 + 50) / 5, 6)
    ft.reset()
    expect(ft.stats().samples).toBe(0)
    expect(() => new FrameTimes(0)).toThrow(/capacity/)
    const one = new FrameTimes(3)
    one.push(0.0167)
    expect(one.stats()).toMatchObject({ p50: 0.0167 * 1000, p99: 16.7, over16: 0 })
  })

  it('startGame：每个渲染帧记录 rAF 间隔；perfReset 开一个新测量窗口；perf 不进哈希', async () => {
    const platform = new FakePlatform()
    const scene = defineScene({ name: 'perf', systems: [], setup(world) { world.spawn(Position({ x: 0, y: 0 })) } })
    const game: Game = startGame({ platform, scene, renderer: new FakeRenderer(), canvas: null as never, data: {}, seed: 1, deterministic: true })
    await game.ready
    expect(game.perf().samples).toBe(0)
    game.start()
    let ts = 1000
    platform.frame(ts) // 首帧 dt = 0
    for (let i = 0; i < 3; i++) {
      ts += 16.7
      platform.frame(ts)
    }
    ts += 45
    platform.frame(ts)
    expect(game.perf()).toMatchObject({ samples: 4, over16: 1, over33: 1 })
    expect(game.perf().p50).toBeCloseTo(16.7, 3)
    const h = game.world.hash()
    game.perfReset()
    expect(game.perf().samples).toBe(0)
    expect(game.world.hash()).toBe(h) // 帧时间是表现层度量，不影响逻辑哈希
    game.stop()
  })

  it('Game.work：每帧主线程耗时（Platform.now 在 rAF 回调首尾各读一次）与帧节奏分开记；perfReset 一起清', async () => {
    const platform = new FakePlatform()
    const scene = defineScene({ name: 'work', systems: [], setup(world) { world.spawn(Position({ x: 0, y: 0 })) } })
    const renderer = new CostlyRenderer(platform, [0, 0.5, 3, 12, 45, 2.5]) // 第 0 次是 ready 时的首帧 render(0)：不在循环里，不计数
    const game: Game = startGame({ platform, scene, renderer, canvas: null as never, data: {}, seed: 1, deterministic: true })
    await game.ready
    expect(game.work().samples).toBe(0) // 首帧 render(0) 不是 rAF 帧
    game.start()
    let ts = 1000
    for (let i = 0; i < 5; i++) platform.frame(ts += 33.4) // 节奏全是 33.4 ms（模拟合成器节流到 30 fps）
    const w = game.work()
    // 成本与节奏无关：[0.5, 3, 12, 45, 2.5] → p50 3、p95 45；超 17 ms（45）1 帧、超 40 ms（45）1 帧
    expect(w).toMatchObject({ samples: 5, p50: 3, p95: 45, max: 45, over16: 1, over33: 1 })
    expect(game.perf()).toMatchObject({ samples: 4, over16: 4, over33: 0 }) // 节奏 33.4：掉帧 4，但没有 > 40 ms 的卡顿
    expect(game.perf().p50).toBeCloseTo(33.4, 6)
    game.perfReset()
    expect([game.perf().samples, game.work().samples]).toEqual([0, 0])
    game.stop()
  })
})
