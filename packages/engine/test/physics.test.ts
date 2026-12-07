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
    // 深度恰好 1 / dx = 0 但取 x 轴 / 圆心几乎重合：边界常数的变异要能被抓住（变异测试抓出来的缺口）
    expect(overlap(box(0, 0, 10, 10), box(9, 0, 10, 10))).toEqual({ nx: 1, ny: 0, depth: 1 })
    expect(overlap(box(0, 0, 10, 10), box(0, 9, 10, 10))).toEqual({ nx: 0, ny: 1, depth: 1 })
    expect(overlap(circle(0, 0, 5), circle(9, 0, 5))).toEqual({ nx: 1, ny: 0, depth: 1 })
    expect(overlap(box(0, 0, 10, 10), circle(9, 0, 5))).toEqual({ nx: 1, ny: 0, depth: 1 })
    expect(overlap(box(0, 0, 2, 20), box(0, 1, 2, 20))).toEqual({ nx: 1, ny: 0, depth: 2 }) // 又窄又高、dx = 0 但 px < py：取 x 轴，dx 不小于 0 → +x
    expect(overlap(box(0, 0, 2, 20), box(1, 0, 2, 20))).toEqual({ nx: 1, ny: 0, depth: 1 }) // dy = 0 取 x 轴（px = 1 < py = 20）
    const near = overlap(circle(0, 0, 5), circle(1e-10, 0, 5))! // 几乎重合：d < 1e-9 → (+1, 0)
    expect([near.nx, near.ny, near.depth]).toEqual([1, 0, expect.closeTo(10, 9)])
    expect(overlap(box(0, 0, 10, 10), circle(1e-10, 1e-10, 5))).toEqual({ nx: 1, ny: 0, depth: 5 }) // 圆心几乎在盒中心
    expect(pairKey(3, 3)).toBe('3,3')
    // 第二轮变异测试的缺口：dy = 0 且 px = py（两个盒子重合）→ y 轴、dy 不小于 0 → +y；AABB 与圆恰好相切 → null
    expect(overlap(box(0, 0, 10, 10), box(0, 0, 10, 10)), '完全重合：px = py 取 y 轴，dy = 0 → +y').toEqual({ nx: 0, ny: 1, depth: 10 })
    expect(overlap(box(0, 0, 10, 10), circle(10, 0, 5)), '圆恰好切在盒边上：depth = 0 → null').toBeNull()
    expect(overlap(circle(10, 0, 5), box(0, 0, 10, 10)), '反过来也一样').toBeNull()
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

  it('横向相邻 / 斜对角的实体也能配上对（宽相包围盒两个轴都要对）', () => {
    const { w, log } = world()
    const a = put(w, 0, 0, { shape: 'aabb', w: 10, h: 10, layer: layer(0), mask: 0xff }, 'a')
    const b = put(w, 8, 0, { shape: 'aabb', w: 10, h: 10, layer: layer(0), mask: 0xff }, 'b') // 右边
    const c = put(w, 8, 8, { shape: 'aabb', w: 10, h: 10, layer: layer(0), mask: 0xff }, 'c') // 斜对角
    const far = put(w, 40, 0, { shape: 'aabb', w: 10, h: 10, layer: layer(0), mask: 0xff }, 'far') // 不接触
    w.step()
    const pairs = new Set(log.filter((e) => e.phase === 'begin').map((e) => e.pair))
    expect([pairs.has(pairKey(a, b)), pairs.has(pairKey(a, c)), pairs.has(pairKey(b, c)), pairs.has(pairKey(a, far))]).toEqual([true, true, true, false])
    const e = log.find((x) => x.phase === 'begin' && x.pair === pairKey(a, b))!
    expect([e.nx, e.ny, e.depth], '横向：法线 +x，深度 2').toEqual([1, 0, 2])
  })

  it('跨空间格的一对也要配上（宽相包围盒必须是完整的半宽 / 半高：曾只有中心一侧也能过）', () => {
    for (const axis of ['x', 'y'] as const) {
      const { w, log } = world()
      const c = w.spatialCellSize // 格子边界
      // a 占 [c − 9, c + 1]，b 占 [c, c + 10]：重叠 1 px，但中心分落两个格子
      const at = (n: number) => (axis === 'x' ? { x: n, y: 0 } : { x: 0, y: n })
      const a = put(w, at(c - 4).x, at(c - 4).y, { shape: 'aabb', w: 10, h: 10, layer: layer(0), mask: 0xff }, 'a')
      const b = put(w, at(c + 5).x, at(c + 5).y, { shape: 'aabb', w: 10, h: 10, layer: layer(0), mask: 0xff }, 'b')
      w.step()
      expect(log.filter((e) => e.phase === 'begin').map((e) => e.pair), `${axis} 轴跨格`).toEqual([pairKey(a, b)])
    }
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

  it('对 AABB 四个方向都停在 skin 处（向左 / 向上曾把半径加错侧：距离大 2r，角色穿进方块到中心贴面才停）', () => {
    for (const [bx, by] of [
      [25, 0],
      [-25, 0],
      [0, 25],
      [0, -25],
    ] as const) {
      let ctrl!: TopDownController2D
      const scene = defineScene({
        name: 'td4',
        systems: [],
        setup(world) {
          world.spawn(Position({ x: bx, y: by }), Collider({ shape: 'aabb', w: 10, h: 10, layer: layer(0), static: true }))
          const id = world.spawn(Position({ x: 0, y: 0 }), Velocity())
          ctrl = new TopDownController2D(world, id, { radius: 10, skin: 0.01, mask: 0xffffffff })
        },
      })
      createWorld(scene, { collision: false })
      const r = ctrl.move(bx * 4, by * 4)
      const stop = Math.sign(bx + by) * (25 - 5 - 10 - 0.01) // 迎面 20 − 半径 10 − skin
      expect([r.position.x, r.position.y, r.hittingWall, r.collided], `方块 (${bx}, ${by})`).toEqual([bx === 0 ? 0 : stop, by === 0 ? 0 : stop, true, true])
    }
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
    expect(box20(B(1, 0, 39.5, 30)), '起点在盒内、离出口面不到 1：仍是 t = 0 的命中（不是 null）').toEqual({ t: 0, nx: -1, ny: 0 })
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
    expect(C(B(1, 0, 24.5, 0))).toEqual({ t: 0.5, nx: -1, ny: 0 })
    // 方向缩放：t 按方向的长度计（px / |dir|）—— slab 里每个除法 / 乘法 / 符号都要踩到（变异测试抓出来的缺口）
    for (const [dx, dy, x, y, face] of [
      [1, 0, 0, 30, '-x'],
      [-1, 0, 60, 30, '+x'],
      [0, 1, 30, 0, '-y'],
      [0, -1, 30, 60, '+y'],
    ] as const) {
      for (const k of [2, 0.5, 3]) {
        const r = box20({ x, y, dx: dx * k, dy: dy * k, maxDist: 1000 })!
        const n = face === '-x' ? [-1, 0] : face === '+x' ? [1, 0] : face === '-y' ? [0, -1] : [0, 1]
        expect([r.t, r.nx, r.ny], `dir (${dx * k}, ${dy * k}) 从 ${face} 面`).toEqual([20 / k, n[0], n[1]])
      }
    }
    // 对角 + 缩放：先进哪个面由距离决定，与缩放无关
    expect(box20(B(2, 2, 0, 0))).toEqual({ t: 10, nx: -1, ny: 0 })
    expect(box20(B(1, 2, 10, 0))).toEqual({ t: 10, nx: -1, ny: 0 }) // x 面 (20−10)/1 = 10 先到；y 面 20/2 = 10 不比它大 → 平手取 x
    expect(box20(B(1, 4, 18, 0))).toEqual({ t: 5, nx: 0, ny: -1 }) // y 面 20/4 = 5 > x 面 (20−18)/1 = 2 → 先进 y 面
    expect(box20(B(-2, -2, 60, 60))).toEqual({ t: 10, nx: 1, ny: 0 })
    const WALL = layer(2)
    const w = createWorld(defineScene({ name: 'ray2', systems: [], setup: (x) => void x }))
    w.spawn(Position({ x: 200, y: 150 }), Collider({ shape: 'circle', r: 12, layer: WALL, mask: 0, static: true }))
    w.spawn(Position({ x: 395, y: 150 }), Collider({ shape: 'aabb', w: 10, h: 300, layer: WALL, mask: 0, static: true }))
    expect(raycast(w, { x: 5, y: 150, dx: 1, dy: 0, maxDist: 183 })?.dist).toBe(183) // 命中距离恰好 = maxDist
    expect(raycast(w, { x: 5, y: 150, dx: 1, dy: 0, maxDist: 182.9 })).toBeNull()
    let postId = -1
    w.query(Position, Collider, (id, _p, c) => {
      if (c.shape === 'circle') postId = id
    })
    expect(raycastAll(w, { x: 5, y: 150, dx: 1, dy: 0, maxDist: 100 }, WALL), 'raycastAll 也遵守 maxDist：不到柱子的射线没有命中').toEqual([])
    expect(raycastAll(w, { x: 5, y: 150, dx: 1, dy: 0, maxDist: 200 }, WALL).map((h) => h.id), 'maxDist 内只有柱子').toEqual([postId])
    expect(raycastAll(w, { x: 5, y: 150, dx: 1, dy: 0, maxDist: 400 }).map((h) => [h.x, h.y])).toEqual([[188, 150], [390, 150]]) // 命中点
    // 斜向：从 (50, 300) 沿 (1, −1) 正好穿过中柱中心 → 命中在 (中心 − 12 × 单位方向)，法线 = (−√½, +√½)
    const diag = raycast(w, { x: 50, y: 300, dx: 1, dy: -1, maxDist: 500 }, WALL)!
    expect([diag.dist, diag.x, diag.y, diag.nx, diag.ny]).toEqual([expect.closeTo(150 - 12 / Math.SQRT2, 9), expect.closeTo(200 - 12 / Math.SQRT2, 9), expect.closeTo(150 + 12 / Math.SQRT2, 9), expect.closeTo(-Math.SQRT1_2, 12), expect.closeTo(Math.SQRT1_2, 12)])
    expect(raycast(w, { x: 50, y: 300, dx: 1, dy: -1, maxDist: 100 }, WALL)).toBeNull() // 100 个单位方向长度内没到
  })

  it('射线：恰好相等的边界（第二轮变异测试的缺口）—— 贴面滑行 / 盒子恰在身后 / 擦角 / 起点在面上 / 起点在圆上 / 同距离取先查到的 / 没命中不进 raycastAll / 三个以上升序', () => {
    type R = Parameters<typeof rayAabb>[0]
    const B = (dx: number, dy: number, x = 0, y = 0, maxDist = 1000): R => ({ x, y, dx, dy, maxDist })
    const box20 = (ray: R) => rayAabb(ray, 30, 30, 20, 20) // 盒子 20..40
    // 贴面滑行：起点 x 恰在左面（20）上、与面平行 → 仍命中（t = 到顶面的距离）；在右面（40）上同理；沿顶面 / 底面滑行同理
    expect(box20(B(0, 1, 20, 0)), '沿左面下滑').toEqual({ t: 20, nx: 0, ny: -1 })
    expect(box20(B(0, 1, 40, 0)), '沿右面下滑').toEqual({ t: 20, nx: 0, ny: -1 })
    expect(box20(B(1, 0, 25, 20)), '沿顶面右行：起点在盒的边上 → t = 0、法线 = −方向').toEqual({ t: 0, nx: -1, ny: 0 })
    expect(box20(B(1, 0, 25, 40)), '沿底面右行').toEqual({ t: 0, nx: -1, ny: 0 })
    expect(box20(B(0, 1, 20.001, 0)), '离左面 0.001：命中').toEqual({ t: 20, nx: 0, ny: -1 })
    expect(box20(B(0, 1, 19.999, 0)), '左面外 0.001：null').toBeNull()
    // 盒子恰在身后、面与起点重合：tmax = 0 不算"在身后"（边界算命中，与 shapeContainsPoint 含边界一致）
    expect(rayAabb(B(1, 0, 0, 30), -10, 30, 20, 20), '起点在盒的右面上、朝外走').toEqual({ t: 0, nx: -1, ny: 0 })
    // 擦角：tmin = tmax（射线从 (0, 20) 沿 (1, 1) 恰好经过角 (20, 40)）
    expect(box20(B(1, 1, 0, 20)), '恰好擦过角').toEqual({ t: 20, nx: -1, ny: 0 })
    // 起点恰在近面（面上）上、斜着走：t = 0、法线 = 面法线（不是 −方向）
    expect(box20(B(1, 1, 20, 30)), '起点在左面上').toEqual({ t: 0, nx: -1, ny: 0 })
    // 起点恰在圆上（c = 0）、斜着走：t = 0、法线 = −方向（不是命中点 − 圆心）
    const onCircle = rayCircle(B(1, 1, 0, 0), 5, 0, 5)!
    expect([onCircle.t, onCircle.nx, onCircle.ny]).toEqual([0, expect.closeTo(-Math.SQRT1_2, 12), expect.closeTo(-Math.SQRT1_2, 12)])
    const w = createWorld(defineScene({ name: 'ray3', systems: [], setup: (x) => void x }))
    const box = (x: number, y: number, ww: number, hh: number) => w.spawn(Position({ x, y }), Collider({ shape: 'aabb', w: ww, h: hh, layer: layer(0), mask: 0, static: true }))
    // 同距离的两个：取先查到的（id 小的）
    const t1 = box(100, 100, 10, 10)
    const t2 = box(100, 100, 10, 10)
    expect(raycast(w, { x: 0, y: 100, dx: 1, dy: 0, maxDist: 100 })?.id, '同距离取先查到的').toBe(Math.min(t1, t2))
    // 三个以上：按距离升序（比较函数写错时两个元素碰巧也对，三个才露馅）
    const far = [box(100, 200, 10, 10), box(130, 200, 10, 10), box(160, 200, 10, 10)]
    expect(raycastAll(w, { x: 0, y: 200, dx: 1, dy: 0, maxDist: 200 }).map((h) => [h.id, h.dist]), '升序').toEqual([[far[0], 95], [far[1], 125], [far[2], 155]])
    // 查询框里但没被射线碰到的：不进结果
    box(50, 200 + 1.75, 10, 2.5) // y 200.5..203：查询框外扩 1 px 能碰到的，射线（y = 200）碰不到
    expect(raycastAll(w, { x: 0, y: 200, dx: 1, dy: 0, maxDist: 90 }), '没命中不进 raycastAll').toEqual([])
    expect(raycast(w, { x: 0, y: 200, dx: 1, dy: 0, maxDist: 90 }), 'raycast 同理').toBeNull()
  })

  it('射线与窄相的其余边界（第二轮变异测试的缺口）：竖直贴边不算相交；containsPoint 的下边缘；零方向起点在圆内；查询框 1 px 外扩接得住贴着射线的薄片；raycastAll 的斜向命中点', () => {
    expect(overlap(box(0, 0, 10, 10), box(0, 10, 10, 10)), '上下贴边不算').toBeNull()
    expect(overlap(box(0, 0, 10, 10), box(0, -10, 10, 10)), '上下贴边不算（反向）').toBeNull()
    expect([shapeContainsPoint(box(0, 0, 10, 10), 0, -5), shapeContainsPoint(box(0, 0, 10, 10), 0, -5.001)], '下边缘含、再往下不含').toEqual([true, false])
    expect([shapeContainsPoint(box(0, 0, 10, 10), -5, 0), shapeContainsPoint(box(0, 0, 10, 10), 5, 0)], '左右边缘都含').toEqual([true, true])
    expect(rayCircle({ x: 28, y: 0, dx: 0, dy: 0, maxDist: 100 }, 30, 0, 5), '零方向：起点在圆内也不算命中（方向没有长度）').toBeNull()
    const w = createWorld(defineScene({ name: 'ray4', systems: [], setup: (x) => void x }))
    w.spawn(Position({ x: 50, y: 0 }), Collider({ shape: 'aabb', w: 20, h: 1, layer: layer(0), mask: 0, static: true })) // 贴着射线的薄片：包围盒外扩的 1 px 要两个方向都外扩
    const thin = raycast(w, { x: 0, y: 0, dx: 1, dy: 0, maxDist: 100 })
    expect([thin?.x, thin?.y, thin?.nx, thin?.ny], '薄片命中在左面').toEqual([40, 0, -1, 0])
    // 上缘恰好贴着射线的薄片（y 0..1）：含边界 → 命中；查询框向上外扩的 1 px 不能少
    w.spawn(Position({ x: 30, y: 1 }), Collider({ shape: 'aabb', w: 6, h: 2, layer: layer(0), mask: 0, static: true }))
    const under = raycast(w, { x: 0, y: 0, dx: 1, dy: 0, maxDist: 100 })
    expect([under?.x, under?.y, under?.nx, under?.ny], '贴着射线下缘的薄片：命中在左面（y 贴边也算）').toEqual([27, 0, -1, 0])
    // raycastAll 的 maxDist 边界：恰好 = maxDist 的命中也算（与 raycast 一致）
    const atMax = raycastAll(w, { x: 0, y: 0, dx: 1, dy: 0, maxDist: 27 })
    expect(atMax.map((h) => h.x), '命中距离恰好 = maxDist').toEqual([27])
    // 同一格子里按"远的先 spawn"放三个：候选顺序是降序的，排序必须真的按距离
    const w3 = createWorld(defineScene({ name: 'ray5', systems: [], setup: (x) => void x }))
    const far = [50, 30, 10].map((x) => w3.spawn(Position({ x, y: 0 }), Collider({ shape: 'aabb', w: 4, h: 4, layer: layer(0), mask: 0, static: true })))
    expect(raycastAll(w3, { x: 0, y: 0, dx: 1, dy: 0, maxDist: 100 }).map((h) => [h.id, h.dist]), '降序候选 → 升序结果').toEqual([[far[2], 8], [far[1], 28], [far[0], 48]])
    // 向左的射线：查询框的左缘 = 终点 − 1；恰好贴着终点的那块薄片要进候选（命中距离 = maxDist）
    const w4 = createWorld(defineScene({ name: 'ray6', systems: [], setup: (x) => void x }))
    w4.spawn(Position({ x: 39, y: 0 }), Collider({ shape: 'aabb', w: 2, h: 2, layer: layer(0), mask: 0, static: true })) // x 38..40
    const end = raycast(w4, { x: 100, y: 0, dx: -1, dy: 0, maxDist: 60 })
    expect([end?.x, end?.dist, end?.nx], '向左：终点恰好碰到的薄片').toEqual([40, 60, 1])
    w.spawn(Position({ x: 100, y: 100 }), Collider({ shape: 'aabb', w: 20, h: 20, layer: layer(0), mask: 0, static: true }))
    const diagAll = raycastAll(w, { x: 0, y: 0, dx: 1, dy: 1, maxDist: 200 })
    expect(diagAll.map((h) => [h.x, h.y]), 'raycastAll 斜向的命中点（x 与 y 都按方向算）').toEqual([[90, 90]])
    const diagThin = raycastAll(w, { x: 50, y: -50, dx: 0, dy: 1, maxDist: 100 }, layer(0))
    expect(diagThin.map((h) => [h.x, h.y, h.ny]), '竖直射线命中薄片：y 命中点').toEqual([[50, -0.5, -1]])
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

describe('CharacterController2D 对圆形障碍 / collided 标志 / 移动平台的边角（变异测试抓出来的缺口）', () => {
  function rigCircle(obstacle: { x: number; y: number; r: number }, start: { x: number; y: number }) {
    let ctrl!: CharacterController2D
    let player = 0
    const scene = defineScene({
      name: 'cs',
      systems: [
        defineSystem('sim', 'p', (world, dt) => {
          ctrl.setVelocity(world.input.axes.x * 100, world.input.axes.y * 100)
          ctrl.move(ctrl.velocity.x * dt, ctrl.velocity.y * dt, dt)
        }),
      ],
      setup(world) {
        world.spawn(Position({ x: obstacle.x, y: obstacle.y }), Collider({ shape: 'circle', r: obstacle.r, layer: layer(0), static: true }))
        player = world.spawn(Position({ x: start.x, y: start.y }), Velocity(), CharacterState())
        ctrl = new CharacterController2D(world, player, { width: 20, height: 30, coyoteTime: 0.1, jumpBufferTime: 0.12, jumpCutMultiplier: 0.45 })
      },
    })
    return { scene, ctrl: () => ctrl, player: () => player }
  }

  it('AABB 角色扫掠 vs 圆：从左 / 从上 / 从下 / 斜向 / 相切不算 / 已重叠可脱离；精确接触距离', () => {
    // 圆 r=10 在 (200, 100)；角色 20×30。从左侧沿 +x 走：接触时角色右缘 = 200 − 10 → 中心 x = 180（再退 skin）
    const L = rigCircle({ x: 200, y: 100, r: 10 }, { x: 100, y: 100 })
    createWorld(L.scene)
    const r = L.ctrl().move(500, 0, 1)
    expect([r.position.x, r.hittingWall, r.collided]).toEqual([180 - 0.01, true, true])
    // 从上方沿 +y 走：角色底缘触到圆顶 y = 90 → 中心 y = 75
    const T = rigCircle({ x: 200, y: 100, r: 10 }, { x: 200, y: 0 })
    createWorld(T.scene)
    const r2 = T.ctrl().move(0, 500, 1)
    expect([r2.position.y, r2.grounded]).toEqual([75 - 0.01, true])
    // 从下方沿 −y 走：撞顶
    const B = rigCircle({ x: 200, y: 100, r: 10 }, { x: 200, y: 300 })
    createWorld(B.scene)
    const r3 = B.ctrl().move(0, -500, 1)
    expect([r3.hittingCeiling, r3.position.y]).toEqual([true, expect.closeTo(125.01, 9)])
    // 横向错开到刚好相切：扫掠把角色前缘当作半径 = 半宽（10）的圆，gap = rr = 20 → |sf − fixed| = 35 时不碰（>=）
    const G = rigCircle({ x: 200, y: 100, r: 10 }, { x: 100, y: 135 })
    createWorld(G.scene)
    const r5 = G.ctrl().move(500, 0, 1)
    expect([r5.position.x, r5.hittingWall]).toEqual([600, false])
    // 略小于相切（offset 25 → gap 10）：reach = √(20² − 10²) ≈ 17.3 → 在 x ≈ 182.67 停下
    const G2 = rigCircle({ x: 200, y: 100, r: 10 }, { x: 100, y: 125 })
    createWorld(G2.scene)
    const r7 = G2.ctrl().move(500, 0, 1)
    expect([r7.position.x, r7.hittingWall]).toEqual([expect.closeTo(200 - Math.sqrt(300) - 0.01, 9), true])
    // 已重叠（gap ≤ 0）：允许脱离 —— 从圆心往右走不被挡住
    const O = rigCircle({ x: 200, y: 100, r: 10 }, { x: 200, y: 100 })
    createWorld(O.scene)
    const r6 = O.ctrl().move(50, 0, 1)
    expect([r6.position.x, r6.hittingWall]).toEqual([250, false])
    // 圆在角色运动方向的后方：不算（dist < 0 → null）
    const behind = rigCircle({ x: 50, y: 100, r: 10 }, { x: 100, y: 100 })
    createWorld(behind.scene)
    expect(behind.ctrl().move(50, 0, 1).hittingWall).toBe(false)
  })

  it('collided 只在本 tick 落地 / 撞墙 / 撞顶时为 true；已在地面上继续推为 false', () => {
    const L = rigCircle({ x: 5000, y: 5000, r: 1 }, { x: 100, y: 300 })
    const w = createWorld(L.scene, { collision: false })
    w.spawn(Position({ x: 400, y: 400 }), Collider({ shape: 'aabb', w: 800, h: 40, layer: layer(0), static: true }))
    const r1 = L.ctrl().move(0, 200, 1) // 落地
    expect([r1.grounded, r1.collided]).toEqual([true, true])
    const r2 = L.ctrl().move(0, 5, 1) // 已在地面上继续向下推：没有新的接触
    expect([r2.grounded, r2.collided]).toEqual([true, false])
    L.ctrl().move(0, -200, 1) // 起跳（上升不算接触；grounded 是粘性的，直到下一次向下扫掠重新探测）
    L.ctrl().move(0, 1, 1)
    expect(L.ctrl().grounded, '空中：向下探一小步后 grounded 清掉').toBe(false)
    expect(L.ctrl().move(0, 500, 1).collided, '落回地面：又一次落地').toBe(true)
    expect(L.ctrl().move(0, 5, 1).collided).toBe(false)
  })

  it('乘坐判定：静态体 / 传感器 / 其他平台不被带走；动态圆会被带走；平台没有 aabb 碰撞体时 platformUnder 为 null', () => {
    const scene = defineScene({
      name: 'rd',
      systems: [platformSystem()],
      setup(world) {
        world.spawn(Position({ x: 0, y: 0 }), Collider({ shape: 'aabb', w: 40, h: 8, layer: layer(0) }), MovingPlatform({ points: [[100, 100], [100, 50]], speed: 60, mode: 'pingpong' }), Tag({ value: 'plat' }))
        world.spawn(Position({ x: 90, y: 100 - 4 - 5 }), Collider({ shape: 'aabb', w: 10, h: 10, layer: layer(0), static: true }), Tag({ value: 'crate' }))
        world.spawn(Position({ x: 110, y: 100 - 4 - 5 }), Collider({ shape: 'aabb', w: 10, h: 10, layer: layer(0), sensor: true }), Tag({ value: 'sensor' }))
        world.spawn(Position({ x: 95, y: 100 - 4 - 12 }), Collider({ shape: 'aabb', w: 12, h: 12, layer: layer(0) }), MovingPlatform({ points: [[95, 84], [95, 84]], speed: 0 }), Tag({ value: 'stacked' }))
        world.spawn(Position({ x: 105, y: 100 - 4 - 6 }), Collider({ shape: 'circle', r: 6, layer: layer(0) }), Tag({ value: 'ball' }))
      },
    })
    const w = createWorld(scene)
    const id = (tag: string): number => {
      let x = -1
      w.query(Tag, (i, t) => {
        if (t.value === tag) x = i
      })
      return x
    }
    w.step(1) // 平台就位 (100, 100 − 1)
    const before = { crate: w.get(id('crate'), Position)!.y, sensor: w.get(id('sensor'), Position)!.y, stacked: w.get(id('stacked'), Position)!.y, ball: w.get(id('ball'), Position)!.y }
    w.step(30) // 平台上升 30 px
    expect([w.get(id('crate'), Position)!.y, w.get(id('sensor'), Position)!.y, w.get(id('stacked'), Position)!.y], '静态体 / 传感器 / 其他平台不被带走').toEqual([before.crate, before.sensor, before.stacked])
    expect(w.get(id('ball'), Position)!.y, '动态圆站在平台上：被带走').toBeCloseTo(before.ball - 30, 6)
    expect([platformUnder(w, id('crate')), platformUnder(w, id('sensor')), platformUnder(w, id('stacked'))], '静态体 / 传感器 / 平台本身：platformUnder 不认').toEqual([null, null, null])
    expect(platformUnder(w, id('ball'))?.id, '动态圆：platformUnder 认').toBe(id('plat'))
    // 平台没有 aabb 碰撞体 → platformUnder 为 null、不带走任何人；平台自己照常走
    const scene2 = defineScene({
      name: 'rd2',
      systems: [platformSystem()],
      setup(world) {
        world.spawn(Position({ x: 0, y: 0 }), Collider({ shape: 'circle', r: 20, layer: layer(0) }), MovingPlatform({ points: [[100, 100], [100, 60]], speed: 60 }), Tag({ value: 'roundPlatform' }))
        world.spawn(Position({ x: 100, y: 100 - 20 - 5 }), Collider({ shape: 'aabb', w: 10, h: 10, layer: layer(0) }), Tag({ value: 'rider' }))
      },
    })
    const w2 = createWorld(scene2)
    w2.step(1)
    let rider = -1
    let plat = -1
    w2.query(Tag, (i, t) => {
      if (t.value === 'rider') rider = i
      if (t.value === 'roundPlatform') plat = i
    })
    const y0 = w2.get(rider, Position)!.y
    w2.step(10)
    expect([w2.get(rider, Position)!.y, platformUnder(w2, rider)?.id], '圆形碰撞体的平台：不算乘坐面').toEqual([y0, undefined])
    expect(w2.get(plat, Position)!.y).toBeCloseTo(100 - 11, 6)
  })

  it('pingpong 完整一圈：到底 → 反向 → 回到起点 → 再反向（dir 仍是 ±1，速度不变）', () => {
    const scene = defineScene({
      name: 'pp',
      systems: [platformSystem()],
      setup(world) {
        world.spawn(Position({ x: 0, y: 0 }), Collider({ shape: 'aabb', w: 10, h: 6, layer: layer(0) }), MovingPlatform({ points: [[10, 10], [10, 40]], speed: 60, mode: 'pingpong' }), Tag({ value: 'pp' }))
      },
    })
    const w = createWorld(scene)
    let pp = -1
    w.query(Tag, (i, t) => {
      if (t.value === 'pp') pp = i
    })
    w.step(30) // 30 px：到底 (10, 40)
    expect([w.get(pp, Position)!.y, w.get(pp, MovingPlatform)!.dir]).toEqual([40, -1])
    w.step(30) // 回到起点：再反向，dir 回到 1（不是 2）
    expect([w.get(pp, Position)!.y, w.get(pp, MovingPlatform)!.dir]).toEqual([10, 1])
    w.step(15)
    expect(w.get(pp, Position)!.y, '反向后再上去：速度仍是 60 px/s').toBeCloseTo(25, 6)
  })

  it('退化路径不崩：单点（total = 0）停在原点；零长段跳过；多段开放路径的端点 / 中间点', () => {
    const scene = defineScene({
      name: 'deg',
      systems: [platformSystem()],
      setup(world) {
        world.spawn(Position({ x: 0, y: 0 }), Collider({ shape: 'aabb', w: 10, h: 6, layer: layer(0) }), MovingPlatform({ points: [[200, 200]], speed: 60, mode: 'pingpong' }), Tag({ value: 'single' }))
        world.spawn(Position({ x: 0, y: 0 }), Collider({ shape: 'aabb', w: 10, h: 6, layer: layer(0) }), MovingPlatform({ points: [[300, 300], [300, 300], [300, 340]], speed: 60, mode: 'pingpong' }), Tag({ value: 'zero' }))
        world.spawn(Position({ x: 0, y: 0 }), Collider({ shape: 'aabb', w: 10, h: 6, layer: layer(0) }), MovingPlatform({ points: [[400, 400], [440, 400], [440, 440]], speed: 80, mode: 'pingpong' }), Tag({ value: 'poly' }))
      },
    })
    const w = createWorld(scene)
    const id = (tag: string): number => {
      let x = -1
      w.query(Tag, (i, t) => {
        if (t.value === tag) x = i
      })
      return x
    }
    w.step(30)
    expect([w.get(id('single'), Position)!.x, w.get(id('single'), Position)!.y], '单点路径：停在原点').toEqual([200, 200])
    expect([w.get(id('zero'), Position)!.x, w.get(id('zero'), Position)!.y], '零长段在前：0.5 s 走 30 px → (300, 330)').toEqual([300, 330])
    expect([w.get(id('poly'), Position)!.x, w.get(id('poly'), Position)!.y], '多段开放路径：0.5 s 走 40 → 第一个拐点 (440, 400)').toEqual([440, 400])
    w.step(15) // 45 步：zero 45 px → 到底 (340) 反向 5 px；poly 60 px → 过拐点 20 px
    expect([w.get(id('zero'), Position)!.y, w.get(id('zero'), MovingPlatform)!.dir], '零长段 + pingpong：到底 (340) 反向').toEqual([335, -1])
    expect([w.get(id('poly'), Position)!.x, w.get(id('poly'), Position)!.y], '第二个拐点前：(440, 420)').toEqual([440, expect.closeTo(420, 9)])
    w.step(16) // 61 步：zero 61 px → 回 21 → 319；poly 81 px > 80 → 到底 (440, 440) 并反向（刚好 80 时是浮点边界，多走一步）
    expect(w.get(id('zero'), Position)!.y, 'zero 回程中').toBe(319)
    expect([w.get(id('poly'), Position)!.x, w.get(id('poly'), Position)!.y, w.get(id('poly'), MovingPlatform)!.dir], '多段路径走完：末点 (440, 440)，dir 反向').toEqual([440, 440, -1])
    w.step(14) // 75 步：poly 回 14 × 80/60 ≈ 18.7 px → 第二段上 (440, 421.3)
    expect([w.get(id('poly'), Position)!.x, w.get(id('poly'), Position)!.y], '回程经过第二段').toEqual([440, expect.closeTo(440 - (14 * 80) / 60, 9)])
  })
})

describe('第二轮变异测试的缺口：边界比较 / 没碰到不算撞 / 乘坐与探地的容差边缘', () => {
  // 一个只带碰撞体的角色 + 若干静态障碍，直接驱动控制器（没有系统、没有重力）
  function rig(start: { x: number; y: number }, obstacles: Array<{ x: number; y: number; c: Record<string, unknown> }>, size = { width: 16, height: 16 }) {
    let ctrl!: CharacterController2D
    const scene = defineScene({
      name: 'edge',
      systems: [],
      setup(world) {
        for (const o of obstacles) world.spawn(Position({ x: o.x, y: o.y }), Collider({ layer: layer(0), static: true, ...o.c } as never))
        const id = world.spawn(Position({ x: start.x, y: start.y }), Velocity(), CharacterState())
        ctrl = new CharacterController2D(world, id, { ...size, coyoteTime: 0.1, jumpBufferTime: 0.12, jumpCutMultiplier: 0.45 })
      },
    })
    const w = createWorld(scene, { collision: false })
    return { w, ctrl: () => ctrl }
  }
  const boxAt = (x: number, y: number, w: number, h: number, extra: Record<string, unknown> = {}) => ({ x, y, c: { shape: 'aabb', w, h, ...extra } })
  const circleAt = (x: number, y: number, r: number) => ({ x, y, c: { shape: 'circle', r } })

  it('hasQueuedJump：没有缓冲时为 false（计时器 ≥ 0，> 不能写成 >=）；缓冲过期后也是 false', () => {
    const L = rig({ x: 0, y: 0 }, [])
    expect(L.ctrl().hasQueuedJump).toBe(false)
    L.ctrl().queueJump()
    expect(L.ctrl().hasQueuedJump).toBe(true)
    L.ctrl().move(0, 0, 1) // dt = 1 s：0.12 s 的缓冲早过期了
    expect(L.ctrl().hasQueuedJump).toBe(false)
    expect(L.ctrl().jumpBufferTimeLeft).toBe(0)
  })

  it('没碰到不算撞（曾只要候选里有障碍就减 skin 并 hittingWall）：离墙 1.9 px 走 3 → 整步、hittingWall = false、速度不被归零；两个控制器都是', () => {
    const L = rig({ x: 100, y: 100 }, [boxAt(100 + 8 + 3 + 1.9 + 8, 100, 16, 16)]) // 墙的左面 112.9：角色右缘 108
    L.ctrl().setVelocity(180, 0)
    const r = L.ctrl().move(3, 0)
    expect([r.position.x, r.hittingWall, r.collided, L.ctrl().velocity.x]).toEqual([103, false, false, 180])
    const r2 = L.ctrl().move(1.5, 0) // 右缘 112.5，离墙 0.4：仍整步
    expect([r2.position.x, r2.hittingWall, L.ctrl().velocity.x]).toEqual([104.5, false, 180])
    const hit = L.ctrl().move(1, 0) // 本该到 105.5：停在墙前 skin（112.9 − 8 − 0.01）
    expect([hit.position.x, hit.hittingWall, hit.collided, L.ctrl().velocity.x]).toEqual([104.89, true, true, 0])
    // 俯视控制器
    let td!: TopDownController2D
    const scene = defineScene({
      name: 'td-edge',
      systems: [],
      setup(world) {
        world.spawn(Position({ x: 100 + 10 + 3 + 1.9 + 8, y: 100 }), Collider({ shape: 'aabb', w: 16, h: 16, layer: layer(0), static: true }))
        const id = world.spawn(Position({ x: 100, y: 100 }), Velocity(), Collider({ shape: 'circle', r: 10 }))
        td = new TopDownController2D(world, id, { radius: 10, skin: 0.01, mask: 0xffffffff })
      },
    })
    createWorld(scene, { collision: false })
    expect([td.move(3, 0).position.x, td.move(1.5, 0).position.x], '整步').toEqual([103, 104.5])
    const th = td.move(1, 0)
    expect([th.position.x, th.hittingWall, th.collided]).toEqual([104.89, true, true])
  })

  it('落地不提前：离地 11 px 走 10 → 整步、不 grounded、vy 不归零；下一 tick 才落到 skin 处', () => {
    const L = rig({ x: 100, y: 100 }, [boxAt(100, 100 + 8 + 11 + 5, 40, 10)]) // 地面顶面 = 119（离脚 11）
    L.ctrl().setVelocity(0, 600)
    const r = L.ctrl().move(0, 10)
    expect([r.position.y, r.grounded, r.collided, L.ctrl().velocity.y]).toEqual([110, false, false, 600])
    const land = L.ctrl().move(0, 10)
    expect([land.position.y, land.grounded, land.collided, L.ctrl().velocity.y], '脚 118.99 = 地面顶面 119 − skin').toEqual([110.99, true, true, 0])
  })

  it('探地（dy = 0 也要探）：新控制器站地面上横着走一步 → grounded；平台边缘恰好贴着 / 越过 → 不 grounded；重叠 1 px → grounded；离地 20 px 不算', () => {
    const floor = boxAt(50, 105, 100, 10) // 顶面 100，x 0..100
    const L = rig({ x: 50, y: 92 }, [floor]) // 脚在 100
    expect(L.ctrl().grounded).toBe(false)
    L.ctrl().move(1, 0)
    expect(L.ctrl().grounded, '站在地面上不动（dy = 0）：probeGround 仍要探').toBe(true)
    // 右缘恰好在平台右边缘（x = 108）：另一轴不相交 → 不 grounded
    const E = rig({ x: 108, y: 92 }, [floor])
    E.ctrl().move(0, 0)
    expect(E.ctrl().grounded, '恰好贴边不算').toBe(false)
    // 重叠 1 px（x = 107）：grounded
    const O = rig({ x: 107, y: 92 }, [floor])
    O.ctrl().move(0, 0)
    expect(O.ctrl().grounded, '重叠 1 px 算').toBe(true)
    // 离地 20 px：探地探不到（探针只往下 0.51）
    const A = rig({ x: 50, y: 72 }, [floor])
    A.ctrl().move(0, 0)
    expect(A.ctrl().grounded, '离地 20 px').toBe(false)
  })

  it('探地 vs 圆：角恰好相切不算；斜对角（dx² − dy² 会误判）不算；角压进圆里算', () => {
    // 探针在角色中心下方 0.51：要相切就把角色抬高 0.51
    const T = rig({ x: 18, y: -0.51 }, [circleAt(0, 0, 10)]) // 探针的角 (10, 0) 恰在圆上
    T.ctrl().move(0, 0)
    expect(T.ctrl().grounded, '相切').toBe(false)
    const D = rig({ x: 18, y: 17.49 }, [circleAt(0, 0, 10)]) // 探针的角 (10, 10)：距离 √200 > 10
    D.ctrl().move(0, 0)
    expect(D.ctrl().grounded, '斜对角').toBe(false)
    const I = rig({ x: 16, y: 15.49 }, [circleAt(0, 0, 10)]) // 探针的角 (8, 8)：距离 11.3 > 10 仍不算
    I.ctrl().move(0, 0)
    expect(I.ctrl().grounded).toBe(false)
    const J = rig({ x: 15, y: 14.49 }, [circleAt(0, 0, 10)]) // 探针的角 (7, 7)：9.9 < 10 → 算
    J.ctrl().move(0, 0)
    expect(J.ctrl().grounded, '角压进圆里').toBe(true)
  })

  it('单向平台的探地：站着不动（dy = 0）算 grounded；在平台内部（从下往上穿过）不算；脚底在顶面下 2 px 不算；探针脚底恰在顶面下 2 px 算', () => {
    const top = 100
    const plat = boxAt(50, top + 10, 40, 20, { oneWay: true }) // 厚 20：顶面 100，底面 120
    const S = rig({ x: 50, y: top - 8 }, [plat]) // 站在顶面上
    S.ctrl().move(1, 0)
    expect(S.ctrl().grounded, '站在单向平台上').toBe(true)
    const inside = rig({ x: 50, y: top + 6 }, [plat]) // 中心在顶面上方 6：脚在 114（平台里），头在 98（顶面之上）
    const r = inside.ctrl().move(0, 1)
    expect([r.position.y, inside.ctrl().grounded], '在单向平台里下落：穿过去，不 grounded').toEqual([107, false])
    const low = rig({ x: 50, y: top + 2 - 8 }, [plat]) // 脚在顶面下 2：探针脚底 102.51 > 容差 2
    low.ctrl().move(0, 0)
    expect(low.ctrl().grounded, '脚底在顶面下 2 px').toBe(false)
    // 探针脚底恰好 = 顶面 + 2：容差边界是闭的（<=）。skin + 0.5 = 0.51 的浮点要逐位对上，先断言构造是精确的
    const probe = 0.01 + 0.5
    const y = top + 2 - 8 - probe
    expect(y + probe + 8, '构造：探针脚底恰好在容差边缘').toBe(top + 2)
    const B = rig({ x: 50, y }, [plat])
    B.ctrl().move(0, 0)
    expect(B.ctrl().grounded, '恰好在容差边缘：算').toBe(true)
  })

  it('横向扫掠的另一轴相交带：与障碍在另一轴上恰好贴边（半高之和）不算挡路；压进 0.001 挡；下落时旁边宽地板的 x 范围也按半宽之和', () => {
    const L = rig({ x: 100, y: 100 }, [boxAt(118.5, 116, 16, 16)]) // 方块顶面 = 108 = 角色底边：竖直方向恰好贴边
    const r = L.ctrl().move(3, 0)
    expect([r.position.x, r.hittingWall], '贴着边的方块不挡横向').toEqual([103, false])
    const L2 = rig({ x: 100, y: 100 }, [boxAt(118.5, 115.999, 16, 16)]) // 压进 0.001：挡（停在 110.5 − 8 − 0.01）
    const r2 = L2.ctrl().move(3, 0)
    expect([r2.position.x, r2.hittingWall]).toEqual([102.49, true])
    const F = rig({ x: 109, y: 105 }, [boxAt(50, 120, 100, 10)]) // 地板 x 0..100，角色 x 101..117：横向恰好错过；地板顶面 115
    const r3 = F.ctrl().move(0, 5)
    expect([r3.position.y, r3.grounded], '旁边地板不接住').toEqual([110, false])
    const F2 = rig({ x: 107, y: 105 }, [boxAt(50, 120, 100, 10)]) // 重叠 1 px：接住（停在 115 − 8 − 0.01）
    const r4 = F2.ctrl().move(0, 5)
    expect([r4.position.y, r4.grounded]).toEqual([106.99, true])
  })

  it('扫掠 vs 圆：相切（gap = rr）不算；恰好接触（dist = 0）算但不动', () => {
    // 角色 2×16（半宽 1）：rr = 10 + 1 = 11，圆心在 y = 19 → gap = 19 − 8 = 11 = rr：扫掠带相切
    const T = rig({ x: 50, y: 0 }, [circleAt(52.5, 19, 10)], { width: 2, height: 16 })
    const r = T.ctrl().move(3, 0)
    expect([r.position.x, r.hittingWall]).toEqual([53, false])
    const C = rig({ x: 50, y: 0 }, [circleAt(68, 0, 10)]) // gap = −8 → reach = 18 → dist = 68 − 18 − 50 = 0：右缘已贴着圆
    const r2 = C.ctrl().move(3, 0)
    expect([r2.position.x, r2.hittingWall, r2.collided]).toEqual([50, true, true])
  })

  it('俯视控制器：相交带外的方块不挡（带 = 半尺寸 + r）；压进 1 px 挡；相切不挡；贴着（dist = 0）不动；停在 skin 处是精确值；圆相切不挡', () => {
    function td(obstacles: Array<{ x: number; y: number; c: Record<string, unknown> }>) {
      let ctrl!: TopDownController2D
      const scene = defineScene({
        name: 'td2',
        systems: [],
        setup(world) {
          for (const o of obstacles) world.spawn(Position({ x: o.x, y: o.y }), Collider({ layer: layer(0), static: true, ...o.c } as never))
          const id = world.spawn(Position({ x: 0, y: 0 }), Velocity(), Collider({ shape: 'circle', r: 10 }))
          ctrl = new TopDownController2D(world, id, { radius: 10, skin: 0.01, mask: 0xffffffff })
        },
      })
      createWorld(scene, { collision: false })
      return ctrl
    }
    expect([td([boxAt(17.5, 16, 10, 10)]).move(3, 0).hittingWall], '方块在相交带外 1 px（16 ≥ 5 + 10）').toEqual([false])
    const graze = td([boxAt(17.5, 14, 10, 10)]).move(3, 0) // 14 < 15：角色的边擦到方块（方块 y 9..19，角色 y −10..10）
    expect([graze.position.x, graze.hittingWall], '压进 1 px：挡在 12.5 − 10 − 0.01').toEqual([2.49, true])
    expect([td([boxAt(17.5, 15, 10, 10)]).move(3, 0).hittingWall], '相切（15 = 5 + 10）').toEqual([false])
    const touch = td([boxAt(15, 0, 10, 10)]).move(3, 0) // 方块左面 10 = 角色右缘：恰好接触
    expect([touch.position.x, touch.hittingWall], '恰好接触：不动但算撞').toEqual([0, true])
    const stop = td([boxAt(50, 0, 10, 10)]).move(100, 0)
    expect([stop.position.x, stop.hittingWall], '停在 skin 处（精确值，不是 closeTo）').toEqual([34.99, true])
    expect([td([circleAt(2.5, 20, 10)]).move(3, 0).hittingWall], '圆相切（gap = rr = 20）').toEqual([false])
    const diag = td([circleAt(50, 10, 10)]).move(40, 0) // reach = √(20² − 10²) = 17.32
    expect(diag.position.x).toBeCloseTo(50 - Math.sqrt(300) - 0.01, 9)
  })

  it('移动平台路径：总长 < 1 px 的路径也要插值；零长段在前、回到起点停留时位置仍是有限数', () => {
    const scene = defineScene({
      name: 'tiny',
      systems: [platformSystem()],
      setup(world) {
        world.spawn(Position({ x: 0, y: 0 }), Collider({ shape: 'aabb', w: 10, h: 6, layer: layer(0) }), MovingPlatform({ points: [[0, 0], [0.5, 0]], speed: 30, mode: 'pingpong' }), Tag({ value: 'tiny' }))
        world.spawn(Position({ x: 0, y: 0 }), Collider({ shape: 'aabb', w: 10, h: 6, layer: layer(0) }), MovingPlatform({ points: [[300, 300], [300, 300], [300, 340]], speed: 60, mode: 'pingpong', wait: 0.5 }), Tag({ value: 'zeroFirst' }))
      },
    })
    const w = createWorld(scene)
    const id = (tag: string): number => {
      let x = -1
      w.query(Tag, (i, t) => {
        if (t.value === tag) x = i
      })
      return x
    }
    advancePlatforms(w) // 第一 tick：tiny 走 0.5 到底；zeroFirst 的 dist = 1 已越过零长段
    const z = w.get(id('zeroFirst'), Position)!
    expect([z.x, z.y]).toEqual([300, 301])
    expect(w.get(id('tiny'), Position)!.x, '0.5 px 的路径：到达端点 0.5').toBe(0.5)
    expect(w.get(id('tiny'), MovingPlatform)!.dir).toBe(-1)
    // zeroFirst：到底 (340) 停 0.5 s → 回到起点 (300) 再停：此时 dist = 0 落在零长段上
    const mp = w.get(id('zeroFirst'), MovingPlatform)!
    let guard = 0
    while (mp.pause === 0 && guard++ < 200) w.step()
    while (mp.pause > 0 && guard++ < 200) w.step()
    while (mp.pause === 0 && guard++ < 200) w.step()
    expect(guard).toBeLessThan(200)
    const back = w.get(id('zeroFirst'), Position)!
    expect([Number.isFinite(back.x), Number.isFinite(back.y), back.y], '回到起点：有限数且就是起点').toEqual([true, true, 300])
  })

  it('platformUnder 的容差边缘：脚底离顶面 2 px 算 / 3 px 不算 / 压进 3 px 算；厚平台离顶 5 px 不算；x 方向：贴边不算、重叠 1 px 算、圆形碰撞体按半径算', () => {
    const scene = defineScene({
      name: 'pu',
      systems: [platformSystem()],
      setup(world) {
        world.spawn(Position({ x: 100, y: 100 }), Collider({ shape: 'aabb', w: 20, h: 8, layer: layer(0) }), MovingPlatform({ points: [[100, 100], [100, 100]], speed: 0 }), Tag({ value: 'plat' })) // 顶面 96，x 90..110
        world.spawn(Position({ x: 100, y: 200 }), Collider({ shape: 'aabb', w: 20, h: 24, layer: layer(0) }), MovingPlatform({ points: [[100, 200], [100, 200]], speed: 0 }), Tag({ value: 'thick' })) // 顶面 188
        for (const [tag, x, y, c] of [
          ['above2', 100, 96 - 2 - 5, { shape: 'aabb', w: 10, h: 10 }],
          ['above3', 100, 96 - 3 - 5, { shape: 'aabb', w: 10, h: 10 }],
          ['in3', 100, 96 + 3 - 5, { shape: 'aabb', w: 10, h: 10 }],
          ['thickBelow5', 100, 188 + 5 - 5, { shape: 'aabb', w: 10, h: 10 }],
          ['touchL', 90 - 5, 96 - 5, { shape: 'aabb', w: 10, h: 10 }],
          ['overL', 90 - 5 + 1, 96 - 5, { shape: 'aabb', w: 10, h: 10 }],
          ['touchR', 110 + 5, 96 - 5, { shape: 'aabb', w: 10, h: 10 }],
          ['outR', 110 + 5 + 1, 96 - 5, { shape: 'aabb', w: 10, h: 10 }],
          ['round', 115, 96 - 8, { shape: 'circle', r: 8 }],
        ] as Array<[string, number, number, Record<string, unknown>]>) {
          world.spawn(Position({ x, y }), Collider({ layer: layer(0), ...c } as never), Tag({ value: tag }))
        }
      },
    })
    const w = createWorld(scene)
    const id = (tag: string): number => {
      let x = -1
      w.query(Tag, (i, t) => {
        if (t.value === tag) x = i
      })
      return x
    }
    const under = (tag: string) => platformUnder(w, id(tag))
    expect([under('above2')?.id, under('above3'), under('in3')?.id, under('thickBelow5')], '脚底离顶面 2 / 3 / 压进 3 / 厚平台顶面下 5').toEqual([id('plat'), null, id('plat'), null])
    expect([under('touchL'), under('overL')?.id, under('touchR'), under('outR')], '贴左边缘 / 重叠 1 / 贴右边缘 / 越过 1').toEqual([null, id('plat'), null, null])
    expect(under('round')?.id, '圆形碰撞体：半宽 = 半径').toBe(id('plat'))
  })

  it('乘坐判定的 x 边缘：越过右边缘 1 px 不带走；左边缘重叠 1 px 带走；越过左边缘 1 px 不带走', () => {
    const scene = defineScene({
      name: 'ride-edge',
      systems: [platformSystem()],
      setup(world) {
        world.spawn(Position({ x: 100, y: 100 }), Collider({ shape: 'aabb', w: 20, h: 8, layer: layer(0) }), MovingPlatform({ points: [[100, 100], [100, 60]], speed: 60, mode: 'pingpong' }), Tag({ value: 'plat' })) // 顶面 96，x 90..110
        for (const [tag, x] of [
          ['outR', 110 + 5 + 1],
          ['overL', 90 - 5 + 1],
          ['outL', 90 - 5 - 1],
        ] as Array<[string, number]>) {
          world.spawn(Position({ x, y: 96 - 5 }), Collider({ shape: 'aabb', w: 10, h: 10, layer: layer(0) }), Tag({ value: tag }))
        }
      },
    })
    const w = createWorld(scene)
    const id = (tag: string): number => {
      let x = -1
      w.query(Tag, (i, t) => {
        if (t.value === tag) x = i
      })
      return x
    }
    w.step(10) // 平台上移 10 px
    expect([w.get(id('outR'), Position)!.y, w.get(id('outL'), Position)!.y], '越过边缘的不带走').toEqual([91, 91])
    expect(w.get(id('overL'), Position)!.y, '左边缘重叠 1 px 的带走').toBeCloseTo(81, 6)
  })
})

describe('第二轮变异测试的缺口（续）：探地 / 扫掠带的另一轴边界、俯视的 y 轴、乘坐判定的脚底容差、平台的零速度', () => {
  function rig(start: { x: number; y: number }, obstacles: Array<{ x: number; y: number; c: Record<string, unknown> }>, size = { width: 16, height: 16 }) {
    let ctrl!: CharacterController2D
    const scene = defineScene({
      name: 'edge2',
      systems: [],
      setup(world) {
        for (const o of obstacles) world.spawn(Position({ x: o.x, y: o.y }), Collider({ layer: layer(0), static: true, ...o.c } as never))
        const id = world.spawn(Position({ x: start.x, y: start.y }), Velocity(), CharacterState())
        ctrl = new CharacterController2D(world, id, { ...size, coyoteTime: 0.1, jumpBufferTime: 0.12, jumpCutMultiplier: 0.45 })
      },
    })
    const w = createWorld(scene, { collision: false })
    return { w, ctrl: () => ctrl }
  }
  const boxAt = (x: number, y: number, w: number, h: number, extra: Record<string, unknown> = {}) => ({ x, y, c: { shape: 'aabb', w, h, ...extra } })

  it('探地的另一轴边界：探针中心离地板中心恰好 = 半高 + 地板半高 → 不算；扫掠带（y 轴）的 x 方向恰好贴边 → 不接住', () => {
    const floor = boxAt(50, 105, 100, 10) // 顶面 100
    const probe = 0.01 + 0.5
    const y = 105 - 8 - 5 - probe // 探针 y 恰好 = 105 − 13
    expect(y + probe, '构造：探针恰在相交带边缘').toBe(92)
    const B = rig({ x: 50, y }, [floor])
    B.ctrl().move(0, 0)
    expect(B.ctrl().grounded, '探针恰好贴着相交带的边：不算').toBe(false)
    const ledge = boxAt(50, 120, 100, 10) // 顶面 115：角色 x 108 恰好贴着它的右缘（x 100）
    const T = rig({ x: 109, y: 105 }, [ledge]) // 横向越过 1 px：x 109 vs 带 [−8, 108]
    const F = rig({ x: 108, y: 105 }, [ledge]) // 恰好贴边：不算挡路，也不会被接住
    expect([T.ctrl().move(0, 5).position.y, F.ctrl().move(0, 5).position.y, F.ctrl().grounded], '越过 1 px / 恰好贴边：都掉下去（整步 5）').toEqual([110, 110, false])
    const G = rig({ x: 107, y: 105 }, [ledge]) // 重叠 1 px：接住
    expect([G.ctrl().move(0, 5).position.y, G.ctrl().grounded], '重叠 1 px：停在 115 − 8 − 0.01').toEqual([106.99, true])
  })

  it('俯视控制器沿 y 轴：相交带外的方块不挡（带外 1 px / 压进 1 px 挡）', () => {
    function td(obstacles: Array<{ x: number; y: number; c: Record<string, unknown> }>) {
      let ctrl!: TopDownController2D
      const scene = defineScene({
        name: 'td3',
        systems: [],
        setup(world) {
          for (const o of obstacles) world.spawn(Position({ x: o.x, y: o.y }), Collider({ layer: layer(0), static: true, ...o.c } as never))
          const id = world.spawn(Position({ x: 0, y: 0 }), Velocity(), Collider({ shape: 'circle', r: 10 }))
          ctrl = new TopDownController2D(world, id, { radius: 10, skin: 0.01, mask: 0xffffffff })
        },
      })
      createWorld(scene, { collision: false })
      return ctrl
    }
    const out = td([boxAt(16, 17.5, 10, 10)]).move(0, 3) // 16 ≥ 5 + 10：带外
    expect([out.position.y, out.hittingWall], '带外 1 px：不挡').toEqual([3, false])
    const graze = td([boxAt(14, 17.5, 10, 10)]).move(0, 3) // 14 < 15：擦到
    expect([graze.position.y, graze.hittingWall], '压进 1 px：挡在 12.5 − 10 − 0.01').toEqual([2.49, true])
  })

  it('移动平台：单点路径 x ≠ y 也停在原点；单点 / 零速度的平台不进入运动分支（不设 pause、不翻 dir）；横向平台的 vx；端点处 vx 精确为 0；没有碰撞体的平台不带走任何人也不崩', () => {
    const scene = defineScene({
      name: 'plat-edge',
      systems: [platformSystem()],
      setup(world) {
        world.spawn(Position({ x: 0, y: 0 }), Collider({ shape: 'aabb', w: 10, h: 6, layer: layer(0) }), MovingPlatform({ points: [[200, 150]], speed: 60, mode: 'pingpong', wait: 0.5 }), Tag({ value: 'single' }))
        world.spawn(Position({ x: 0, y: 0 }), Collider({ shape: 'aabb', w: 10, h: 6, layer: layer(0) }), MovingPlatform({ points: [[300, 300], [300, 340]], speed: 0, mode: 'pingpong', wait: 0.5 }), Tag({ value: 'still' }))
        world.spawn(Position({ x: 100, y: 100 }), Collider({ shape: 'aabb', w: 20, h: 8, layer: layer(0) }), MovingPlatform({ points: [[100, 100], [140, 100]], speed: 60, mode: 'pingpong', wait: 0.5 }), Tag({ value: 'sideways' }))
        world.spawn(Position({ x: 0, y: 0 }), MovingPlatform({ points: [[400, 400], [400, 300]], speed: 60 }), Tag({ value: 'bare' }))
        world.spawn(Position({ x: 400, y: 400 - 5 }), Collider({ shape: 'aabb', w: 10, h: 10, layer: layer(0) }), Tag({ value: 'bareRider' }))
      },
    })
    const w = createWorld(scene)
    const id = (tag: string): number => {
      let x = -1
      w.query(Tag, (i, t) => {
        if (t.value === tag) x = i
      })
      return x
    }
    w.step(1)
    expect([w.get(id('single'), Position)!.x, w.get(id('single'), Position)!.y], '单点 (200, 150)：停在原点（不是 (150, 150)）').toEqual([200, 150])
    expect([w.get(id('single'), MovingPlatform)!.dir, w.get(id('single'), MovingPlatform)!.pause], '单点：不进入运动分支').toEqual([1, 0])
    expect([w.get(id('still'), MovingPlatform)!.dir, w.get(id('still'), MovingPlatform)!.pause, w.get(id('still'), Position)!.y], '零速度：不进入运动分支（位置照常落到路径起点）').toEqual([1, 0, 300])
    const sw = w.get(id('sideways'), MovingPlatform)!
    expect([sw.vx, sw.vy, w.get(id('sideways'), Position)!.x], '横向平台：vx = 60').toEqual([60, 0, 101])
    let guard = 0
    while (w.get(id('sideways'), Position)!.x < 140 && guard++ < 100) w.step()
    w.step()
    expect([sw.vx, sw.vy, sw.pause > 0], '端点停留：速度精确为 0（乘坐者不继承假速度）').toEqual([0, 0, true])
    expect([w.get(id('bare'), Position)!.y, w.get(id('bareRider'), Position)!.y], '没有碰撞体的平台：自己走（1 + guard + 1 tick），不带走任何人').toEqual([400 - (guard + 2), 395])
  })

  it('乘坐判定的脚底容差边缘（ridersOf）：离顶面 2 px 带走 / 压进 2 px 带走 / 压进 3 px 带走 / 压进 3.5 px 不带 / 挂在平台下面不带 / 右边缘压出 3 px 带走；圆形碰撞体的平台 platformUnder 为 null', () => {
    const top = 96
    const scene = defineScene({
      name: 'ride-edge2',
      systems: [platformSystem()],
      setup(world) {
        world.spawn(Position({ x: 100, y: 100 }), Collider({ shape: 'aabb', w: 20, h: 8, layer: layer(0) }), MovingPlatform({ points: [[100, 100], [100, 60]], speed: 60, mode: 'pingpong' }), Tag({ value: 'plat' })) // 顶面 96，x 90..110
        for (const [tag, x, feet] of [
          ['above2', 100, top - 2],
          ['in2', 100, top + 2],
          ['in3', 100, top + 3],
          ['in35', 100, top + 3.5],
          ['below', 100, top + 10.5], // 顶边在 top + 0.5：与乘坐查询框 [top − 2, top + 1] 相交，但脚底远低于顶面
          ['overR', 108, top], // 右缘 113 压出平台 3 px
        ] as Array<[string, number, number]>) {
          world.spawn(Position({ x, y: feet - 5 }), Collider({ shape: 'aabb', w: 10, h: 10, layer: layer(0) }), Tag({ value: tag }))
        }
        world.spawn(Position({ x: 300, y: 300 }), Collider({ shape: 'circle', r: 20, layer: layer(0) }), MovingPlatform({ points: [[300, 300], [300, 300]], speed: 0 }), Tag({ value: 'roundPlat' }))
        world.spawn(Position({ x: 300, y: 295 }), Collider({ shape: 'circle', r: 5, layer: layer(0) }), Tag({ value: 'roundRider' })) // 脚底 300 = 圆心 y
      },
    })
    const w = createWorld(scene)
    const id = (tag: string): number => {
      let x = -1
      w.query(Tag, (i, t) => {
        if (t.value === tag) x = i
      })
      return x
    }
    const y0 = (tag: string) => w.get(id(tag), Position)!.y
    const before = Object.fromEntries(['above2', 'in2', 'in3', 'in35', 'below', 'overR'].map((t) => [t, y0(t)]))
    w.step(10) // 平台上移 10 px
    const moved = (tag: string) => y0(tag) - before[tag]!
    expect([moved('above2'), moved('in2'), moved('in3')], '离顶面 2（平台先走 1 px 才够着：9 tick）/ 压进 2 / 压进 3：带走').toEqual([-9, -10, -10])
    expect([moved('in35'), moved('below')], '压进 3.5 / 挂在下面：不带').toEqual([0, 0])
    expect(moved('overR'), '右缘压出 3 px：带走').toBeCloseTo(-10, 6)
    expect(platformUnder(w, id('roundRider')), '圆形碰撞体的平台：platformUnder 为 null（脚底恰在圆心 y）').toBeNull()
  })
})
