import type { Rect } from '../core/math'
import { defineSystem, type EntityId, type System, type World } from '../world'
import { Position, Visual } from '../world/components'
import { UiRect, hitTest, layoutUi, uiClipRect, type UiRectData } from './layout'
import { UiScroll, scrollBy } from './scroll'
import { UI_EVENTS_KEY } from './events'

/**
 * UI（L0 部分）：屏幕空间控件的布局数学、命中测试、指针捕获 / 阻挡、控件状态机、拖动滚动。
 * 视觉由表现层按 Visual 画；控件逻辑在这里，可无头测试。
 * 规则：UI 实体是屏幕空间（Visual.space = 'screen'），Position = 控件中心。
 * 容器布局在 ./layout（UiBox / layoutChildren / layoutUi），滚动容器在 ./scroll（UiScroll），控件状态在 ./widgets（UiButton）。
 */

export { UiRect, hitTest, layoutRect, layoutUi, type UiRectData } from './layout'
export * from './layout'
export * from './scroll'
export * from './widgets'
export { UI_EVENTS_KEY, uiEvents } from './events'

export const UI_DOWN = 'ui:down'
export const UI_UP = 'ui:up'
export const UI_TAP = 'ui:tap'
export const UI_CANCEL = 'ui:cancel'
/** 捕获中的指针移动了（只在涉及滚动容器的手势里发：目标是它，或按下点在它的视口内）——带 dx/dy（相对上一事件）与按下点 x0/y0 */
export const UI_MOVE = 'ui:move'

export type UiEventType = 'down' | 'up' | 'tap' | 'cancel' | 'move'

