import { describe, expect, it } from 'vitest'
import { emptyGestureState, gestureSystem, recognizeGestures, GESTURE_EVENT, pointersIn, DEFAULT_GESTURE_CONFIG, type Gesture } from '../src/input/gesture'
import { zeroInput, type InputState, type PointerState } from '../src/input/input'
import { canvasToDesign, computeScreen, contentRect, designToCanvas, safeAreaToDesign, SCREEN_MODES } from '../src/screen/screen'
import { UI_CANCEL, UI_DOWN, UI_TAP, UI_UP, UiRect, buttonApply, dispatchUi, hitTest, layoutRect, layoutUi, sliderValueAt, toggleApply, uiEvents, uiSystem } from '../src/ui/ui'
import { Position, Visual, Tag, createWorld, defineScene } from '../src/world'

function ptr(id: number, x: number, y: number, down: boolean, pressed = false, released = false): PointerState {
  return { id, x, y, down, pressed, released, blockedBy: null }
}
function input(pointers: PointerState[]): InputState {
  return { ...zeroInput(), pointers }
}

describe('gesture', () => {
  const cfg = DEFAULT_GESTURE_CONFIG

  it('tap：短按且位移小', () => {
    const st = emptyGestureState()
    expect(recognizeGestures(st, input([ptr(1, 10, 10, true, true)]), 0, cfg)).toEqual([])
    expect(st.tracks).toHaveLength(1)
    const g = recognizeGestures(st, input([ptr(1, 12, 11, false, false, true)]), 5, cfg)
    expect(g.map((x) => x.type)).toEqual(['tap'])
    expect(st.tracks).toHaveLength(0)
  })

  it('longPress：到时间只触发一次；位移大则不触发', () => {
    const st = emptyGestureState()
    recognizeGestures(st, input([ptr(1, 0, 0, true, true)]), 0, cfg)
    expect(recognizeGestures(st, input([ptr(1, 0, 0, true)]), 10, cfg)).toEqual([])
    const g = recognizeGestures(st, input([ptr(1, 0, 0, true)]), 30, cfg)
    expect(g.map((x) => x.type)).toEqual(['longPress'])
    expect(recognizeGestures(st, input([ptr(1, 0, 0, true)]), 60, cfg)).toEqual([])
    const st2 = emptyGestureState()
    recognizeGestures(st2, input([ptr(1, 0, 0, true, true)]), 0, cfg)
    recognizeGestures(st2, input([ptr(1, 30, 0, true)]), 10, cfg)
    expect(recognizeGestures(st2, input([ptr(1, 30, 0, true)]), 30, cfg)).toEqual([])
  })

  it('swipe：松开时位移 ≥ swipeMin，带 dx/dy', () => {
    const st = emptyGestureState()
    recognizeGestures(st, input([ptr(1, 0, 0, true, true)]), 0, cfg)
    recognizeGestures(st, input([ptr(1, 40, 0, true)]), 5, cfg)
    const g = recognizeGestures(st, input([ptr(1, 60, 0, false, false, true)]), 8, cfg)
    expect(g[0]).toMatchObject({ type: 'swipe', dx: 60, dy: 0 })
  })

  it('pinch：两指距离比；结束会话后重置', () => {
    const st = emptyGestureState()
    recognizeGestures(st, input([ptr(1, 0, 0, true, true), ptr(2, 100, 0, true, true)]), 0, cfg)
    const g = recognizeGestures(st, input([ptr(1, 0, 0, true), ptr(2, 150, 0, true)]), 1, cfg)
    expect(g[0]).toMatchObject({ type: 'pinch', scale: 1.5, id: 1 })
    recognizeGestures(st, input([ptr(1, 0, 0, true)]), 2, cfg)
    expect(st.pinchStart).toBeNull()
  })

  it('gestureSystem 发事件并写 blackboard；pointersIn', () => {
    const seen: Gesture[] = []
    const scene = defineScene({
      name: 'g',
      systems: [gestureSystem()],
      setup: (w) => {
        w.events.on<Gesture>(GESTURE_EVENT, (e) => seen.push(e.payload))
      },
    })
    const w = createWorld(scene)
    w.setInput({ pointers: [{ id: 1, x: 5, y: 5, down: true }] })
    w.step()
    w.setInput({ pointers: [{ id: 1, x: 5, y: 5, down: false }] })
    w.step()
    expect(seen.map((g) => g.type)).toEqual(['tap'])
    expect(w.blackboard.get('gestures')).toEqual([expect.objectContaining({ type: 'tap' })])
    w.step()
    expect(w.blackboard.get('gestures')).toEqual([])
    expect(pointersIn({ x: 0, y: 0, w: 10, h: 10 }, input([ptr(1, 5, 5, true), ptr(2, 50, 50, true), ptr(3, 5, 5, true)]))).toHaveLength(2)
  })
})

