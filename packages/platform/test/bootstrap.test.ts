import { describe, expect, it } from 'vitest'
import { FIXED_DT, Position, Tag, Velocity, defineScene, defineSystem, type EntityId, type PartialInput, type Rng, type World } from '@neg/engine'
import { FixedStepLoop, WebInput, WebStorage, startGame, type Game, type Platform, type Renderer } from '../src'

// ── 假平台：手动驱动 rAF 队列 ────────────────────────────────────────────────
class FakePlatform implements Platform {
  env = { target: 'web' as const, language: 'en', pixelRatio: 1, screen: { w: 800, h: 600 }, safeArea: null }
  input = { sample: () => ({} as PartialInput), releaseAll() {} }
  storage = { get: () => null, set() {}, remove() {} }
  audio = { play() {}, bgm() {}, setVolume() {}, mute() {} }
  analytics = { event() {} }
  lifecycle = { onHide() {}, onShow() {} }
  viewSize = { w: 400, h: 300 }
  private queue = new Map<number, (ts: number) => void>()
  private next = 0
  requestAnimationFrame(cb: (ts: number) => void): number {
    this.queue.set(++this.next, cb)
    return this.next
  }
  cancelAnimationFrame(h: number): void {
    this.queue.delete(h)
  }
  clock = 0
  now(): number {
    return this.clock
  }
  /** 用时间戳触发全部挂起的 rAF（模拟一帧） */
  frame(ts: number): void {
    this.clock = ts
    const cbs = [...this.queue.values()]
    this.queue.clear()
    for (const cb of cbs) cb(ts)
  }
  get pending(): number {
    return this.queue.size
  }
}

class FakeRenderer implements Renderer {
  syncs: Array<{ alpha: number; tick: number }> = []
  inited = 0
  resized: Array<[number, number]> = []
  destroyed = 0
  init(): void {
    this.inited++
  }
  sync(world: World, alpha: number): void {
    this.syncs.push({ alpha, tick: world.tick })
  }
  resize(w: number, h: number): void {
    this.resized.push([w, h])
  }
  destroy(): void {
    this.destroyed++
  }
}

const canvas = {} as HTMLCanvasElement

function scene(extra: Parameters<typeof defineScene>[0]['systems'] = [], isOver?: (w: World) => boolean) {
  return defineScene({
    name: 'boot',
    systems: [
      defineSystem('sim', 'move', (world, dt) => {
        world.query(Position, Velocity, (_id, p, v) => {
          p.x += v.vx * dt
        })
      }),
      ...extra,
    ],
    isOver,
    setup(world) {
      world.spawn(Position({ x: 0, y: 0 }), Velocity({ vx: 60 }), Tag({ value: 'player' }))
    },
  })
}

describe('FixedStepLoop', () => {
  it('16.67ms 一帧走一步；追帧上限；停下后不再请求帧', () => {
    const p = new FakePlatform()
    const frames: Array<[number, number, number]> = []
    const loop = new FixedStepLoop(p, (steps, alpha, dt) => frames.push([steps, alpha, dt]))
    loop.start()
    expect(p.pending).toBe(1)
    const f = 1000 / 60
    p.frame(0) // 首帧 dt=0
    p.frame(f)
    p.frame(f * 2)
    p.frame(f * 2 + 100) // +100ms → 5 步（上限），余量丢弃
    expect(frames.map((x) => x[0])).toEqual([0, 1, 1, 5])
    expect(frames[1]?.[2]).toBeCloseTo(1 / 60, 6)
    // 略大于 1/60 的抖动帧（16.7ms）也应走一步而不是零步
    const loop2 = new FixedStepLoop(p, (steps) => frames.push([steps, 0, 0]))
    loop2.start()
    p.frame(0)
    p.frame(16.7)
    p.frame(33.4)
    expect(frames.slice(-2).map((x) => x[0])).toEqual([1, 1])
    loop2.stop()
    expect(frames[3]?.[1]).toBe(0)
    loop.stop()
    expect(p.pending).toBe(0)
    expect(loop.running).toBe(false)
    loop.stop() // 幂等
    loop.start()
    expect(loop.running).toBe(true)
    loop.stop()
  })
})

