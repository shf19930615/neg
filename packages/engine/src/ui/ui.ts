import { rectContains, type Rect } from '../core/math'
import { defineBuiltin } from '../world/component'
import { defineSystem, type ComponentDefWithDefaults, type EntityId, type System, type World } from '../world'
import { Position, Visual } from '../world/components'

/**
 * UI（L0 部分）：屏幕空间控件的布局数学、命中测试、指针捕获 / 阻挡、控件状态机。
 * 视觉由表现层按 Visual 画；控件逻辑在这里，可无头测试。
 * 规则：UI 实体是屏幕空间（Visual.space = 'screen'），Position = 控件中心。
 */

export interface UiRectData {
  /** 可交互：拦截指针 */
  interactive: boolean
  /** 锚点（0..1，相对父矩形）；Position 由 layoutRect 算出后写回 */
  ax: number
  ay: number
  ox: number
  oy: number
  w: number
  h: number
  disabled: boolean
}

export const UiRect: ComponentDefWithDefaults<UiRectData> = defineBuiltin<UiRectData>('UiRect', (i) => ({ interactive: true, ax: 0.5, ay: 0.5, ox: 0, oy: 0, w: 80, h: 24, disabled: false, ...i }))

export const UI_DOWN = 'ui:down'
export const UI_UP = 'ui:up'
export const UI_TAP = 'ui:tap'
export const UI_CANCEL = 'ui:cancel'

export type UiEventType = 'down' | 'up' | 'tap' | 'cancel'

export interface UiEvent {
  type: UiEventType
  id: EntityId
  pointerId: number
  x: number
  y: number
}

/** 锚点布局：父矩形内，锚点 (ax, ay) + 偏移 → 控件矩形（居中于锚点） */
export function layoutRect(parent: Rect, ui: UiRectData): Rect {
  const cx = parent.x + parent.w * ui.ax + ui.ox
  const cy = parent.y + parent.h * ui.ay + ui.oy
  return { x: cx - ui.w / 2, y: cy - ui.h / 2, w: ui.w, h: ui.h }
}

export function hitTest(rect: Rect, x: number, y: number): boolean {
  return rectContains(rect, x, y)
}

// ── 控件状态机（纯数据）────────────────────────────────────────────────────────

export interface ButtonState {
  pressed: boolean
}

export function buttonApply(state: ButtonState, phase: 'down' | 'up' | 'cancel', disabled = false): boolean {
  if (disabled) {
    state.pressed = false
    return false
  }
  if (phase === 'down') {
    state.pressed = true
    return false
  }
  const was = state.pressed
  state.pressed = false
  return phase === 'up' && was
}

export interface SliderState {
  min: number
  max: number
  value: number
  dragging: boolean
}

/** 指针 x 在轨道上的位置 → 值（钳位；min === max 时返回 min） */
export function sliderValueAt(state: SliderState, rect: Rect, x: number): number {
  if (state.max === state.min || rect.w <= 0) return state.min
  const t = Math.max(0, Math.min(1, (x - rect.x) / rect.w))
  return state.min + t * (state.max - state.min)
}

export interface ToggleState {
  checked: boolean
}

export function toggleApply(state: ToggleState): boolean {
  state.checked = !state.checked
  return state.checked
}

// ── 指针分发系统 ────────────────────────────────────────────────────────────────

const CAPTURE_KEY = '_uiCapture'

/** 把所有 UiRect 实体按锚点布局到 root（写回 Position）。 */
export function layoutUi(world: World, root: Rect): void {
  world.query(Position, UiRect, (_id, p, ui) => {
    const r = layoutRect(root, ui)
    p.x = r.x + r.w / 2
    p.y = r.y + r.h / 2
  })
}

/**
 * 指针分发：按下时逆 z 序命中可交互 UiRect → 捕获（blockedBy），直到抬起。
 * 被捕获的指针不会传到世界（blockedBy 非空）；事件 UI_DOWN / UI_UP / UI_TAP / UI_CANCEL 发到总线。
 * 返回本 tick 的 UI 事件（供系统直接消费）。
 */
