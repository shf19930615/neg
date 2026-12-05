import { defineSystem, type EntityId, type System, type World } from '../world'
import { rectContains, type Rect } from '../core/math'
import type { InputState, PointerState } from './input'

/**
 * 手势识别：InputState 之上的纯函数计算，时间基 = tick（不用墙钟 / 定时器），所以可回放、可 probe。
 * tap / longPress / swipe / pinch。gestureSystem 把识别结果发到事件总线（类型 'gesture'）并写入 blackboard 'gestures'。
 */

export const GESTURE_EVENT = 'gesture'

export type GestureType = 'tap' | 'longPress' | 'swipe' | 'pinch'

export interface GestureConfig {
  /** 按住不超过这么多 tick 且位移小 → tap */
  tapTicks: number
  /** 按住达到这么多 tick 且位移小 → longPress（只触发一次） */
  longPressTicks: number
  /** 位移容差（设计像素） */
  moveTol: number
  /** 松开时位移达到 → swipe */
  swipeMin: number
}

export const DEFAULT_GESTURE_CONFIG: GestureConfig = { tapTicks: 15, longPressTicks: 30, moveTol: 10, swipeMin: 50 }

export interface Gesture {
  type: GestureType
  /** 主指针 id（pinch 为两个指针中较小的 id） */
  id: number
  x: number
  y: number
  tick: number
  dx?: number
  dy?: number
  /** pinch：当前两指距离 / 起始距离 */
  scale?: number
}

export interface GestureTrack {
  id: number
  downTick: number
  downX: number
  downY: number
  x: number
  y: number
  longPressFired: boolean
}

export interface GestureState {
  tracks: GestureTrack[]
  pinchStart: number | null
}

export function emptyGestureState(): GestureState {
  return { tracks: [], pinchStart: null }
}

/** 纯函数：输入快照 → 本 tick 的手势列表（并更新 state）。 */
export function recognizeGestures(state: GestureState, input: InputState, tick: number, cfg: GestureConfig = DEFAULT_GESTURE_CONFIG): Gesture[] {
  const out: Gesture[] = []
  // 新按下的指针先建轨道 —— 包括两次采样之间按下并抬起的快速点击（pressed 与 released 同 tick，down 为 false）
  for (const p of input.pointers) {
    if (p.pressed && !state.tracks.some((t) => t.id === p.id)) state.tracks.push({ id: p.id, downTick: tick, downX: p.x, downY: p.y, x: p.x, y: p.y, longPressFired: false })
  }
  const down = input.pointers.filter((p) => p.down)
  const downIds = new Set(down.map((p) => p.id))
  // 松开 / 取消的指针：tap 或 swipe
  for (const p of input.pointers) {
    if (!p.released) continue
    const tr = state.tracks.find((t) => t.id === p.id)
    if (!tr) continue
    const dx = p.x - tr.downX
    const dy = p.y - tr.downY
    const dist = Math.sqrt(dx * dx + dy * dy)
    const held = tick - tr.downTick
    if (state.pinchStart !== null) continue // 多指会话不产生单指手势
    if (dist >= cfg.swipeMin) out.push({ type: 'swipe', id: p.id, x: p.x, y: p.y, tick, dx, dy })
    else if (held <= cfg.tapTicks && dist < cfg.moveTol) out.push({ type: 'tap', id: p.id, x: p.x, y: p.y, tick })
    state.tracks = state.tracks.filter((t) => t.id !== p.id)
  }
  // 更新按住的指针
  for (const p of down) {
    let tr = state.tracks.find((t) => t.id === p.id)
    if (!tr) {
      tr = { id: p.id, downTick: tick, downX: p.x, downY: p.y, x: p.x, y: p.y, longPressFired: false }
      state.tracks.push(tr)
    }
    tr.x = p.x
    tr.y = p.y
  }
  state.tracks = state.tracks.filter((t) => downIds.has(t.id))
  // 多指会话：pinch（两指起，每 tick 报告当前距离 / 起始距离）；少于两指即结束会话
  if (down.length >= 2) {
    const [a, b] = [down[0]!, down[1]!]
    const d = Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2)
    if (state.pinchStart === null) state.pinchStart = d
    out.push({ type: 'pinch', id: Math.min(a.id, b.id), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, tick, scale: d / (state.pinchStart || 1) })
    // 进入多指会话后，这些指针不再产生 tap / longPress
    for (const t of state.tracks) t.longPressFired = true
  } else {
    state.pinchStart = null
  }
  // 长按：单指、未位移、到时间、只一次
  if (down.length === 1) {
    for (const t of state.tracks) {
      const dist = Math.sqrt((t.x - t.downX) ** 2 + (t.y - t.downY) ** 2)
      if (!t.longPressFired && tick - t.downTick >= cfg.longPressTicks && dist < cfg.moveTol) {
        t.longPressFired = true
        out.push({ type: 'longPress', id: t.id, x: t.x, y: t.y, tick })
      }
    }
  }
  return out
}

const STATE_KEY = '_gestures'
const LAST_KEY = 'gestures'

/** 某个指针当前手势轨道（按住中才有）：longPressFired = 已识别过长按。表现层据此把"按住中"和"已长按"画成两种样子。 */
export function gestureTrackOf(world: World, id: EntityId): GestureTrack | undefined {
  const st = world.blackboard.get(STATE_KEY) as GestureState | undefined
  return st?.tracks.find((t) => t.id === id)
}

/**
 * 手势系统：放在 pre 阶段（在其他系统读输入之前）。识别结果发 'gesture' 事件，最近的列表写 blackboard 'gestures'（纯数据，进哈希）。
 */
export function gestureSystem(cfg: Partial<GestureConfig> = {}): System {
  const full: GestureConfig = { ...DEFAULT_GESTURE_CONFIG, ...cfg }
  return defineSystem('pre', 'gestures', (world) => {
    let st = world.blackboard.get(STATE_KEY) as GestureState | undefined
    if (!st) {
      st = emptyGestureState()
      world.blackboard.set(STATE_KEY, st)
    }
    const gestures = recognizeGestures(st, world.input, world.tick, full)
    for (const g of gestures) world.events.emit(GESTURE_EVENT, g)
    // 本 tick 的手势列表（纯数据，进哈希；没有手势时为空数组）
    world.blackboard.set(LAST_KEY, gestures.map((g) => ({ ...g })))
  })
}

/** 最近的指针是否落在矩形内（UI 命中用；只看按下的指针） */
export function pointersIn(rect: Rect, input: InputState): PointerState[] {
  return input.pointers.filter((p) => p.down && !p.blockedBy && rectContains(rect, p.x, p.y))
}