describe('startGame', () => {
  it('ready 后启动循环；每帧一步；frames 计数', async () => {
    const p = new FakePlatform()
    const r = new FakeRenderer()
    const game: Game = startGame({ platform: p, scene: scene(), renderer: r, canvas, seed: 1 })
    await game.ready
    expect(r.inited).toBe(1)
    expect(r.syncs).toHaveLength(1) // 首帧 render(0)
    expect(p.pending).toBe(1)
    let ts = 0
    for (let i = 0; i < 10; i++) {
      ts += 1000 / 60
      p.frame(ts)
    }
    expect(game.world.tick).toBe(9) // 首帧 dt=0（无参考时间戳）→ 10 帧走 9 步
    expect(game.frames).toBe(10)
    expect(game.world.get(game.world.ids()[0]!, Position)?.x).toBeCloseTo(9) // 60/s × 9/60 s
    expect(game.over).toBe(false)
    game.stop()
    expect(p.pending).toBe(0)
  })

  it('deterministic：不启动循环；stepTo 精确推进并渲染一次；step/render 手动', async () => {
    const p = new FakePlatform()
    const r = new FakeRenderer()
    const game = startGame({ platform: p, scene: scene(), renderer: r, canvas, seed: 1, deterministic: true })
    await game.ready
    expect(p.pending).toBe(0)
    const { tick, hash } = game.stepTo(120)
    expect(tick).toBe(120)
    expect(hash).toHaveLength(16)
    expect(game.world.tick).toBe(120)
    expect(r.syncs.at(-1)).toEqual({ alpha: 1, tick: 120 })
    game.step(5)
    expect(game.world.tick).toBe(125)
    game.render(0.5)
    expect(r.syncs.at(-1)?.alpha).toBe(0.5)
    game.stepTo(100) // 已超过 → 不倒退
    expect(game.world.tick).toBe(125)
    game.start()
    expect(p.pending).toBe(1)
    game.stop()
  })

  it('bot 每 tick 决策 → 输入进世界；selfTag 定位自身；随机流独立且同 seed 复现', async () => {
    let pressed = 0
    const watch = defineSystem('sim', 'watch', (world) => {
      if (world.input.buttons.a) pressed++
    })
    const seen: Array<{ id: EntityId | null; r: number; tick: number }> = []
    const bot = {
      name: 'presser',
      decide: (_world: World, self: EntityId | null, ctx: { rng: Rng; tick: number }): PartialInput => {
        seen.push({ id: self, r: ctx.rng.next(), tick: ctx.tick })
        return { buttons: { a: true } }
      },
    }
    const run = async (): Promise<string> => {
      const g = startGame({ platform: new FakePlatform(), scene: scene([watch]), renderer: new FakeRenderer(), canvas, seed: 3, deterministic: true, bot })
      await g.ready
      g.stepTo(3)
      return g.world.hash()
    }
    const hash1 = await run()
    expect(pressed).toBe(3)
    expect(seen.slice(0, 3).map((s) => s.id)).toEqual([1, 1, 1])
    expect(seen.slice(0, 3).map((s) => s.tick)).toEqual([0, 1, 2])
    const firstRun = seen.slice(0, 3).map((s) => s.r)
    const hash2 = await run()
    expect(seen.slice(3, 6).map((s) => s.r)).toEqual(firstRun) // 同 seed → 同随机序列
    expect(hash2).toBe(hash1) // 同 seed + 同 bot → 同世界哈希
  })

  it('reload / reloadKey / data', async () => {
    const game = startGame({
      platform: new FakePlatform(),
      scene: scene(),
      renderer: new FakeRenderer(),
      canvas,
      deterministic: true,
      data: { tuning: { speed: 1 }, entities: {} },
    })
    await game.ready
    expect(game.data()).toEqual({ tuning: { speed: 1 }, entities: {} })
    game.reloadKey('tuning', { speed: 2 })
    expect(game.data().tuning).toEqual({ speed: 2 })
    game.reload({ x: 1 })
    expect(game.data()).toEqual({ x: 1 })
    expect(FIXED_DT).toBeLessThan(0.02)
  })

  it('isOver → over 为 true（不停止循环，由 demo 决定）', async () => {
    const game = startGame({
      platform: new FakePlatform(),
      scene: scene([], (w) => w.tick >= 3),
      renderer: new FakeRenderer(),
      canvas,
      deterministic: true,
    })
    await game.ready
    game.stepTo(3)
    expect(game.over).toBe(true)
  })
})

