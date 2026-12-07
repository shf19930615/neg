import { defineComponent, defineSystem, type EntityId, type System, type World } from '../world'
import { Position, Velocity, Collider, type SolidInfo } from '../world'
import type { Vec2 } from '../core/math'

/**
 * 角色控制器：轴分离扫掠（X 再 Y），对 AABB 精确连续检测、对圆形固定步二分；永不穿透（skin 退让）。
 * 手感：土狼时间、跳跃缓冲、可变跳跃高度（松开时 vy × jumpCutMultiplier）。
 * 状态镜像：游戏每 tick 把 grounded 等写进 CharacterState 组件（进哈希，回放可验证）。
 */

export interface CharacterControllerOptions {
  width: number
  height: number
  /** 离地后仍可起跳的时间（秒） */
  coyoteTime: number
  /** 落地前多久内按的跳会在落地时生效（秒） */
  jumpBufferTime: number
  /** 松开跳跃时 vy 的乘数（可变跳跃高度） */
  jumpCutMultiplier: number
  /** 碰撞退让（避免浮点贴合） */
  skin: number
  /** @deprecated 扫掠已改为精确解，不再二分；保留字段以兼容旧调用方 */
  bisectIterations: number
  /** 只与这些层碰撞（位） */
  mask: number
}

export const DEFAULT_CHARACTER_OPTIONS: CharacterControllerOptions = { width: 20, height: 30, coyoteTime: 0.1, jumpBufferTime: 0.1, jumpCutMultiplier: 0.45, skin: 0.01, bisectIterations: 8, mask: 0xffffffff }

export interface MoveResult {
  position: Vec2
  velocity: Vec2
  /** 仅在本 tick 落地 / 撞墙 / 撞顶时为 true */
  collided: boolean
  grounded: boolean
  hittingWall: boolean
  hittingCeiling: boolean
}

/** 镜像控制器状态（进哈希） */
export interface CharacterStateData {
  grounded: boolean
  hittingWall: boolean
  hittingCeiling: boolean
  coyote: number
  buffer: number
  /** 穿下单向平台的剩余时间（秒）：> 0 时单向平台不阻挡（dropThrough） */
  drop: number
}

export const CharacterState = defineComponent<CharacterStateData>('CharacterState', (i) => ({ grounded: false, hittingWall: false, hittingCeiling: false, coyote: 0, buffer: 0, drop: 0, ...i }))

export class CharacterController2D {
  readonly opts: CharacterControllerOptions
  private grounded_ = false
  private hittingWall_ = false
  private hittingCeiling_ = false
  private coyoteTimer = 0
  private jumpBufferTimer = 0
  private dropTimer = 0

  constructor(
    private readonly world: World,
    readonly entityId: EntityId,
    opts: Partial<CharacterControllerOptions> = {},
  ) {
    this.opts = { ...DEFAULT_CHARACTER_OPTIONS, ...opts }
  }

  private pos(): Vec2 {
    const p = this.world.get(this.entityId, Position)
    return p ? { x: p.x, y: p.y } : { x: 0, y: 0 }
  }

  get position(): Vec2 {
    return this.pos()
  }

  get velocity(): Vec2 {
    const v = this.world.get(this.entityId, Velocity)
    return v ? { x: v.vx, y: v.vy } : { x: 0, y: 0 }
  }

  get grounded(): boolean {
    return this.grounded_
  }

  get hittingWall(): boolean {
    return this.hittingWall_
  }

  get hittingCeiling(): boolean {
    return this.hittingCeiling_
  }

  get inCoyoteWindow(): boolean {
    return this.coyoteTimer > 0
  }

  get hasQueuedJump(): boolean {
    return this.jumpBufferTimer > 0
  }

  get coyoteTimeLeft(): number {
    return this.coyoteTimer
  }

  get jumpBufferTimeLeft(): number {
    return this.jumpBufferTimer
  }

  /** 穿下单向平台的剩余时间（秒） */
  get dropTimeLeft(): number {
    return this.dropTimer
  }

  /** 想穿到单向平台下面（↓+跳）：接下来 time 秒内单向平台不阻挡，角色掉下去。站在实心平台上调用无效（照常被挡） */
  dropThrough(time = 0.15): void {
    this.dropTimer = time
    this.grounded_ = false
    this.coyoteTimer = 0
  }

