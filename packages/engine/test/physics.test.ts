import { describe, expect, it } from 'vitest'
import { COLLISION_EVENT, collisionPairs, overlap, pairKey, shapeContainsPoint, type CollisionPayload } from '../src/collision/collision'
import { SpatialHash, StaticGrid } from '../src/spatial/spatial'
import { CharacterController2D, CharacterState, TopDownController2D } from '../src/physics/physics'
import { layer } from '../src/core/layers'
import { Collider, Position, Tag, Velocity, createWorld, defineScene, defineSystem, type World } from '../src/world'

const circle = (x: number, y: number, r: number) => ({ shape: 'circle' as const, w: 0, h: 0, r, x, y })
const box = (x: number, y: number, w: number, h: number) => ({ shape: 'aabb' as const, w, h, r: 0, x, y })

describe('collision.narrowphase', () => {
  it('AABB-AABB：最小平移轴 + 深度', () => {
    expect(overlap(box(0, 0, 10, 10), box(8, 0, 10, 10))).toEqual({ nx: 1, ny: 0, depth: 2 })
    expect(overlap(box(0, 0, 10, 10), box(0, -8, 10, 10))).toEqual({ nx: 0, ny: -1, depth: 2 })
    expect(overlap(box(0, 0, 10, 10), box(20, 0, 10, 10))).toBeNull()
    expect(overlap(box(0, 0, 10, 10), box(10, 0, 10, 10))).toBeNull() // 贴边不算
  })
  it('圆-圆：法线 a→b', () => {
    expect(overlap(circle(0, 0, 5), circle(8, 0, 5))).toEqual({ nx: 1, ny: 0, depth: 2 })
    expect(overlap(circle(0, 0, 5), circle(0, 3, 5))).toEqual({ nx: 0, ny: 1, depth: 7 })
    expect(overlap(circle(0, 0, 5), circle(0, -6, 5))?.ny).toBe(-1)
    expect(overlap(circle(0, 0, 5), circle(0, 0, 5))).toEqual({ nx: 1, ny: 0, depth: 10 })
  })
  it('AABB-圆：两种参数顺序法线都从 a 指向 b', () => {
    const a = overlap(box(0, 0, 10, 10), circle(7, 0, 5)) // a=box, b=circle → 指向 +x；最近点 (5,0)，d=2，depth=3
    expect(a).toEqual({ nx: 1, ny: 0, depth: 3 })
    const b = overlap(circle(7, 0, 5), box(0, 0, 10, 10)) // a=circle, b=box → 指向 -x
    expect(b).toEqual({ nx: -1, ny: 0, depth: 3 })
    expect(overlap(box(0, 0, 10, 10), circle(0, 7, 5))).toEqual({ nx: 0, ny: 1, depth: 3 })
    expect(overlap(box(0, 0, 10, 10), circle(20, 0, 5))).toBeNull()
  })
  it('shapeContainsPoint / pairKey', () => {
    expect(shapeContainsPoint(box(0, 0, 10, 10), 5, 5)).toBe(true)
    expect(shapeContainsPoint(box(0, 0, 10, 10), 5.1, 5)).toBe(false)
    expect(shapeContainsPoint(circle(0, 0, 5), 3, 4)).toBe(true)
    expect(shapeContainsPoint(circle(0, 0, 5), 3, 4.1)).toBe(false)
    expect(pairKey(3, 1)).toBe('1,3')
    expect(pairKey(1, 3)).toBe('1,3')
  })
})

describe('spatial', () => {
  it('SpatialHash：插入 / 查询 / 去重 / cellCount；StaticGrid：add / remove / query', () => {
    const h = new SpatialHash(10)
    h.insert(1, 0, 0, 25, 0) // 跨 3 个 cell
    h.insert(2, 100, 100, 101, 101)
    expect(h.cellCount).toBe(4)
    expect(h.query(-5, -5, 30, 5)).toEqual([1])
    expect(h.query(0, 0, 200, 200)).toEqual([1, 2])
    expect(h.query(50, 50, 60, 60)).toEqual([])
    expect(h.queryCircle(100, 100, 5)).toEqual([2])
    h.clear()
    expect(h.cellCount).toBe(0)
    const g = new StaticGrid(10)
    g.add(7, { x: 0, y: 0, w: 100, h: 20 })
    g.add(9, { x: 200, y: 200, w: 10, h: 10 })
    expect(g.count).toBe(2)
    expect(g.query({ x: 50, y: 5, w: 1, h: 1 })).toEqual([7])
    g.remove(7)
    expect(g.query({ x: 50, y: 5, w: 1, h: 1 })).toEqual([])
    g.clear()
    expect(g.count).toBe(0)
  })
})