describe('WebInput', () => {
  function fakeTarget() {
    const handlers = new Map<string, Array<(e: unknown) => void>>()
    return {
      addEventListener(t: string, fn: (e: unknown) => void) {
        handlers.set(t, [...(handlers.get(t) ?? []), fn])
      },
      removeEventListener(t: string, fn: (e: unknown) => void) {
        handlers.set(t, (handlers.get(t) ?? []).filter((f) => f !== fn))
      },
      fire(t: string, e: unknown) {
        for (const fn of handlers.get(t) ?? []) fn(e)
      },
      count: () => [...handlers.values()].reduce((a, b) => a + b.length, 0),
    }
  }

  it('键盘 → 轴/按钮完整状态；指针 → 设计坐标；抬起保留一个采样；releaseAll；detach', () => {
    const canvas = { ...fakeTarget(), getBoundingClientRect: () => ({ left: 10, top: 20, width: 200, height: 100 }) }
    const win = fakeTarget()
    const input = new WebInput({ w: 400, h: 200 })
    const detach = input.attach(win as unknown as Window, canvas as unknown as HTMLCanvasElement)
    expect(canvas.count()).toBe(5) // pointerdown / move / up / cancel / leave（leave：悬停位置清空）
    expect(win.count()).toBe(3)
    win.fire('keydown', { code: 'KeyD', preventDefault() {} })
    win.fire('keydown', { code: 'Space', preventDefault() {} })
    win.fire('keydown', { code: 'KeyQ' }) // 未映射：忽略
    let s = input.sample()
    expect(s.axes).toEqual({ x: 1, y: 0 })
    expect(s.buttons).toMatchObject({ a: true, right: true, left: false, up: false })
    win.fire('keydown', { code: 'ArrowLeft' })
    s = input.sample()
    expect(s.axes?.x).toBe(0) // 左右抵消
    win.fire('keyup', { code: 'Space' })
    expect(input.sample().buttons?.a).toBe(false)
    canvas.fire('pointerdown', { pointerId: 5, clientX: 110, clientY: 70, preventDefault() {} })
    s = input.sample()
    expect(s.pointers).toEqual([{ id: 5, x: 200, y: 100, down: true }]) // (110-10)*400/200, (70-20)*200/100
    canvas.fire('pointermove', { pointerId: 5, clientX: 60, clientY: 20 })
    expect(input.sample().pointers?.[0]).toMatchObject({ x: 100, y: 0 })
    canvas.fire('pointerup', { pointerId: 5, clientX: 60, clientY: 20 })
    expect(input.sample().pointers).toEqual([{ id: 5, x: 100, y: 0, down: false }])
    expect(input.sample().pointers).toEqual([])
    canvas.fire('pointerdown', { pointerId: 1, clientX: 10, clientY: 20 })
    win.fire('blur', {})
    expect(input.sample().pointers?.[0]?.down).toBe(false)
    expect(input.idle).toBe(true)
    const before = canvas.count() + win.count()
    detach()
    expect(canvas.count() + win.count()).toBe(0)
    expect(before).toBeGreaterThan(0)
  })

  it('WebStorage 前缀隔离与异常吞掉', () => {
    const m = new Map<string, string>()
    const s = new WebStorage({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) }, 'neg:')
    s.set('a', '1')
    expect(m.get('neg:a')).toBe('1')
    expect(s.get('a')).toBe('1')
    s.remove('a')
    expect(s.get('a')).toBeNull()
    const broken = new WebStorage({ getItem() { throw new Error('x') }, setItem() { throw new Error('x') }, removeItem() { throw new Error('x') } })
    expect(broken.get('a')).toBeNull()
    expect(() => broken.set('a', '1')).not.toThrow()
    expect(() => broken.remove('a')).not.toThrow()
  })
})
