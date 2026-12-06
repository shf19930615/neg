import { defineComponent, type EntityId, type World } from '../world'
import { Position, Velocity, type SolidInfo } from '../world'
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
}

export const CharacterState = defineComponent<CharacterStateData>('CharacterState', (i) => ({ grounded: false, hittingWall: false, hittingCeiling: false, coyote: 0, buffer: 0, ...i }))

export class CharacterController2D {
  readonly opts: CharacterControllerOptions
  private grounded_ = false
  private hittingWall_ = false
  private hittingCeiling_ = false
  private coyoteTimer = 0
  private jumpBufferTimer = 0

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
    return { grounded: this.grounded_, hittingWall: this.hittingWall_, hittingCeiling: this.hittingCeiling_, coyote: this.coyoteTimer, buffer: this.jumpBufferTimer }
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
    return this.world.querySolids({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, this.opts.mask).filter((s) => s.id !== this.entityId)
  }

  private overlapsAt(p: Vec2, s: SolidInfo): boolean {
    const hw = this.opts.width / 2
    const hh = this.opts.height / 2
    if (s.shape === 'aabb') return Math.abs(p.x - s.x) < hw + s.w / 2 && Math.abs(p.y - s.y) < hh + s.h / 2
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
    for (const s of solids) {
      if (s.shape === 'aabb') {
        // 连续：角色视为点，障碍按角色半尺寸膨胀；只看运动方向上的前表面
        const lead = axis === 'x' ? p.x + sign * hw : p.y + sign * hh
        const nearFace = axis === 'x' ? s.x - sign * s.w / 2 : s.y - sign * s.h / 2
        const otherAxisOk = axis === 'x' ? Math.abs(p.y - s.y) < hh + s.h / 2 : Math.abs(p.x - s.x) < hw + s.w / 2
        if (!otherAxisOk) continue
        const dist = (nearFace - lead) * sign
        if (dist < 0) continue // 已在后方（或已重叠：允许脱离）
        best = Math.min(best, Math.max(0, dist))
        blocked = true
      } else {
        // 圆：精确解 —— 矩形沿轴前进，首次与圆接触的距离（见 sweepCircle）
        const t = this.sweepCircle(p, axis, sign, s, hw, hh)
        if (t === null) continue
        best = Math.min(best, t)
        blocked = true
      }
    }
    if (!blocked) return delta // 没有真正挡路的实体：不退让（否则会误判撞顶 / 撞墙）
    return sign * Math.max(0, best - this.opts.skin)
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

/** 俯视控制器：圆形角色，轴分离扫掠（对圆形与 AABB 障碍都二分） */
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
    for (const s of this.solids(axis === 'x' ? delta : 0, axis === 'y' ? delta : 0)) {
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
        dist = (sc - sign * halfMoving - r - start) * sign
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
      best = Math.min(best, dist)
      blocked = true
    }
    if (!blocked) return delta
    return sign * Math.max(0, best - this.opts.skin)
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