describe('solveCollisions（经 World.step）', () => {
  function world(): { w: World; log: CollisionPayload[] } {
    const log: CollisionPayload[] = []
    const w = createWorld(defineScene({ name: 'c', systems: [], setup: (x) => x.events.on<CollisionPayload>(COLLISION_EVENT, (e) => log.push(e.payload)) }))
    return { w, log }
  }
  const put = (w: World, x: number, y: number, c: Record<string, unknown>, tag = 'b') => w.spawn(Position({ x, y }), Collider(c as never), Tag({ value: tag }), Velocity())

  it('begin / stay / end；静态-静态跳过；掩码过滤；法线 a→b', () => {
    const { w, log } = world()
    const wall = put(w, 0, 0, { shape: 'aabb', w: 400, h: 40, layer: layer(2), mask: 1, static: true }, 'wall')
    const ball = put(w, 0, 25, { shape: 'circle', r: 10, layer: layer(0), mask: 0xff }, 'ball') // 球 15..35 与墙 -20..20 相交；wall.mask=1 看得见 layer(0)
    const ghost = put(w, 0, 10, { shape: 'circle', r: 5, layer: layer(3), mask: 1 }, 'ghost') // wall.mask=1 看不见 layer 3
    const wall2 = put(w, 0, -100, { shape: 'aabb', w: 10, h: 10, layer: layer(2), mask: 1, static: true }, 'wall2')
    w.step()
    expect(log.filter((e) => e.phase === 'begin')).toHaveLength(1)
    const e = log[0]!
    expect(e.a).toBe(Math.min(wall, ball))
    expect(e.pair).toBe(pairKey(wall, ball))
    // 球在墙下方 → 法线从 a 指向 b：a=wall(0,0) b=ball(0,25) → (0,1)
    expect([e.nx, e.ny]).toEqual([0, 1])
    expect(e.depth).toBeCloseTo(5, 9)
    void ghost
    void wall2
    w.step()
    expect(log.filter((e) => e.phase === 'stay')).toHaveLength(1)
    w.get(ball, Position)!.y = 60
    w.step()
    const end = log.find((e) => e.phase === 'end')
    expect(end?.pair).toBe(pairKey(wall, ball))
    expect([end?.nx, end?.ny, end?.depth]).toEqual([0, 0, 0])
    expect(collisionPairs(w).size).toBe(0)
  })

  it('WorldOptions.collision=false：不发事件', () => {
    const w = createWorld(defineScene({ name: 'x', systems: [], setup: (x) => x.spawn(Position(), Collider({ shape: 'circle', r: 10 }), Velocity()) }), { collision: false })
    w.spawn(Position({ x: 5, y: 0 }), Collider({ shape: 'circle', r: 10 }))
    w.step()
    expect(w.eventCounts()['Collision']).toBeUndefined()
    expect(w.statics.count).toBe(0)
    expect(w.spatialCellSize).toBe(64)
  })
})