  setPosition(x: number, y: number): void {
    const p = this.world.get(this.entityId, Position)
    if (p) {
      p.x = x
      p.y = y
    }
  }

  setVelocity(vx: number, vy: number): void {
    const v = this.world.get(this.entityId, Velocity)
    if (v) {
      v.vx = vx
      v.vy = vy
    }
  }

  /** 记住"想跳"：在 jumpBufferTime 内落地或可跳时生效 */
  queueJump(): void {
    this.jumpBufferTimer = this.opts.jumpBufferTime
  }

  /** 松开跳跃：上升中减速（可变高度） */
  releaseJump(): void {
    const v = this.velocity
    if (v.y < 0) this.setVelocity(v.x, v.y * this.opts.jumpCutMultiplier)
  }

  /** 有缓冲且（在地面上或在土狼窗口内）→ 起跳 */
  tryJump(impulse: number): boolean {
    if (this.jumpBufferTimer > 0 && (this.grounded_ || this.coyoteTimer > 0)) {
      this.setVelocity(this.velocity.x, -impulse)
      this.jumpBufferTimer = 0
      this.coyoteTimer = 0
      this.grounded_ = false
      return true
    }
    return false
  }

  /** 控制器内部状态的纯数据形态（与 CharacterState 同构；计时器不四舍五入 —— 回填必须逐位一致） */
  state(): CharacterStateData {
    return { grounded: this.grounded_, hittingWall: this.hittingWall_, hittingCeiling: this.hittingCeiling_, coyote: this.coyoteTimer, buffer: this.jumpBufferTimer, drop: this.dropTimer }
  }

  /** 写回 CharacterState 组件（如果实体有），让状态进哈希。move() 的末尾自动调用 */
  mirror(): void {
    const s = this.world.get(this.entityId, CharacterState)
    if (s) Object.assign(s, this.state())
  }

  /**
   * world.restore() 之后调用：控制器对象不在快照里（闭包），用它自己镜像进 CharacterState（随快照恢复）的状态回填私有计时器，
   * 回放才能逐 tick 一致。镜像在 move() 末尾刷新 —— 所以 queueJump / tryJump 要放在 move() 之前，否则镜像不反映它们。
   * 曾没有这个 API：做游戏的只能 `as unknown as { grounded_ }` 写私有字段（T3 climb-peak）。
   */
  restore(): void {
    const s = this.world.get(this.entityId, CharacterState)
    if (!s) return
    this.grounded_ = s.grounded
    this.hittingWall_ = s.hittingWall
    this.hittingCeiling_ = s.hittingCeiling
    this.coyoteTimer = s.coyote
    this.jumpBufferTimer = s.buffer
    this.dropTimer = s.drop ?? 0
  }