export function dispatchUi(world: World): UiEvent[] {
  const events: UiEvent[] = []
  let capture = world.blackboard.get(CAPTURE_KEY) as Map<number, EntityId> | undefined
  if (!capture) {
    capture = new Map()
    world.blackboard.set(CAPTURE_KEY, capture)
  }
  const widgets: Array<{ id: EntityId; z: number; rect: Rect; ui: UiRectData; x: number; y: number }> = []
  world.query(Position, UiRect, Visual, (id, p, ui, v) => {
    widgets.push({ id, z: v.z, rect: { x: p.x - ui.w / 2, y: p.y - ui.h / 2, w: ui.w, h: ui.h }, ui, x: p.x, y: p.y })
  })
  widgets.sort((a, b) => b.z - a.z)
  for (const ptr of world.input.pointers) {
    const captured = capture.get(ptr.id)
    if (captured !== undefined) {
      const w = widgets.find((x) => x.id === captured)
      if (ptr.down) {
        ptr.blockedBy = captured
        continue
      }
      // 抬起 / 取消：总发 up；命中控件则 tap，否则 cancel
      const base = { id: captured, pointerId: ptr.id, x: ptr.x, y: ptr.y }
      const up: UiEvent = { type: 'up', ...base }
      events.push(up)
      world.events.emit(UI_UP, up)
      const verdict: UiEvent = w && hitTest(w.rect, ptr.x, ptr.y) ? { type: 'tap', ...base } : { type: 'cancel', ...base }
      events.push(verdict)
      world.events.emit(verdict.type === 'tap' ? UI_TAP : UI_CANCEL, verdict)
      capture.delete(ptr.id)
      continue
    }
    if (!ptr.pressed) continue
    const hit = widgets.find((w) => w.ui.interactive && !w.ui.disabled && hitTest(w.rect, ptr.x, ptr.y))
    if (!hit) continue
    ptr.blockedBy = hit.id
    capture.set(ptr.id, hit.id)
    const ev: UiEvent = { type: 'down', id: hit.id, pointerId: ptr.id, x: ptr.x, y: ptr.y }
    events.push(ev)
    world.events.emit(UI_DOWN, ev)
    if (ptr.released) {
      // 一帧内按下并抬起（InputManager 的 quickTap）：同一 tick 补 up + tap。
      // 曾只发 down：捕获在下一 tick 被静默丢弃，ButtonState 永远按着（三游戏适合度测试 lights-out 会话抓到）
      const base = { id: hit.id, pointerId: ptr.id, x: ptr.x, y: ptr.y }
      const up: UiEvent = { type: 'up', ...base }
      events.push(up)
      world.events.emit(UI_UP, up)
      const verdict: UiEvent = { type: 'tap', ...base } // 按下即命中控件；抬起位置就是按下位置
      events.push(verdict)
      world.events.emit(UI_TAP, verdict)
      capture.delete(ptr.id)
    }
  }
  for (const [pid] of capture) if (!world.input.pointers.some((p) => p.id === pid)) capture.delete(pid)
  return events
}

/** 本 tick 的 UI 事件所在的黑板键（私有；游戏系统用它消费 down/up/tap/cancel） */
export const UI_EVENTS_KEY = '_uiEvents'

/** 本 tick 的 UI 事件（uiSystem 在 pre 阶段写入；没有则空数组） */
export function uiEvents(world: World): UiEvent[] {
  return (world.blackboard.get(UI_EVENTS_KEY) as UiEvent[] | undefined) ?? []
}

/** 完整 UI 系统：布局 + 分发（pre 阶段，先于游戏系统）。事件同时发到总线并写入 uiEvents(world) 供游戏系统消费。 */
export function uiSystem(root: Rect | ((world: World) => Rect)): System {
  return defineSystem('pre', 'ui', (world) => {
    // root 可以来自数据（(world) => tuning.view）：曾是模块加载时就固定的常量，改视口尺寸要改两处（适合度测试 lights-out 会话）
    layoutUi(world, typeof root === 'function' ? root(world) : root)
    world.blackboard.set(UI_EVENTS_KEY, dispatchUi(world))
  })
}