describe('CharacterController2D（eg 手感常量）', () => {
  const GRAVITY = 1800
  const MOVE = 260
  const JUMP = 620
  interface Trace { f: number; y: number; vy: number }
  function level(platform: { x: number; y: number; w: number; h: number }, extra: Array<{ x: number; y: number; w: number; h: number }> = []) {
    const trace: Trace[] = []
    let ctrl!: CharacterController2D
    let player = 0
    const scene = defineScene({
      name: 'p',
      systems: [
        defineSystem('sim', 'player', (world, dt) => {
          ctrl.setVelocity(world.input.axes.x * MOVE, ctrl.velocity.y)
          if (world.input.pressed.a) ctrl.queueJump()
          if (world.input.released.a) ctrl.releaseJump()
          ctrl.setVelocity(ctrl.velocity.x, ctrl.velocity.y + GRAVITY * dt)
          if (ctrl.velocity.y > 1400) ctrl.setVelocity(ctrl.velocity.x, 1400)
          ctrl.tryJump(JUMP)
          trace.push({ f: world.tick, y: ctrl.position.y, vy: ctrl.velocity.y }) // 移动前采样：起点 = 起跳前的落点
          ctrl.move(ctrl.velocity.x * dt, ctrl.velocity.y * dt, dt)
        }),
      ],
      setup(world) {
        for (const p of [platform, ...extra]) world.spawn(Position({ x: p.x, y: p.y }), Collider({ shape: 'aabb', w: p.w, h: p.h, layer: layer(0), static: true }), Tag({ value: 'solid' }))
        player = world.spawn(Position({ x: 100, y: 300 }), Velocity(), Tag({ value: 'player' }), CharacterState())
        ctrl = new CharacterController2D(world, player, { width: 20, height: 30, coyoteTime: 0.1, jumpBufferTime: 0.12, jumpCutMultiplier: 0.45 })
      },
    })
    return { scene, trace: () => trace, ctrl: () => ctrl, player: () => player }
  }
  const height = (tr: Trace[]) => tr[0]!.y - Math.min(...tr.map((t) => t.y))
  // 起跳 = 采样点 vy < -1 且（是起点或上一点 vy ≥ -1）
  const rises = (tr: Trace[]) => tr.filter((t, i) => t.vy < -1 && (i === 0 || tr[i - 1]!.vy >= -1)).length

  it('满跳高度 ≈ v²/2g = 106.8', () => {
    const L = level({ x: 400, y: 400, w: 800, h: 40 })
    const w = createWorld(L.scene)
    w.step(40)
    L.trace().length = 0
    w.setInput({ buttons: { a: true } })
    w.step(60)
    expect(height(L.trace())).toBeGreaterThanOrEqual(100)
    expect(height(L.trace())).toBeLessThanOrEqual(115)
    expect(rises(L.trace())).toBe(1)
  })

  it('短按（3 tick 后松开）显著低于满跳且 > 20', () => {
    const L = level({ x: 400, y: 400, w: 800, h: 40 })
    const w = createWorld(L.scene)
    w.step(40)
    L.trace().length = 0
    w.setInput({ buttons: { a: true } })
    w.step(3)
    w.setInput({ buttons: { a: false } })
    w.step(60)
    const h = height(L.trace())
    expect(h).toBeGreaterThan(20)
    expect(h).toBeLessThan(80)
  })

  it('土狼时间：走出平台后 2 tick 内按跳仍起跳', () => {
    const L = level({ x: 200, y: 400, w: 200, h: 30 })
    const w = createWorld(L.scene)
    w.step(40) // 先落地
    expect(L.ctrl().grounded).toBe(true)
    w.setInput({ axes: { x: 1 } })
    let ticks = 0
    while (L.ctrl().grounded && ticks < 100) {
      w.step()
      ticks++
    }
    expect(ticks).toBeGreaterThan(40) // 真的是走出平台的
    expect(L.ctrl().inCoyoteWindow).toBe(true)
    w.step() // 离地后 1 tick
    w.setInput({ axes: { x: 0 } })
    w.setInput({ buttons: { a: true } })
    w.step()
    expect(rises(L.trace())).toBe(1) // 土狼窗口内起跳
    expect(L.ctrl().grounded).toBe(false)
  })

  it('跳跃缓冲：落地前 5 tick 按跳 → 落地当帧起跳', () => {
    const L = level({ x: 400, y: 400, w: 800, h: 40 })
    const w = createWorld(L.scene)
    w.step(40)
    w.setInput({ buttons: { a: true } })
    w.step(2)
    w.setInput({ buttons: { a: false } })
    w.step(50) // 落地
    expect(L.ctrl().grounded).toBe(true)
    L.ctrl().setPosition(100, 300)
    L.ctrl().setVelocity(0, 300)
    w.step(8) // 下落中
    expect(L.ctrl().grounded).toBe(false)
    w.setInput({ buttons: { a: true } })
    w.step()
    expect(L.ctrl().hasQueuedJump).toBe(true)
    expect(rises(L.trace())).toBe(1) // 还在空中，没跳
    w.step(20)
    expect(rises(L.trace())).toBe(2) // 落地时缓冲生效
  })

  it('不穿透：以 620 冲量撞 20 厚的墙仍停在墙前', () => {
    const L = level({ x: 400, y: 400, w: 800, h: 40 }, [{ x: 500, y: 300, w: 20, h: 200 }])
    const w = createWorld(L.scene)
    w.step(40)
    w.setInput({ axes: { x: 1 } })
    w.step(120)
    const x = L.ctrl().position.x
    expect(x).toBeLessThan(490)
    expect(x).toBeGreaterThan(460)
    expect(L.ctrl().hittingWall).toBe(true)
  })

  it('落地 y = 平台顶 − 半高；CharacterState 镜像进哈希', () => {
    const L = level({ x: 400, y: 400, w: 800, h: 40 })
    const w = createWorld(L.scene)
    w.step(60)
    expect(L.ctrl().position.y).toBeCloseTo(365, 1)
    expect(L.ctrl().grounded).toBe(true)
    const s = w.get(L.player(), CharacterState)!
    expect(s.grounded).toBe(true)
    const h1 = w.hash()
    s.grounded = false
    expect(w.hash()).not.toBe(h1)
  })

  it('state() 与镜像逐位一致；restore() 用 CharacterState 回填控制器 → 回滚后回放逐 tick 同哈希（曾只能写私有字段）', () => {
    const L = level({ x: 200, y: 400, w: 200, h: 30 })
    const w = createWorld(L.scene)
    const ctrl = L.ctrl()
    const stepWith = (input: { right: boolean; jump: boolean }): void => {
      w.setInput({ axes: { x: input.right ? 1 : 0 }, buttons: { a: input.jump } })
      w.step()
    }
    for (let i = 0; i < 40; i++) stepWith({ right: false, jump: false }) // 落在平台上
    expect(ctrl.grounded).toBe(true)
    let guard = 0
    while (ctrl.grounded && guard++ < 200) stepWith({ right: true, jump: false }) // 走到平台边缘掉下去
    expect(ctrl.grounded).toBe(false)
    expect(ctrl.state()).toEqual(w.get(L.player(), CharacterState)) // 镜像不四舍五入：逐位一致
    expect(ctrl.coyoteTimeLeft).toBeGreaterThan(0) // 土狼窗口内
    const snap = w.snapshot()
    const run = (): string[] => {
      const out: string[] = []
      for (let i = 0; i < 40; i++) {
        stepWith({ right: true, jump: i === 1 }) // 掉下去 1 tick 后按跳：土狼时间起跳
        out.push(w.hash())
      }
      return out
    }
    const first = run()
    expect(ctrl.state().coyote + ctrl.state().buffer).toBe(0) // 分支跑完：控制器里是分支末尾的状态
    w.restore(snap)
    expect(ctrl.state()).not.toEqual(w.get(L.player(), CharacterState)) // 世界回滚了，控制器对象还是旧的（它不在快照里）
    ctrl.restore()
    expect(ctrl.state()).toEqual({ grounded: false, hittingWall: false, hittingCeiling: false, coyote: ctrl.coyoteTimeLeft, buffer: 0 })
    expect(run()).toEqual(first)
  })
})