export interface UiEvent {
  type: UiEventType
  id: EntityId
  pointerId: number
  x: number
  y: number
  /** 仅 move：相对上一个 move（接管后的第一个 move 相对按下点）的位移 */
  dx?: number
  dy?: number
  /** 仅 move：按下点 */
  x0?: number
  y0?: number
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

interface Capture {
  /** 当前捕获的控件（拖动接管后 = 滚动容器） */
  id: EntityId
  x0: number
  y0: number
  /** 上一次发 move 的位置（接管前 = 按下点） */
  lx: number
  ly: number
  dragged: boolean
  /** 按下点所在的滚动容器（没有 = null → 整个手势与今天完全一致，不发 move） */
  scroll: EntityId | null
}

/**
 * 指针分发：按下时逆 z 序命中可交互 UiRect → 捕获（blockedBy），直到抬起。
 * 被捕获的指针不会传到世界（blockedBy 非空）；事件 UI_DOWN / UI_UP / UI_TAP / UI_CANCEL 发到总线。
 * 滚动：按下点落在某个 UiScroll 视口里时，移动超过容器的 threshold 就算拖动 —— 目标是子控件的话先给它发 cancel，
 * 捕获转给容器（发 down），之后每次移动发 UI_MOVE；抬起时拖过 = cancel（不算点击）。没拖过照旧 tap。
 * 返回本 tick 的 UI 事件（供系统直接消费）。
 */
export function dispatchUi(world: World): UiEvent[] {
  const events: UiEvent[] = []
  let capture = world.blackboard.get(CAPTURE_KEY) as Map<number, Capture> | undefined
  if (!capture) {
    capture = new Map()
    world.blackboard.set(CAPTURE_KEY, capture)
  }
  const widgets: Array<{ id: EntityId; z: number; rect: Rect; ui: UiRectData }> = []
  world.query(Position, UiRect, Visual, (id, p, ui, v) => {
    widgets.push({ id, z: v.z, rect: { x: p.x - ui.w / 2, y: p.y - ui.h / 2, w: ui.w, h: ui.h }, ui })
  })
  widgets.sort((a, b) => b.z - a.z)
  const scrolls: Array<{ id: EntityId; z: number; rect: Rect; threshold: number }> = []
  world.query(Position, UiRect, Visual, UiScroll, (id, p, ui, v, sc) => {
    scrolls.push({ id, z: v.z, rect: { x: p.x - ui.w / 2, y: p.y - ui.h / 2, w: ui.w, h: ui.h }, threshold: sc.threshold })
  })
  scrolls.sort((a, b) => b.z - a.z)
  const scrollAt = (x: number, y: number): EntityId | null => scrolls.find((s) => hitTest(s.rect, x, y))?.id ?? null
  // 滚出视口的控件不算命中
  const visible = (id: EntityId, x: number, y: number): boolean => {
    const c = uiClipRect(world, id)
    return c === null || hitTest(c, x, y)
  }
  for (const ptr of world.input.pointers) {
    const cap = capture.get(ptr.id)
    if (cap !== undefined) {
      if (ptr.down) {
        ptr.blockedBy = cap.id
        if (cap.scroll !== null && (ptr.x !== cap.lx || ptr.y !== cap.ly)) {
          const sc = scrolls.find((s) => s.id === cap.scroll)
          if (sc && (cap.dragged || Math.hypot(ptr.x - cap.x0, ptr.y - cap.y0) > sc.threshold)) {
            if (!cap.dragged) {
              // 从子控件起拖：告诉它取消（按住态复位），捕获转给滚动容器
              cap.dragged = true
              if (cap.id !== sc.id) {
                const cancel: UiEvent = { type: 'cancel', id: cap.id, pointerId: ptr.id, x: cap.x0, y: cap.y0 }
                events.push(cancel)
                world.events.emit(UI_CANCEL, cancel)
                cap.id = sc.id
                ptr.blockedBy = sc.id
                const down: UiEvent = { type: 'down', id: sc.id, pointerId: ptr.id, x: cap.x0, y: cap.y0 }
                events.push(down)
                world.events.emit(UI_DOWN, down)
              }
            }
            const move: UiEvent = { type: 'move', id: cap.id, pointerId: ptr.id, x: ptr.x, y: ptr.y, dx: ptr.x - cap.lx, dy: ptr.y - cap.ly, x0: cap.x0, y0: cap.y0 }
            events.push(move)
            world.events.emit(UI_MOVE, move)
            cap.lx = ptr.x
            cap.ly = ptr.y
          }
        }
        continue
      }
      // 抬起 / 取消：总发 up；命中控件且没拖过则 tap，否则 cancel
      const w = widgets.find((x) => x.id === cap.id)
      const base = { id: cap.id, pointerId: ptr.id, x: ptr.x, y: ptr.y }
      const up: UiEvent = { type: 'up', ...base }
      events.push(up)
      world.events.emit(UI_UP, up)
      const verdict: UiEvent = w && !cap.dragged && hitTest(w.rect, ptr.x, ptr.y) ? { type: 'tap', ...base } : { type: 'cancel', ...base }
      events.push(verdict)
      world.events.emit(verdict.type === 'tap' ? UI_TAP : UI_CANCEL, verdict)
      capture.delete(ptr.id)
      continue
    }
    if (!ptr.pressed) continue
    const hit = widgets.find((w) => w.ui.interactive && !w.ui.disabled && visible(w.id, ptr.x, ptr.y) && hitTest(w.rect, ptr.x, ptr.y))
    if (!hit) continue
    ptr.blockedBy = hit.id
    capture.set(ptr.id, { id: hit.id, x0: ptr.x, y0: ptr.y, lx: ptr.x, ly: ptr.y, dragged: false, scroll: scrollAt(ptr.x, ptr.y) })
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

/** 完整 UI 系统：布局 + 分发 + 滚动（pre 阶段，先于游戏系统）。事件同时发到总线并写入 uiEvents(world) 供游戏系统消费。 */
export function uiSystem(root: Rect | ((world: World) => Rect)): System {
  return defineSystem('pre', 'ui', (world) => {
    // root 可以来自数据（(world) => tuning.view）：曾是模块加载时就固定的常量，改视口尺寸要改两处（适合度测试 lights-out 会话）
    const r = typeof root === 'function' ? root(world) : root
    layoutUi(world, r)
    const events = dispatchUi(world)
    // 滚动容器的 move → offset（钳位）；真的滚了就再布局一次（子树整体上移 offset）
    let scrolled = false
    for (const ev of events) {
      if (ev.type !== 'move') continue
      const sc = world.get(ev.id, UiScroll)
      const ui = world.get(ev.id, UiRect)
      if (!sc || !ui) continue
      const before = sc.offset
      scrollBy(sc, ev.dy ?? 0, ui.h)
      if (sc.offset !== before) scrolled = true
    }
    if (scrolled) layoutUi(world, r)
    world.blackboard.set(UI_EVENTS_KEY, events)
  })
}