  /** 轴分离扫掠移动；返回本 tick 结果 */
  move(dx: number, dy: number, dt = this.world.fixedDt): MoveResult {
    const wasGrounded = this.grounded_
    this.hittingWall_ = false
    this.hittingCeiling_ = false
    const p = this.pos()
    const allowedX = this.sweepAxis(p, 'x', dx)
    if (Math.abs(allowedX) < Math.abs(dx) - 1e-12) {
      this.hittingWall_ = true
      const v = this.velocity
      this.setVelocity(0, v.y)
    }
    p.x += allowedX
    const allowedY = this.sweepAxis(p, 'y', dy)
    if (Math.abs(allowedY) < Math.abs(dy) - 1e-12) {
      const v = this.velocity
      if (dy > 0) {
        this.grounded_ = true
        this.setVelocity(v.x, 0)
      } else {
        this.hittingCeiling_ = true
        this.setVelocity(v.x, 0)
      }
    }
    p.y += allowedY
    this.setPosition(p.x, p.y)
    if (dy >= 0) this.probeGround(p)
    if (this.grounded_) this.coyoteTimer = this.opts.coyoteTime
    else this.coyoteTimer = Math.max(0, this.coyoteTimer - dt)
    this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt)
    this.dropTimer = Math.max(0, this.dropTimer - dt)
    const collided = this.hittingWall_ || this.hittingCeiling_ || (this.grounded_ && !wasGrounded)
    this.mirror()
    return { position: { x: p.x, y: p.y }, velocity: this.velocity, collided, grounded: this.grounded_, hittingWall: this.hittingWall_, hittingCeiling: this.hittingCeiling_ }
  }

  // ── 扫掠 ───────────────────────────────────────────────────────────────────

  /** 角色（含本 tick 扫掠路径）附近的实体；查询范围 = 当前位置 ∪ 目标位置 再外扩 2px */
  private solids(dx = 0, dy = 0): SolidInfo[] {
    const p = this.pos()
    const hw = this.opts.width / 2
    const hh = this.opts.height / 2
    const x0 = Math.min(p.x, p.x + dx) - hw - 2
    const y0 = Math.min(p.y, p.y + dy) - hh - 2
    const x1 = Math.max(p.x, p.x + dx) + hw + 2
    const y1 = Math.max(p.y, p.y + dy) + hh + 2
    // 穿单（dropThrough）期间单向平台不算数
    return this.world.querySolids({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, this.opts.mask).filter((s) => s.id !== this.entityId && !(s.oneWay && this.dropTimer > 0))
  }

  private overlapsAt(p: Vec2, s: SolidInfo): boolean {
    const hw = this.opts.width / 2
    const hh = this.opts.height / 2
    if (s.shape === 'aabb') {
      if (!(Math.abs(p.x - s.x) < hw + s.w / 2 && Math.abs(p.y - s.y) < hh + s.h / 2)) return false
      // 单向平台只托住脚在顶面上的角色：从下方顶穿时脚在平台顶面以下，不算落地
      return !s.oneWay || p.y + hh <= s.y - s.h / 2 + 2
    }
    const cx = Math.max(p.x - hw, Math.min(p.x + hw, s.x))
    const cy = Math.max(p.y - hh, Math.min(p.y + hh, s.y))
    const dx = s.x - cx
    const dy = s.y - cy
    return dx * dx + dy * dy < s.r * s.r
  }

  /** 沿轴移动 delta 的最大允许距离（含 skin 退让） */
  private sweepAxis(p: Vec2, axis: 'x' | 'y', delta: number): number {
    if (delta === 0) return 0
    const solids = this.solids(axis === 'x' ? delta : 0, axis === 'y' ? delta : 0)
    if (solids.length === 0) return delta
    const hw = this.opts.width / 2
    const hh = this.opts.height / 2
    const sign = Math.sign(delta)
    let best = Math.abs(delta)
    let blocked = false
    // 障碍前 skin 处停下；障碍比这一 tick 要走的还远就不算挡路 ——
    // 曾只要候选里有障碍就减 skin：查询外扩 2 px，离墙 1.9 px 时没碰到却 hittingWall（velocity 归零）且少走 0.01（变异测试抓出来的缺口）
    const offer = (dist: number): void => {
      const allowed = Math.max(0, dist - this.opts.skin)
      if (allowed >= best) return
      best = allowed
      blocked = true
    }
    for (const s of solids) {
      // 单向平台：只在下落（y 轴正方向）时从上方阻挡；横向移动与向上顶都穿过去
      if (s.oneWay && (axis !== 'y' || delta < 0)) continue
      if (s.shape === 'aabb') {
        // 连续：角色视为点，障碍按角色半尺寸膨胀；只看运动方向上的前表面
        const lead = axis === 'x' ? p.x + sign * hw : p.y + sign * hh
        const nearFace = axis === 'x' ? s.x - sign * s.w / 2 : s.y - sign * s.h / 2
        const otherAxisOk = axis === 'x' ? Math.abs(p.y - s.y) < hh + s.h / 2 : Math.abs(p.x - s.x) < hw + s.w / 2
        if (!otherAxisOk) continue
        const dist = (nearFace - lead) * sign
        if (dist < 0) continue // 已在后方（或已重叠：允许脱离）
        offer(dist)
      } else {
        // 圆：精确解 —— 矩形沿轴前进，首次与圆接触的距离（见 sweepCircle）
        const t = this.sweepCircle(p, axis, sign, s, hw, hh)
        if (t === null) continue
        offer(t)
      }
    }
    if (!blocked) return delta // 没有真正挡路的实体：不退让（否则会误判撞顶 / 撞墙）
    return sign * best
  }

  /** 矩形（半宽 hw / 半高 hh）从 p 沿轴向 sign 方向前进，与圆 s 首次接触的距离；不接触 → null */
  private sweepCircle(p: Vec2, axis: 'x' | 'y', sign: number, s: SolidInfo, hw: number, hh: number): number | null {
    const movingX = axis === 'x'
    const start = movingX ? p.x : p.y
    const fixed = movingX ? p.y : p.x
    const halfFixed = movingX ? hh : hw
    const halfMoving = movingX ? hw : hh
    const sc = movingX ? s.x : s.y
    const sf = movingX ? s.y : s.x
    const rr = s.r + halfMoving
    const gap = Math.abs(sf - fixed) - halfFixed
    if (gap >= rr) return null
    const reach = gap <= 0 ? rr : Math.sqrt(rr * rr - gap * gap)
    const dist = (sc - sign * reach - start) * sign
    return dist < 0 ? null : dist
  }

  private probeGround(p: Vec2): void {
    const below: Vec2 = { x: p.x, y: p.y + this.opts.skin + 0.5 }
    const solid = this.solids().some((s) => this.overlapsAt(below, s))
    if (solid) this.grounded_ = true
    else if (this.velocity.y >= 0) this.grounded_ = false
  }
}

