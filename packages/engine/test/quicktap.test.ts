import { describe, expect, it } from 'vitest'
import { InputManager, zeroInput } from '../src/input/input'
import { emptyGestureState, recognizeGestures } from '../src/input/gesture'

/**
 * 快速点击：按下和抬起都发生在两次采样之间（平台一帧之内）。
 * 真人反馈（2026-12-05）：03-input 在浏览器里鼠标点了没反应 —— 一帧内的 down+up 被整段丢掉。
 */
describe('快速点击 / 快速轻点', () => {
  it('InputManager：从未按下、直接以 down=false 出现的指针 = 一次 tap（pressed 与 released 同 tick）', () => {
    const m = new InputManager()
    m.set({ pointers: [{ id: 1, x: 10, y: 20, down: false }] })
    m.beginTick()
    expect(m.state.pointers[0]).toMatchObject({ id: 1, x: 10, y: 20, down: false, pressed: true, released: true })
    m.beginTick()
    expect(m.state.pointers).toEqual([]) // 只留一个 tick
    // 正常按下 / 抬起不受影响
    m.set({ pointers: [{ id: 2, x: 1, y: 2, down: true }] })
    m.beginTick()
    expect(m.state.pointers[0]).toMatchObject({ id: 2, down: true, pressed: true, released: false })
    m.set({ pointers: [{ id: 2, x: 3, y: 4, down: false }] })
    m.beginTick()
    expect(m.state.pointers[0]).toMatchObject({ id: 2, down: false, pressed: false, released: true })
  })

  it('recognizeGestures：快速点击识别为 tap；不产生 longPress / swipe', () => {
    const state = emptyGestureState()
    const input = { ...zeroInput(), pointers: [{ id: 7, x: 50, y: 60, down: false, pressed: true, released: true, blockedBy: null }] }
    expect(recognizeGestures(state, input, 100)).toEqual([{ type: 'tap', id: 7, x: 50, y: 60, tick: 100 }])
    expect(state.tracks).toEqual([])
  })
})