describe('TopDownController2D', () => {
  it('沿墙滑动，不穿透；圆形障碍精确接触', () => {
    let ctrl!: TopDownController2D
    const scene = defineScene({
      name: 't',
      systems: [],
      setup(world) {
        void 0
        world.spawn(Position({ x: 50, y: 0 }), Collider({ shape: 'aabb', w: 20, h: 100, layer: layer(0), static: true }))
        world.spawn(Position({ x: 150, y: 40 }), Collider({ shape: 'circle', r: 10, layer: layer(0), static: true }))
        const id = world.spawn(Position({ x: 0, y: 0 }), Velocity())
        ctrl = new TopDownController2D(world, id, { radius: 10, skin: 0.01, mask: 0xffffffff })
      },
    })
    createWorld(scene)
    const r1 = ctrl.move(100, 0) // 撞墙 x=40：半径 10 → 30
    expect(r1.position.x).toBeCloseTo(30, 1)
    expect(r1.hittingWall).toBe(true)
    const r2 = ctrl.move(0, 80) // 沿墙滑动到墙底以下
    expect(r2.position.y).toBeCloseTo(80, 5)
    expect(r2.hittingWall).toBe(false)
    const r3 = ctrl.move(120, 0) // 从 x≈30 墙下方自由移动到 x≈150
    expect(r3.position.x).toBeCloseTo(150, 1)
    expect(r3.hittingWall).toBe(false)
    const r4 = ctrl.move(0, -40) // 向上撞圆 (150,40)：两圆接触 → y = 40 + 20 = 60
    expect(r4.position.y).toBeCloseTo(60, 1)
    expect(r4.hittingWall).toBe(true)
    const r5 = ctrl.move(0, 100) // 无障碍：不受 skin 影响
    expect(r5.position.y).toBeCloseTo(160, 1)
  })
})
