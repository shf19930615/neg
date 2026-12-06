/**
 * @neg/engine/input —— 输入快照。
 * 三种输入源（平台采样 / bot 决策 / 录制回放）都汇成 PartialInput 喂给 world.setInput，
 * 每 tick 在 beginTick 固化为 InputState：按住态 + 单 tick 边沿（pressed / released）。
 * 手势识别（B3）在 InputState 之上做纯函数计算，时间基是 tick，不用墙钟。
 */

export const BUTTONS = ['a', 'b', 'x', 'y', 'start', 'up', 'down', 'left', 'right'] as const
export type ButtonName = (typeof BUTTONS)[number]

export interface Axes {
  x: number
  y: number
}

/** 单个指针在某个 tick 的状态。blockedBy：被哪个 UI 实体捕获（ui 模块 resolveUi 填写）。 */
export interface PointerState {
  id: number
  x: number
  y: number
  down: boolean
  pressed: boolean
  released: boolean
  blockedBy: number | null
}

/**
 * 悬停位置（设计坐标）：没有按下时的指针位置。鼠标瞄准 / 悬停提示这类逻辑的 L0 输入源 ——
 * 曾只能靠壳监听 pointermove 往私有键里写（T3 swarm-arena）。触屏没有悬停 → null；不进边沿（移动不产生 pressed / released）。
 */
export interface HoverState {
  x: number
  y: number
}

export interface InputState {
  axes: Axes
  /** 按住 */
  buttons: Record<ButtonName, boolean>
  /** 本 tick 按下沿 */
  pressed: Record<ButtonName, boolean>
  /** 本 tick 松开沿 */
  released: Record<ButtonName, boolean>
  pointers: PointerState[]
  /** 悬停位置（没有按下时也在）；没有鼠标 / 离开画布 = null */
  mouse: HoverState | null
}

/** 输入源提交的增量：只写变化的轴/按钮；pointers 若给出则整体替换当前指针集合；mouse = 悬停位置（null = 没有悬停）。 */
export interface PartialInput {
  axes?: Partial<Axes>
  buttons?: Partial<Record<ButtonName, boolean>>
  pointers?: PointerInput[]
  mouse?: HoverState | null
}

export interface PointerInput {
  id: number
  x: number
  y: number
  down: boolean
}

function zeroButtons(): Record<ButtonName, boolean> {
  const r = {} as Record<ButtonName, boolean>
  for (const b of BUTTONS) r[b] = false
  return r
}

export function zeroInput(): InputState {
  return { axes: { x: 0, y: 0 }, buttons: zeroButtons(), pressed: zeroButtons(), released: zeroButtons(), pointers: [], mouse: null }
}

/**
 * 没有提供任何字段（bot 这一步什么都不想说）。跑 bot 的循环据此跳过 setInput ——
 * 曾把"没有按住"（按钮 false / 轴为 0）也当成空：bot 的松开指令被吞掉，按钮一直按住、只有一次 pressed（15-assets 的 clicker 600 tick 只响 1 次）。
 * 提供了字段就必须应用：false / 0 是明确的状态，"省略"才是"保持上一 tick"。
 */
export function isEmptyInput(p: PartialInput): boolean {
  return p.axes === undefined && p.buttons === undefined && p.pointers === undefined && p.mouse === undefined
}

/** 没有任何"按住 / 活跃"的输入：轴全 0、没有按下的按钮、没有指针（WebInput.idle 之类状态判断用） */
export function isIdleInput(p: PartialInput): boolean {
  if (p.axes && (p.axes.x !== 0 || p.axes.y !== 0)) return false
  if (p.buttons) for (const b of BUTTONS) if (p.buttons[b]) return false
  return !(p.pointers && p.pointers.length > 0)
}

export function clonePartial(p: PartialInput): PartialInput {
  return {
    axes: p.axes ? { x: p.axes.x, y: p.axes.y } : undefined,
    buttons: p.buttons ? { ...p.buttons } : undefined,
    pointers: p.pointers ? p.pointers.map((q) => ({ id: q.id, x: q.x, y: q.y, down: q.down })) : undefined,
    mouse: p.mouse ? { x: p.mouse.x, y: p.mouse.y } : p.mouse === null ? null : undefined,
  }
}

