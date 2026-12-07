import { describe, expect, it } from 'vitest'
import { COLLISION_EVENT, collisionPairs, overlap, pairKey, rayAabb, rayCircle, raycast, raycastAll, shapeContainsPoint, type CollisionPayload } from '../src/collision/collision'
import { SpatialHash, StaticGrid } from '../src/spatial/spatial'
import { CharacterController2D, CharacterState, MovingPlatform, TopDownController2D, advancePlatforms, platformSystem, platformUnder } from '../src/physics/physics'
import { layer } from '../src/core/layers'
import { Collider, Position, Tag, Velocity, createWorld, defineScene, defineSystem, type World } from '../src/world'

const circle = (x: number, y: number, r: number) => ({ shape: 'circle' as const, w: 0, h: 0, r, x, y })
const box = (x: number, y: number, w: number, h: number) => ({ shape: 'aabb' as const, w, h, r: 0, x, y })

describe('collision.narrowphase', () => {
  it('边界与方向（变异测试抓出来的缺口）：贴面 / 相切不算；四个方向的法线；角对角取 y 轴；不在原点的 containsPoint', () => {
    expect(overlap(box(0, 0, 10, 10), box(-8, 0, 10, 10))).toEqual({ nx: -1, ny: 0, depth: 2 })
    expect(overlap(box(0, 0, 10, 10), box(0, 8, 10, 10))).toEqual({ nx: 0, ny: 1, depth: 2 })
    expect(overlap(box(0, 0, 10, 10), box(8, 8, 10, 10))).toEqual({ nx: 0, ny: 1, depth: 2 }) // px = py → y 轴
    expect(overlap(box(0, 0, 10, 10), box(6, 8, 10, 10))).toEqual({ nx: 0, ny: 1, depth: 2 }) // px > py → y 轴
    expect(overlap(circle(0, 0, 5), circle(10, 0, 5))).toBeNull() // 相切
    expect(overlap(circle(0, 0, 5), circle(-8, 0, 5))).toEqual({ nx: -1, ny: 0, depth: 2 })
    expect(overlap(box(0, 0, 10, 10), circle(15, 0, 5))).toBeNull() // 相切
    expect(overlap(box(0, 0, 10, 10), circle(0, 0, 5))).toEqual({ nx: 1, ny: 0, depth: 5 }) // 圆心在盒正中：d = 0 → +x
    expect(overlap(box(0, 0, 10, 10), circle(-7, 0, 5))).toEqual({ nx: -1, ny: 0, depth: 3 })
    expect(overlap(box(0, 0, 10, 10), circle(0, -7, 5))).toEqual({ nx: 0, ny: -1, depth: 3 })
    expect(shapeContainsPoint(box(0, 0, 10, 10), -5, 5)).toBe(true) // 含边界
    expect(shapeContainsPoint(box(0, 0, 10, 10), 5.001, 0)).toBe(false)
    expect([shapeContainsPoint(circle(10, 10, 5), 13, 14), shapeContainsPoint(circle(10, 10, 5), 13, 15), shapeContainsPoint(circle(10, 10, 5), 15, 10)]).toEqual([true, false, true]) // 不在原点的圆
  })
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
    expect(ctrl.state()).toEqual({ grounded: false, hittingWall: false, hittingCeiling: false, coyote: ctrl.coyoteTimeLeft, buffer: 0, drop: 0 })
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

describe('单向平台 / 穿单 / 传感器 / 射线 / 移动平台（物理四件套）', () => {
  const GRAVITY = 1800
  const MOVE = 260
  const JUMP = 620
  function rig(extra: Array<{ x: number; y: number; c: Record<string, unknown> }>, platforms: Array<{ collider: Record<string, unknown>; data: Record<string, unknown> }> = []) {
    let ctrl!: CharacterController2D
    let player = 0
    const scene = defineScene({
      name: 'ow',
      systems: [
        platformSystem(),
        defineSystem('sim', 'player', (world, dt) => {
          ctrl.setVelocity(world.input.axes.x * MOVE, ctrl.velocity.y)
          if (world.input.pressed.a) ctrl.queueJump()
          if (world.input.released.a) ctrl.releaseJump()
          if (world.input.axes.y > 0.5 && world.input.pressed.a) ctrl.dropThrough()
          ctrl.setVelocity(ctrl.velocity.x, ctrl.velocity.y + GRAVITY * dt)
          ctrl.tryJump(JUMP)
          ctrl.move(ctrl.velocity.x * dt, ctrl.velocity.y * dt, dt)
        }),
      ],
      setup(world) {
        // 地面：top = 380（mask 0：不与角色发事件）
        world.spawn(Position({ x: 400, y: 400 }), Collider({ shape: 'aabb', w: 800, h: 40, layer: layer(0), mask: 0, static: true }), Tag({ value: 'ground' }))
        for (const e of extra) world.spawn(Position({ x: e.x, y: e.y }), Collider(e.c as never), Tag({ value: 'extra' }))
        for (const p of platforms) world.spawn(Position({ x: 0, y: 0 }), Collider(p.collider as never), Tag({ value: 'mover' }), MovingPlatform(p.data as never))
        // 角色带碰撞体（只与 layer(0) 配对：触发区事件 / 乘坐判定要用）
        player = world.spawn(Position({ x: 100, y: 300 }), Velocity(), Collider({ shape: 'aabb', w: 20, h: 30, layer: layer(0), mask: layer(0) }), Tag({ value: 'player' }), CharacterState())
        ctrl = new CharacterController2D(world, player, { width: 20, height: 30, coyoteTime: 0.1, jumpBufferTime: 0.12, jumpCutMultiplier: 0.45 })
      },
    })
    return { scene, ctrl: () => ctrl, player: () => player }
  }
  const onlyMover = (w: World): number => {
    let id = -1
    w.query(MovingPlatform, (x) => {
      id = x
    })
    return id
  }
  const ONE_WAY = { x: 100, y: 290, c: { shape: 'aabb', w: 100, h: 8, layer: layer(0), oneWay: true } } // 顶面 286，底面 294

  it('单向平台：从下方顶穿过去、落回时站住；↓+跳穿单；实心平台不受穿单影响；横向穿过', () => {
    const L = rig([ONE_WAY])
    const w = createWorld(L.scene)
    w.step(40)
    expect(L.ctrl().grounded).toBe(true)
    expect(L.ctrl().position.y).toBeCloseTo(365, 1) // 地面
    w.setInput({ buttons: { a: true } })
    let peak = Infinity
    for (let i = 0; i < 100; i++) {
      w.step()
      peak = Math.min(peak, L.ctrl().position.y)
    }
    expect(peak).toBeLessThan(271 - 5) // 顶穿：峰值时底边在平台顶面之上（没被平台挡住）
    w.step(60)
    expect(L.ctrl().grounded).toBe(true)
    expect(L.ctrl().position.y).toBeCloseTo(271, 1) // 落回时站住（顶面 286 − 15）
    // 穿单：↓ + 跳（先松开跳：pressed 是边沿）
    w.setInput({ buttons: { a: false } })
    w.step(1)
    w.setInput({ axes: { y: 1 }, buttons: { a: true } })
    w.step(1)
    expect(L.ctrl().dropTimeLeft).toBeGreaterThan(0)
    w.setInput({ axes: { y: 1 }, buttons: { a: false } })
    w.step(60)
    expect(L.ctrl().position.y).toBeCloseTo(365, 1) // 掉回地面
    expect(L.ctrl().grounded).toBe(true)
    // 实心地面上同样操作（挪到没有单向平台的 x=300）：dropThrough 对实心体无效 —— 只是普通一跳（跳起来又落回 365，从不穿下去）
    L.ctrl().setPosition(300, 365)
    w.step(1)
    w.setInput({ axes: { y: 1 }, buttons: { a: true } })
    w.step(1)
    w.setInput({ axes: { y: 0 }, buttons: { a: false } })
    let maxY = -Infinity
    for (let i = 0; i < 120; i++) {
      w.step()
      maxY = Math.max(maxY, L.ctrl().position.y)
    }
    expect(maxY).toBeLessThanOrEqual(365.05)
    expect(L.ctrl().position.y).toBeCloseTo(365, 1)
    expect(L.ctrl().grounded).toBe(true)
    // 横向：单向平台在角色腰部高度也不挡
    const H = rig([{ x: 200, y: 365, c: { shape: 'aabb', w: 40, h: 8, layer: layer(0), oneWay: true } }])
    const w2 = createWorld(H.scene)
    w2.step(40)
    w2.setInput({ axes: { x: 1 } })
    w2.step(60)
    expect(H.ctrl().position.x).toBeGreaterThan(240)
  })

  it('传感器：不阻挡控制器、querySolids 不含 / queryColliders 含、事件 payload.sensor、传感器之间不配对', () => {
    const L = rig([
      { x: 150, y: 365, c: { shape: 'aabb', w: 60, h: 40, layer: layer(0), sensor: true, static: true } },
      { x: 160, y: 365, c: { shape: 'aabb', w: 60, h: 40, layer: layer(0), sensor: true, static: true } },
    ])
    const log: CollisionPayload[] = []
    const w = createWorld(L.scene)
    w.events.on<CollisionPayload>(COLLISION_EVENT, (e) => log.push(e.payload))
    w.step(40)
    const rect = { x: 100, y: 340, w: 100, h: 60 }
    expect(w.querySolids(rect).some((s) => s.sensor)).toBe(false)
    expect(w.queryColliders(rect).filter((s) => s.sensor)).toHaveLength(2)
    expect(w.queryColliders(rect).find((s) => s.id === L.player())?.sensor).toBe(false)
    // 两个传感器互相重叠：不是事件（只有玩家相关的触发事件）
    expect(log.filter((e) => e.a !== L.player() && e.b !== L.player())).toHaveLength(0)
    w.setInput({ axes: { x: 1 } })
    w.step(60) // 穿过两个触发区走到 x ≈ 300
    expect(L.ctrl().position.x).toBeGreaterThan(250)
    expect(L.ctrl().hittingWall).toBe(false)
    expect(log.filter((e) => e.sensor && e.phase === 'begin').length).toBeGreaterThanOrEqual(2)
    expect(log.filter((e) => e.sensor && e.phase === 'end').length).toBeGreaterThanOrEqual(1)
    expect(log.filter((e) => e.sensor && e.phase === 'stay').length).toBeGreaterThan(0)
    expect(log.filter((e) => !e.sensor)).toHaveLength(0) // 传感器不是实体接触
  })

  it('射线：rayAabb / rayCircle 数值（含起点在内 / 在后方 / 擦边 / 非单位方向）；raycast 最近、raycastAll 升序、maxDist、mask', () => {
    expect(rayAabb({ x: 0, y: 0, dx: 1, dy: 0, maxDist: 100 }, 20, 0, 20, 10)).toEqual({ t: 10, nx: -1, ny: 0 })
    expect(rayAabb({ x: 0, y: 0, dx: 0, dy: 1, maxDist: 100 }, 20, 0, 20, 10)).toBeNull() // 平行错过
    expect(rayAabb({ x: 20, y: 0, dx: 1, dy: 0, maxDist: 100 }, 20, 0, 20, 10)).toEqual({ t: 0, nx: -1, ny: 0 }) // 起点在盒内：法线 = −方向
    expect(rayAabb({ x: 40, y: 0, dx: 1, dy: 0, maxDist: 100 }, 20, 0, 20, 10)).toBeNull() // 在后方
    expect(rayAabb({ x: 0, y: 0, dx: 2, dy: 0, maxDist: 100 }, 20, 0, 20, 10)).toEqual({ t: 5, nx: -1, ny: 0 }) // 方向长度 2：t 按方向计
    expect(rayAabb({ x: 0, y: 0, dx: 1, dy: 1, maxDist: 100 }, 30, 30, 20, 20)?.t).toBeCloseTo(20, 9) // 斜着命中左上角：t 按方向计（像素距离 20√2）
    expect(rayCircle({ x: 0, y: 0, dx: 1, dy: 0, maxDist: 100 }, 30, 0, 5)).toEqual({ t: 25, nx: -1, ny: 0 })
    expect(rayCircle({ x: 0, y: 0, dx: 1, dy: 0, maxDist: 100 }, 30, 6, 5)).toBeNull() // 擦边不过
    expect(rayCircle({ x: 28, y: 0, dx: 1, dy: 0, maxDist: 100 }, 30, 0, 5)).toEqual({ t: 0, nx: -1, ny: 0 }) // 起点在圆内
    expect(rayCircle({ x: 40, y: 0, dx: 1, dy: 0, maxDist: 100 }, 30, 0, 5)).toBeNull()
    expect(rayCircle({ x: 0, y: 0, dx: 0, dy: -2, maxDist: 100 }, 0, -30, 5)?.t).toBeCloseTo(12.5, 9)
    const WALL = layer(2)
    const w = createWorld(defineScene({ name: 'ray', systems: [], setup: (x) => void x }))
    const post = w.spawn(Position({ x: 200, y: 150 }), Collider({ shape: 'circle', r: 12, layer: WALL, mask: 0, static: true }))
    const wall = w.spawn(Position({ x: 395, y: 150 }), Collider({ shape: 'aabb', w: 10, h: 300, layer: WALL, mask: 0, static: true }))
    w.spawn(Position({ x: 100, y: 150 }), Collider({ shape: 'aabb', w: 20, h: 20, layer: WALL, mask: 0, static: true, sensor: true }))
    const hit = raycast(w, { x: 5, y: 150, dx: 1, dy: 0, maxDist: 500 })
    expect(hit?.id).toBe(post)
    expect(hit?.dist).toBeCloseTo(183, 9)
    expect([hit?.x, hit?.y, hit?.nx, hit?.ny]).toEqual([188, 150, -1, 0])
    const all = raycastAll(w, { x: 5, y: 150, dx: 1, dy: 0, maxDist: 500 })
    expect(all.map((h) => h.id)).toEqual([post, wall]) // 传感器不算几何
    expect(all[1]!.dist).toBeCloseTo(385, 9)
    expect(raycast(w, { x: 5, y: 150, dx: 1, dy: 0, maxDist: 100 })).toBeNull()
    expect(raycast(w, { x: 5, y: 150, dx: 1, dy: 0, maxDist: 500 }, layer(0))).toBeNull()
    expect(raycast(w, { x: 5, y: 150, dx: 2, dy: 0, maxDist: 100 })?.x).toBeCloseTo(188, 9) // 非单位方向：命中点一样
    expect(raycast(w, { x: 5, y: 150, dx: -1, dy: 0, maxDist: 500 })).toBeNull() // 反方向没有东西
  })

  it('射线：每个分支（变异测试抓出来的缺口）—— 四个入射面 / 对角 / 擦角 / 切线 / 非单位方向 / 零方向 / maxDist 边界', () => {
    type R = Parameters<typeof rayAabb>[0]
    const B = (dx: number, dy: number, x = 0, y = 0, maxDist = 1000): R => ({ x, y, dx, dy, maxDist })
    const box20 = (ray: R) => rayAabb(ray, 30, 30, 20, 20) // 盒子 20..40
    expect(box20(B(1, 0, 0, 30))).toEqual({ t: 20, nx: -1, ny: 0 })
    expect(box20(B(-1, 0, 60, 30))).toEqual({ t: 20, nx: 1, ny: 0 })
    expect(box20(B(0, 1, 30, 0))).toEqual({ t: 20, nx: 0, ny: -1 })
    expect(box20(B(0, -1, 30, 60))).toEqual({ t: 20, nx: 0, ny: 1 })
    expect(box20(B(1, 1, 0, 0))).toEqual({ t: 20, nx: -1, ny: 0 }) // 先进 x 面
    expect(box20(B(1, 1, 10, 0))).toEqual({ t: 20, nx: 0, ny: -1 }) // 先进 y 面（x 方向 t=10 已进入，y 面 t=20 才到）
    expect(box20(B(-1, -1, 60, 60))).toEqual({ t: 20, nx: 1, ny: 0 })
    const corner = box20(B(1, 1, 19.5, 19.5))
    expect([corner?.t, corner?.nx, corner?.ny]).toEqual([0.5, -1, 0]) // 斜着擦过左上角（tmin = tmax）
    expect(box20(B(2, 0, 0, 30))).toEqual({ t: 10, nx: -1, ny: 0 }) // 非单位方向：t 按方向计
    const inside = box20(B(1, 1, 30, 30))! // 起点在盒内：−方向（归一化，1 ulp 内）
    expect([inside.t, inside.nx, inside.ny]).toEqual([0, expect.closeTo(-Math.SQRT1_2, 12), expect.closeTo(-Math.SQRT1_2, 12)])
    expect(box20(B(0, 0, 30, 30))).toEqual({ t: 0, nx: 0, ny: 0 }) // 零方向 + 盒内
    expect([box20(B(0, 1, 0, 0)), box20(B(0, 1, 50, 0)), box20(B(1, 0, 0, 50)), box20(B(1, 0, 60, 30))]).toEqual([null, null, null, null]) // 平行错过 / 在后方（maxDist 在 raycast 层判）
    const C = (ray: R, cx = 30, cy = 0, r = 5) => rayCircle(ray, cx, cy, r)
    expect(C(B(-1, 0, 60, 0))).toEqual({ t: 25, nx: 1, ny: 0 })
    expect(C(B(0, -1, 30, 60))).toEqual({ t: 55, nx: 0, ny: 1 }) // 从 y=60 向上：命中顶部 (30, 5)，距离 55
    expect(C(B(0, -1, 30, 35))).toEqual({ t: 30, nx: 0, ny: 1 })
    expect(C(B(0, 1, 30, -35))).toEqual({ t: 30, nx: 0, ny: -1 }) // 从下方向上：命中底部 (30, −5)
    expect(C(B(0, 1, 30, 35))).toBeNull() // 圆在射线后方
    expect(C({ x: 0, y: 5, dx: 1, dy: 0, maxDist: 100 })).toEqual({ t: 30, nx: 0, ny: 1 }) // 相切（disc = 0）也算命中
    const diagC = C(B(1, 1, 25, -5))! // 斜着命中左上：t 按方向长度（√2）计，法线 = 命中点 − 圆心
    expect([diagC.t, diagC.nx, diagC.ny]).toEqual([expect.closeTo((Math.SQRT2 * 5 - 5) / Math.SQRT2, 12), expect.closeTo(-Math.SQRT1_2, 12), expect.closeTo(-Math.SQRT1_2, 12)])
    const cin = C(B(1, 1, 28, 0))! // 起点在圆内、对角
    expect([cin.t, cin.nx, cin.ny]).toEqual([0, expect.closeTo(-Math.SQRT1_2, 12), expect.closeTo(-Math.SQRT1_2, 12)])
    expect(C(B(2, 0, 0, 0))).toEqual({ t: 12.5, nx: -1, ny: 0 }) // 非单位方向
    expect(C(B(0, 0, 0, 0))).toBeNull() // 零方向
    const WALL = layer(2)
    const w = createWorld(defineScene({ name: 'ray2', systems: [], setup: (x) => void x }))
    w.spawn(Position({ x: 200, y: 150 }), Collider({ shape: 'circle', r: 12, layer: WALL, mask: 0, static: true }))
    w.spawn(Position({ x: 395, y: 150 }), Collider({ shape: 'aabb', w: 10, h: 300, layer: WALL, mask: 0, static: true }))
    expect(raycast(w, { x: 5, y: 150, dx: 1, dy: 0, maxDist: 183 })?.dist).toBe(183) // 命中距离恰好 = maxDist
    expect(raycast(w, { x: 5, y: 150, dx: 1, dy: 0, maxDist: 182.9 })).toBeNull()
    expect(raycastAll(w, { x: 5, y: 150, dx: 1, dy: 0, maxDist: 400 }).map((h) => [h.x, h.y])).toEqual([[188, 150], [390, 150]]) // 命中点
    // 斜向：从 (50, 300) 沿 (1, −1) 正好穿过中柱中心 → 命中在 (中心 − 12 × 单位方向)，法线 = (−√½, +√½)
    const diag = raycast(w, { x: 50, y: 300, dx: 1, dy: -1, maxDist: 500 }, WALL)!
    expect([diag.dist, diag.x, diag.y, diag.nx, diag.ny]).toEqual([expect.closeTo(150 - 12 / Math.SQRT2, 9), expect.closeTo(200 - 12 / Math.SQRT2, 9), expect.closeTo(150 + 12 / Math.SQRT2, 9), expect.closeTo(-Math.SQRT1_2, 12), expect.closeTo(Math.SQRT1_2, 12)])
    expect(raycast(w, { x: 50, y: 300, dx: 1, dy: -1, maxDist: 100 }, WALL)).toBeNull() // 100 个单位方向长度内没到
  })

  it('移动平台：pingpong 往返 + 端点停留；乘坐者被带走且保持 grounded；platformUnder 给出速度；快照回滚后路径状态一致', () => {
    const L = rig([], [{ collider: { shape: 'aabb', w: 40, h: 8, layer: layer(0) }, data: { points: [[100, 300], [100, 200]], speed: 50, mode: 'pingpong', wait: 0.5 } }])
    const w = createWorld(L.scene)
    w.step(1) // 平台从 (100, 300) 出发
    const moverId = onlyMover(w)
    const mp = w.get(moverId, MovingPlatform)!
    const mpPos = w.get(moverId, Position)!
    const top = (): number => mpPos.y - 4
    expect(mpPos.y).toBeCloseTo(300 - 50 / 60, 9)
    expect(mp.dist).toBeCloseTo(50 / 60, 9)
    // 玩家站上去（脚在顶面上方 0.5）
    L.ctrl().setPosition(100, top() - 15 - 0.5)
    w.step(1)
    expect(L.ctrl().grounded).toBe(true)
    expect(platformUnder(w, L.player())?.id).toBe(moverId)
    const y0 = L.ctrl().position.y
    const py0 = mpPos.y
    w.step(30) // 0.5 s：平台上升 25 px，玩家被带走同样的距离
    expect(mpPos.y - py0).toBeCloseTo(-25, 9)
    expect(L.ctrl().position.y - y0).toBeCloseTo(mpPos.y - py0, 9)
    expect(L.ctrl().grounded).toBe(true)
    const info = platformUnder(w, L.player())
    expect(info?.id).toBe(moverId)
    expect(info?.vy).toBeCloseTo(-50, 6)
    expect(info?.vx).toBe(0)
    // 再走约 88 步（一共 2 s）到顶：停 0.5 s（浮点累计可能差一步，所以用循环等它停下）
    let guard = 0
    while (mp.pause === 0 && guard++ < 100) w.step()
    expect(guard).toBeLessThan(100)
    expect(mpPos.y).toBeCloseTo(200, 6)
    expect(mp.dir).toBe(-1)
    expect(mp.pause).toBeGreaterThan(0)
    expect(mp.vy).toBe(0)
    expect(platformUnder(w, L.player())?.vy).toBe(0)
    expect(L.ctrl().grounded).toBe(true)
    guard = 0
    while (mp.pause > 0 && guard++ < 40) w.step() // 停留结束
    expect(guard).toBeLessThan(40)
    expect(mp.pause).toBe(0)
    w.step(30)
    expect(mp.dir).toBe(-1)
    expect(mpPos.y).toBeCloseTo(225, 1)
    expect(L.ctrl().position.y).toBeCloseTo(225 - 4 - 15, 1)
    // 快照 → 再走 20 → 回滚 → 再走 20：哈希一致（路径状态在组件里，不需要回填任何对象）
    const snap = w.snapshot()
    w.step(20)
    const h1 = w.hash()
    w.restore(snap)
    L.ctrl().restore()
    w.step(20)
    expect(w.hash()).toBe(h1)
  })

  it('移动平台：loop 闭环 + advancePlatforms 返回移动数', () => {
    const scene = defineScene({
      name: 'lp',
      systems: [platformSystem()],
      setup(world) {
        world.spawn(Position({ x: 0, y: 0 }), Collider({ shape: 'aabb', w: 20, h: 6, layer: layer(0) }), MovingPlatform({ points: [[10, 10], [110, 10], [110, 60], [10, 60]], speed: 100, mode: 'loop' }))
      },
    })
    const w = createWorld(scene)
    const id = onlyMover(w)
    const p = w.get(id, Position)!
    expect(advancePlatforms(w)).toBe(1)
    expect(p.x).toBeCloseTo(10 + 100 / 60, 9)
    expect(p.y).toBe(10)
    w.step(59) // 一共 60 次推进 = 100 px：到第一个拐角 (110, 10)
    const mp = w.get(id, MovingPlatform)!
    expect(mp.dist).toBeCloseTo(100, 6)
    expect(p.x).toBeCloseTo(110, 6)
    expect(p.y).toBeCloseTo(10, 6)
    w.step(30) // 再走 50 px：到 (110, 60)
    expect(p.y).toBeCloseTo(60, 6)
    w.step(90) // 再走 150：绕回起点
    expect(((mp.dist % 300) + 300) % 300).toBeLessThan(1e-6)
    expect(p.x).toBeCloseTo(10, 6)
    expect(p.y).toBeCloseTo(10, 6)
  })
})