/** 俯视控制器：圆形角色，轴分离扫掠（对圆形与 AABB 障碍都精确解；单向平台不阻挡） */
export class TopDownController2D {
  constructor(
    private readonly world: World,
    readonly entityId: EntityId,
    readonly opts: { radius: number; skin: number; mask: number } = { radius: 10, skin: 0.01, mask: 0xffffffff },
  ) {}

  private pos(): Vec2 {
    const p = this.world.get(this.entityId, Position)
    return p ? { x: p.x, y: p.y } : { x: 0, y: 0 }
  }

  /** 角色（含本 tick 扫掠路径）附近的实体 */
  private solids(dx = 0, dy = 0): SolidInfo[] {
    const p = this.pos()
    const r = this.opts.radius + 2
    const x0 = Math.min(p.x, p.x + dx) - r
    const y0 = Math.min(p.y, p.y + dy) - r
    const x1 = Math.max(p.x, p.x + dx) + r
    const y1 = Math.max(p.y, p.y + dy) + r
    return this.world.querySolids({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, this.opts.mask).filter((s) => s.id !== this.entityId)
  }

  /** 圆形角色沿轴前进 delta 的最大允许距离（精确：AABB 按半径膨胀取前表面；圆按两圆接触） */
  private sweep(p: Vec2, axis: 'x' | 'y', delta: number): number {
    if (delta === 0) return 0
    const sign = Math.sign(delta)
    const r = this.opts.radius
    let best = Math.abs(delta)
    let blocked = false
    // 与 CharacterController2D.sweepAxis 同一规则：障碍比这一 tick 要走的还远就不算挡路（没碰到不 hittingWall）
    const offer = (dist: number): void => {
      const allowed = Math.max(0, dist - this.opts.skin)
      if (allowed >= best) return
      best = allowed
      blocked = true
    }
    for (const s of this.solids(axis === 'x' ? delta : 0, axis === 'y' ? delta : 0)) {
      if (s.oneWay) continue // 单向平台是平台跳跃的概念：俯视控制器穿过去
      const mx = axis === 'x'
      const start = mx ? p.x : p.y
      const fixed = mx ? p.y : p.x
      let dist: number
      if (s.shape === 'aabb') {
        const halfMoving = mx ? s.w / 2 : s.h / 2
        const halfFixed = mx ? s.h / 2 : s.w / 2
        const sc = mx ? s.x : s.y
        const sf = mx ? s.y : s.x
        if (Math.abs(sf - fixed) >= halfFixed + r) continue // 横向不相交
        // 前缘（start + sign·r）到障碍迎面（sc − sign·半尺寸）的距离。
        // 曾写成 (sc − sign·半尺寸 − r − start)·sign：向左 / 向上时半径加在了错误的一侧，距离大了 2r ——
        // 角色会穿进方块直到中心贴到迎面才停（之前被"候选里有障碍就算撞"的提前掉头掩盖；变异测试第二轮抓出来的）
        const lead = start + sign * r
        const nearFace = sc - sign * halfMoving
        dist = (nearFace - lead) * sign
      } else {
        const sc = mx ? s.x : s.y
        const sf = mx ? s.y : s.x
        const rr = s.r + r
        const gap = Math.abs(sf - fixed)
        if (gap >= rr) continue
        const reach = Math.sqrt(rr * rr - gap * gap)
        dist = (sc - sign * reach - start) * sign
      }
      if (dist < 0) continue
      offer(dist)
    }
    if (!blocked) return delta
    return sign * best
  }

  move(dx: number, dy: number): MoveResult & { moved: Vec2 } {
    const p = this.pos()
    const ax = this.sweep(p, 'x', dx)
    p.x += ax
    const ay = this.sweep(p, 'y', dy)
    p.y += ay
    const pos = this.world.get(this.entityId, Position)
    if (pos) {
      pos.x = p.x
      pos.y = p.y
    }
    const hittingWall = Math.abs(ax) < Math.abs(dx) - 1e-12 || Math.abs(ay) < Math.abs(dy) - 1e-12
    return { position: { x: p.x, y: p.y }, velocity: { x: ax, y: ay }, collided: hittingWall, grounded: false, hittingWall, hittingCeiling: false, moved: { x: ax, y: ay } }
  }
}


// ── 移动平台 ─────────────────────────────────────────────────────────────────

/**
 * 移动平台：数据驱动的路径跟随体 + 自动把站在上面的动态碰撞体一起带走（乘坐）。
 * 路径是绝对世界坐标（data/*.yaml → spawnFrom 的 MovingPlatform 组件），进度 / 停留 / 方向 / 本 tick 速度都是组件状态 ——
 * 进哈希、随快照回滚、restore 后不用回填任何对象。平台的碰撞体照常是 Collider（aabb，非 static）：角色控制器扫掠到它就会被挡。
 * 乘坐者起跳时可继承平台速度：platformUnder(world, entityId) 给出它脚下的平台与本 tick 速度。
 * 诚实边界：平台把乘坐者带进墙里这件事引擎不解析（乘坐者是直接平移的），由关卡设计保证路径净空。
 */
export interface MovingPlatformData {
  /** 路径关键点 [x, y]（至少 2 个）：loop = 首尾相连的闭环；pingpong = 到两端反向 */
  points: Array<[number, number]>
  /** 沿路径的速度（px/s） */
  speed: number
  mode: 'loop' | 'pingpong'
  /** 端点停留（秒）：pingpong 在两端停留；loop 不停留 */
  wait: number
  /** 已沿路径走过的距离（状态） */
  dist: number
  /** 端点停留剩余（秒，状态） */
  pause: number
  /** pingpong 的当前方向 1 / -1（状态） */
  dir: number
  /** 本 tick 的速度 px/s（状态：乘坐者起跳时继承） */
  vx: number
  vy: number
}

export const MovingPlatform = defineComponent<MovingPlatformData>('MovingPlatform', (i) => ({ points: [[0, 0], [0, 0]], speed: 0, mode: 'pingpong', wait: 0, dist: 0, pause: 0, dir: 1, vx: 0, vy: 0, ...i }))

type PathPoints = ReadonlyArray<readonly [number, number]>

function pathLength(points: PathPoints, closed: boolean): number {
  let len = 0
  const segs = points.length - (closed ? 0 : 1)
  for (let i = 0; i < segs; i++) {
    const a = points[i]!
    const b = points[(i + 1) % points.length]!
    len += Math.hypot(b[0] - a[0], b[1] - a[1])
  }
  return len
}

/** 沿路径走 dist 处的点：loop 对总长取模（闭合段 last → first）；pingpong 的 dist 已被钳在 [0, L] */
function pointAt(points: PathPoints, dist: number, closed: boolean): [number, number] {
  const total = pathLength(points, closed)
  if (total <= 0) return [points[0]![0], points[0]![1]]
  let d = closed ? ((dist % total) + total) % total : Math.max(0, Math.min(total, dist))
  const n = points.length
  const segs = closed ? n : n - 1
  for (let i = 0; i < segs; i++) {
    const a = points[i]!
    const b = points[(i + 1) % n]!
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (d <= seg) {
      const t = seg > 0 ? d / seg : 0
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
    }
    d -= seg
  }
  const last = points[closed ? 0 : n - 1]!
  return [last[0], last[1]]
}

/** 乘坐者判定容差：脚底离平台顶面 ≤ 这个距离（px）就算站着 */
const RIDE_TOLERANCE = 2

/** 实体脚下的移动平台与本 tick 速度：起跳时继承（ctrl.setVelocity(vx + pl.vx, vy + pl.vy)）；没有 → null */
export interface PlatformInfo {
  id: EntityId
  vx: number
  vy: number
}

/** 实体脚下（容差内）的移动平台；多个时取 id 最小的。实体没有 Collider 时按点算 */
export function platformUnder(world: World, entityId: EntityId, tolerance = RIDE_TOLERANCE): PlatformInfo | null {
  const p = world.get(entityId, Position)
  if (!p) return null
  const c = world.get(entityId, Collider)
  const hw = c ? (c.shape === 'aabb' ? c.w / 2 : c.r) : 0
  const hh = c ? (c.shape === 'aabb' ? c.h / 2 : c.r) : 0
  const feet = p.y + hh
  let best: PlatformInfo | null = null
  world.query(Position, MovingPlatform, (id, mp, m) => {
    const mc = world.get(id, Collider)
    if (!mc || mc.shape !== 'aabb') return
    const top = mp.y - mc.h / 2
    if (feet < top - tolerance || feet > top + tolerance + 1) return
    if (p.x + hw <= mp.x - mc.w / 2 || p.x - hw >= mp.x + mc.w / 2) return
    if (!best || id < best.id) best = { id, vx: m.vx, vy: m.vy }
  })
  return best
}

/** 站在平台（移动前的位置）上的动态碰撞体：静态体 / 传感器 / 其他平台不算乘坐者 */
function ridersOf(world: World, id: EntityId, p: { x: number; y: number }, w: number, h: number): EntityId[] {
  const top = p.y - h / 2
  const left = p.x - w / 2
  const right = p.x + w / 2
  const out: EntityId[] = []
  for (const s of world.queryColliders({ x: left, y: top - RIDE_TOLERANCE, w, h: RIDE_TOLERANCE + 1 })) {
    if (s.id === id || s.static || s.sensor || world.has(s.id, MovingPlatform)) continue
    const hh = s.shape === 'aabb' ? s.h / 2 : s.r
    const hw = s.shape === 'aabb' ? s.w / 2 : s.r
    const feet = s.y + hh
    if (feet < top - RIDE_TOLERANCE || feet > top + RIDE_TOLERANCE + 1) continue
    if (s.x + hw <= left || s.x - hw >= right) continue
    out.push(s.id)
  }
  return out
}

/**
 * 推进全部移动平台一个 dt，并把乘坐者平移同样的位移。返回移动了的平台数。
 * platformSystem() 在 pre 阶段调用它（角色控制器在 sim 阶段再相对新位置做自己的扫掠）；需要自己排顺序的游戏可以直接调。
 */
export function advancePlatforms(world: World, dt: number = world.fixedDt): number {
  let moved = 0
  world.query(Position, MovingPlatform, (id, p, m) => {
    const closed = m.mode === 'loop'
    const total = pathLength(m.points, closed)
    if (m.pause > 0) m.pause = Math.max(0, m.pause - dt)
    else if (total > 0 && m.speed > 0) {
      if (closed) m.dist = ((m.dist + m.speed * dt) % total + total) % total
      else {
        m.dist += m.dir * m.speed * dt
        if (m.dist >= total) {
          m.dist = total
          m.dir = -1
          m.pause = m.wait
        } else if (m.dist <= 0) {
          m.dist = 0
          m.dir = 1
          m.pause = m.wait
        }
      }
    }
    const [nx, ny] = pointAt(m.points, m.dist, closed)
    const dx = nx - p.x
    const dy = ny - p.y
    // 到达端点那一步的残差是浮点噪声（1e-13）：不算移动，速度记 0（乘坐者起跳时不会继承一个假速度）
    const moving = Math.abs(dx) > 1e-9 || Math.abs(dy) > 1e-9
    m.vx = moving && dt > 0 ? dx / dt : 0
    m.vy = moving && dt > 0 ? dy / dt : 0
    if (!moving) return
    const c = world.get(id, Collider)
    const riders = c && c.shape === 'aabb' ? ridersOf(world, id, p, c.w, c.h) : []
    p.x = nx
    p.y = ny
    for (const r of riders) {
      const rp = world.get(r, Position)
      if (rp) {
        rp.x += dx
        rp.y += dy
      }
    }
    moved++
  })
  return moved
}

/** 移动平台系统（pre 阶段）：推进路径 + 带走乘坐者 */
export function platformSystem(): System {
  return defineSystem('pre', 'platforms', (world, dt) => {
    advancePlatforms(world, dt)
  })
}