export interface InputSnapshot {
  current: InputState
  pendingAxes: Axes
  pendingButtons: Record<ButtonName, boolean>
  pendingPointers: PointerInput[]
  /** 待生效的悬停位置（旧快照没有这个字段 → null） */
  pendingMouse: HoverState | null
}

export class InputManager {
  private current: InputState = zeroInput()
  private pendingAxes: Axes = { x: 0, y: 0 }
  private pendingButtons: Record<ButtonName, boolean> = zeroButtons()
  private pendingPointers: PointerInput[] = []
  private pendingMouse: HoverState | null = null

  get state(): InputState {
    return this.current
  }

  /** 累积到下一个 tick：轴/按钮按字段覆盖并保持；pointers 若给出则替换。 */
  set(p: PartialInput): void {
    if (p.axes) {
      if (p.axes.x !== undefined) this.pendingAxes.x = p.axes.x
      if (p.axes.y !== undefined) this.pendingAxes.y = p.axes.y
    }
    if (p.buttons) for (const b of BUTTONS) {
      const v = p.buttons[b]
      if (v !== undefined) this.pendingButtons[b] = v
    }
    if (p.pointers) this.pendingPointers = p.pointers.map((q) => ({ id: q.id, x: q.x, y: q.y, down: q.down }))
    if (p.mouse !== undefined) this.pendingMouse = p.mouse ? { x: p.mouse.x, y: p.mouse.y } : null
  }

  /** 固化本 tick：按住态 + 边沿。上一 tick 按下但本 tick 缺席的指针 → 在最后位置补一个 released。 */
  beginTick(): void {
    const prev = this.current
    const buttons = { ...this.pendingButtons }
    const pressed = zeroButtons()
    const released = zeroButtons()
    for (const b of BUTTONS) {
      pressed[b] = buttons[b] && !prev.buttons[b]
      released[b] = !buttons[b] && prev.buttons[b]
    }
    const prevDown = new Map<number, PointerState>()
    for (const q of prev.pointers) if (q.down) prevDown.set(q.id, q)

    const pointers: PointerState[] = []
    const seen = new Set<number>()
    for (const q of this.pendingPointers) {
      seen.add(q.id)
      const was = prevDown.get(q.id)
      // 两次采样之间按下并抬起（快速点击 / 平台一帧内的 down+up）：算一次 tap（pressed + released 同 tick）
      const quickTap = !q.down && !was
      pointers.push({
        id: q.id,
        x: q.x,
        y: q.y,
        down: q.down,
        pressed: (q.down && !was) || quickTap,
        released: (!q.down && !!was) || quickTap,
        blockedBy: null,
      })
    }
    for (const [id, q] of prevDown) {
      if (!seen.has(id)) pointers.push({ id, x: q.x, y: q.y, down: false, pressed: false, released: true, blockedBy: null })
    }
    // 已松开的指针只保留一个 tick，避免输入源忘记移除时一直残留
    this.pendingPointers = this.pendingPointers.filter((q) => q.down)
    this.current = { axes: { x: this.pendingAxes.x, y: this.pendingAxes.y }, buttons, pressed, released, pointers, mouse: this.pendingMouse ? { x: this.pendingMouse.x, y: this.pendingMouse.y } : null }
  }

  snapshot(): InputSnapshot {
    return {
      current: JSON.parse(JSON.stringify(this.current)) as InputState,
      pendingAxes: { x: this.pendingAxes.x, y: this.pendingAxes.y },
      pendingButtons: { ...this.pendingButtons },
      pendingPointers: this.pendingPointers.map((q) => ({ ...q })),
      pendingMouse: this.pendingMouse ? { x: this.pendingMouse.x, y: this.pendingMouse.y } : null,
    }
  }

  restore(s: InputSnapshot): void {
    const cur = s.current as InputState & { mouse?: HoverState | null }
    // 旧快照（加悬停之前）没有 mouse 字段 → 当作没有悬停
    this.current = { ...(JSON.parse(JSON.stringify(cur)) as InputState), mouse: cur.mouse ? { x: cur.mouse.x, y: cur.mouse.y } : null }
    this.pendingAxes = { x: s.pendingAxes.x, y: s.pendingAxes.y }
    this.pendingButtons = { ...s.pendingButtons }
    this.pendingPointers = s.pendingPointers.map((q) => ({ ...q }))
    this.pendingMouse = s.pendingMouse ? { x: s.pendingMouse.x, y: s.pendingMouse.y } : null
  }
}