describe('screen', () => {
  it('四种模式的 scale / offset / view；往返；安全区；内容矩形', () => {
    expect(SCREEN_MODES).toEqual(['contain', 'fitWidth', 'fitHeight', 'fixed'])
    const contain = computeScreen('contain', 800, 400, 400, 300)
    expect(contain.scale).toBeCloseTo(4 / 3, 12)
    expect(contain.offsetX).toBeCloseTo(400 / 3, 12)
    expect(contain).toMatchObject({ offsetY: 0, viewW: 400, viewH: 300 })
    const fw = computeScreen('fitWidth', 800, 400, 400, 300)
    expect(fw).toMatchObject({ scale: 2, viewW: 400, viewH: 200 })
    const fh = computeScreen('fitHeight', 800, 400, 400, 300)
    expect(fh).toMatchObject({ scale: 4 / 3, viewW: 600, viewH: 300 })
    const fixed = computeScreen('fixed', 800, 400, 400, 300)
    expect(fixed).toMatchObject({ scale: 1, viewW: 800, viewH: 400 })
    for (const fit of [contain, fw, fh, fixed]) {
      const p = canvasToDesign(fit, 123, 45)
      expect(designToCanvas(fit, p.x, p.y)).toEqual({ x: 123, y: 45 })
    }
    expect(canvasToDesign(contain, 100, 100).x).toBeCloseTo(-25, 12)
    expect(canvasToDesign(contain, 100, 100).y).toBeCloseTo(75, 12)
    expect(contentRect(contain).x).toBeCloseTo(400 / 3, 12)
    expect(contentRect(contain)).toMatchObject({ y: 0, h: 400 })
    expect(contentRect(contain).w).toBeCloseTo(1600 / 3, 12)
    expect(safeAreaToDesign(contain, null)).toEqual({ x: 0, y: 0, w: 400, h: 300 })
    expect(safeAreaToDesign(contain, { x: 0, y: 0, w: 800, h: 100 })).toEqual({ x: 0, y: 0, w: 400, h: 75 })
    expect(safeAreaToDesign(contain, { x: 0, y: 0, w: -1, h: NaN })).toEqual({ x: 0, y: 0, w: 400, h: 300 })
  })
})

describe('ui', () => {
  const root = { x: 0, y: 0, w: 400, h: 300 }

  it('layoutRect 锚点 + 偏移；hitTest', () => {
    expect(layoutRect(root, UiRect().data)).toEqual({ x: 160, y: 138, w: 80, h: 24 })
    expect(layoutRect(root, { ...UiRect().data, ax: 0, ay: 1, ox: 10, oy: -10, w: 20, h: 10 })).toEqual({ x: 0, y: 285, w: 20, h: 10 })
    expect(hitTest({ x: 0, y: 0, w: 10, h: 10 }, 10, 5)).toBe(true)
    expect(hitTest({ x: 0, y: 0, w: 10, h: 10 }, 11, 5)).toBe(false)
  })

  it('buttonApply / sliderValueAt / toggleApply', () => {
    const b = { pressed: false }
    expect(buttonApply(b, 'down')).toBe(false)
    expect(b.pressed).toBe(true)
    expect(buttonApply(b, 'up')).toBe(true)
    expect(buttonApply(b, 'up')).toBe(false)
    buttonApply(b, 'down')
    expect(buttonApply(b, 'cancel')).toBe(false)
    buttonApply(b, 'down', true)
    expect(b.pressed).toBe(false)
    const s = { min: 0, max: 100, value: 0, dragging: false }
    expect(sliderValueAt(s, { x: 10, y: 0, w: 200, h: 10 }, 110)).toBe(50)
    expect(sliderValueAt(s, { x: 10, y: 0, w: 200, h: 10 }, 500)).toBe(100)
    expect(sliderValueAt(s, { x: 10, y: 0, w: 200, h: 10 }, -5)).toBe(0)
    expect(sliderValueAt({ ...s, min: 7, max: 7 }, { x: 0, y: 0, w: 0, h: 0 }, 50)).toBe(7)
    const t = { checked: false }
    expect(toggleApply(t)).toBe(true)
    expect(toggleApply(t)).toBe(false)
  })

  it('uiSystem 的 root 可以来自数据（(world) => Rect）：视口尺寸只写在 tuning 里一处', () => {
    const scene = defineScene({
      name: 'ui-root-fn',
      systems: [uiSystem((w) => { const v = w.data.get<{ view: { w: number; h: number } }>('tuning').view; return { x: 0, y: 0, w: v.w, h: v.h } })],
      setup: (w) => w.spawn(Position({ x: 0, y: 0 }), Visual({ key: 'hud', space: 'screen' }), UiRect({ ax: 1, ay: 1, ox: -4, oy: -4, w: 10, h: 10 })),
    })
    const w = createWorld(scene, { data: { tuning: { view: { w: 320, h: 200 } } } })
    w.step()
    expect(w.get(w.ids()[0]!, Position)).toMatchObject({ x: 316, y: 196 }) // 右下角 = root（来自 tuning）× 锚点 + 偏移
    w.data.replace({ tuning: { view: { w: 400, h: 300 } } })
    w.step()
    expect(w.get(w.ids()[0]!, Position)).toMatchObject({ x: 396, y: 296 }) // 数据变了布局跟着变（曾是模块加载时就固定的常量）
  })

  it('dispatchUi：一帧内按下并抬起（快速点击）→ 同一 tick down + up + tap，捕获不残留（曾只有 down：ButtonState 永远按着）', () => {
    const events: string[] = []
    const scene = defineScene({
      name: 'ui-quick',
      systems: [uiSystem(root)],
      setup: (w) => {
        w.spawn(Position({ x: 200, y: 150 }), Visual({ key: 'btn', space: 'screen', z: 2 }), UiRect({ ax: 0.5, ay: 0.5, w: 100, h: 40 }), Tag({ value: 'btn' }))
        for (const ev of [UI_DOWN, UI_UP, UI_TAP, UI_CANCEL]) w.events.on(ev, (e) => events.push(`${ev}:${(e.payload as { id: number }).id}`))
      },
    })
    const w = createWorld(scene)
    w.step()
    const btn = w.ids()[0]!
    events.length = 0
    // 同一帧内 down + up（平台采样一次就只看到一次 quickTap：pressed + released 同 tick）
    w.setInput({ pointers: [{ id: 1, x: 200, y: 150, down: true }] })
    w.setInput({ pointers: [{ id: 1, x: 200, y: 150, down: false }] })
    w.step()
    expect([w.input.pointers[0]!.pressed, w.input.pointers[0]!.released]).toEqual([true, true])
    expect(events).toEqual([`ui:down:${btn}`, `ui:up:${btn}`, `ui:tap:${btn}`])
    expect(uiEvents(w).map((e) => e.type)).toEqual(['down', 'up', 'tap'])
    // 按钮状态机按事件驱动：down → up 之后是"点了一下"，而不是卡在按住
    const state = { pressed: false }
    for (const e of uiEvents(w)) buttonApply(state, e.type === 'down' ? 'down' : e.type === 'up' ? 'up' : 'cancel')
    expect(state.pressed).toBe(false)
    events.length = 0
    w.step()
    expect(events).toEqual([]) // 捕获已清理：下一 tick 没有补发 / 残留
    // 对照：分两帧的普通点击仍是 down（帧 1）→ up + tap（帧 2）
    w.setInput({ pointers: [{ id: 2, x: 200, y: 150, down: true }] })
    w.step()
    w.setInput({ pointers: [{ id: 2, x: 200, y: 150, down: false }] })
    w.step()
    expect(events).toEqual([`ui:down:${btn}`, `ui:up:${btn}`, `ui:tap:${btn}`])
  })

  it('dispatchUi：捕获、阻挡、tap/cancel、逆 z 命中、布局写回', () => {
    const events: string[] = []
    const scene = defineScene({
      name: 'ui',
      systems: [uiSystem(root)],
      setup: (w) => {
        w.spawn(Position({ x: 0, y: 0 }), Visual({ key: 'panel', space: 'screen', z: 0 }), UiRect({ interactive: false, w: 400, h: 300 }))
        w.spawn(Position({ x: 0, y: 0 }), Visual({ key: 'btn', space: 'screen', z: 2 }), UiRect({ ax: 0.5, ay: 0.5, w: 100, h: 40 }), Tag({ value: 'btn' }))
        w.spawn(Position({ x: 0, y: 0 }), Visual({ key: 'top', space: 'screen', z: 5 }), UiRect({ ax: 0.5, ay: 0.5, w: 20, h: 20 }), Tag({ value: 'top' }))
        w.spawn(Position({ x: 0, y: 0 }), Visual({ key: 'off', space: 'screen', z: 9 }), UiRect({ ax: 1, ay: 1, w: 30, h: 30, disabled: true }), Tag({ value: 'off' }))
        for (const ev of [UI_DOWN, UI_UP, UI_TAP, UI_CANCEL]) w.events.on(ev, (e) => events.push(`${ev}:${(e.payload as { id: number }).id}`))
      },
    })
    const w = createWorld(scene)
    w.step()
    const btn = w.ids()[1]!
    const top = w.ids()[2]!
    expect(w.get(btn, Position)).toMatchObject({ x: 200, y: 150 })
    // 中心点被更高 z 的 top 捕获
    w.setInput({ pointers: [{ id: 1, x: 200, y: 150, down: true }] })
    w.step()
    expect(events).toEqual([`ui:down:${top}`])
    expect(w.input.pointers[0]?.blockedBy).toBe(top)
    // 捕获后滑出：up + cancel
    w.setInput({ pointers: [{ id: 1, x: 300, y: 260, down: false }] })
    w.step()
    expect(events.slice(1)).toEqual([`ui:up:${top}`, `ui:cancel:${top}`])
    // 偏一点的 btn：按下 → 抬起 → tap
    w.setInput({ pointers: [{ id: 2, x: 170, y: 150, down: true }] })
    w.step()
    expect(w.input.pointers[0]?.blockedBy).toBe(btn)
    w.setInput({ pointers: [{ id: 2, x: 172, y: 150, down: false }] })
    w.step()
    expect(events.slice(3)).toEqual([`ui:down:${btn}`, `ui:up:${btn}`, `ui:tap:${btn}`])
    // disabled 不命中；空白处不阻挡
    w.setInput({ pointers: [{ id: 3, x: 390, y: 290, down: true }] })
    w.step()
    expect(w.input.pointers[0]?.blockedBy).toBeNull()
    w.setInput({ pointers: [] })
    w.step()
    expect(dispatchUi(w)).toEqual([])
    layoutUi(w, root)
    expect(w.get(top, Position)).toMatchObject({ x: 200, y: 150 })
  })
})
