import { describe, expect, it } from 'vitest'
import { BUTTONS, InputManager, clonePartial, isEmptyInput, isIdleInput, zeroInput, type PartialInput } from '../src/input/input'

describe('InputManager', () => {
  it('按钮：按住态持续，pressed / released 只在边沿那一 tick', () => {
    const m = new InputManager()
    m.set({ buttons: { a: true } })
    m.beginTick()
    expect(m.state.buttons.a).toBe(true)
    expect(m.state.pressed.a).toBe(true)
    expect(m.state.released.a).toBe(false)
    m.beginTick()
    expect(m.state.buttons.a).toBe(true)
    expect(m.state.pressed.a).toBe(false)
    m.set({ buttons: { a: false } })
    m.beginTick()
    expect(m.state.buttons.a).toBe(false)
    expect(m.state.released.a).toBe(true)
    m.beginTick()
    expect(m.state.released.a).toBe(false)
    expect(m.state.pressed.right).toBe(false)
  })

  it('轴按字段覆盖并保持', () => {
    const m = new InputManager()
    m.set({ axes: { x: 1 } })
    m.beginTick()
    expect(m.state.axes).toEqual({ x: 1, y: 0 })
    m.set({ axes: { y: -0.5 } })
    m.beginTick()
    expect(m.state.axes).toEqual({ x: 1, y: -0.5 })
  })

  it('指针：按下/移动/抬起边沿；缺席的按住指针自动补 released；松开的只留一个 tick', () => {
    const m = new InputManager()
    m.set({ pointers: [{ id: 1, x: 10, y: 10, down: true }] })
    m.beginTick()
    expect(m.state.pointers).toHaveLength(1)
    expect(m.state.pointers[0]).toMatchObject({ id: 1, down: true, pressed: true, released: false, blockedBy: null })
    m.set({ pointers: [{ id: 1, x: 15, y: 12, down: true }] })
    m.beginTick()
    expect(m.state.pointers[0]).toMatchObject({ x: 15, y: 12, pressed: false, released: false })
    m.set({ pointers: [{ id: 1, x: 15, y: 12, down: false }] })
    m.beginTick()
    expect(m.state.pointers[0]).toMatchObject({ down: false, released: true })
    m.beginTick() // 输入源不再提 → 不残留
    expect(m.state.pointers).toEqual([])
    // 缺席：按住后直接不再提及 → 在最后位置补 released
    m.set({ pointers: [{ id: 2, x: 3, y: 4, down: true }] })
    m.beginTick()
    m.set({ pointers: [] })
    m.beginTick()
    expect(m.state.pointers).toEqual([{ id: 2, x: 3, y: 4, down: false, pressed: false, released: true, blockedBy: null }])
    m.beginTick()
    expect(m.state.pointers).toEqual([])
  })

  it('多指并行，id 独立', () => {
    const m = new InputManager()
    m.set({ pointers: [{ id: 7, x: 0, y: 0, down: true }, { id: 9, x: 5, y: 5, down: true }] })
    m.beginTick()
    expect(m.state.pointers.map((p) => p.id)).toEqual([7, 9])
    expect(m.state.pointers.every((p) => p.pressed)).toBe(true)
  })

  it('snapshot / restore 往返', () => {
    const m = new InputManager()
    m.set({ buttons: { left: true }, axes: { x: -1 }, pointers: [{ id: 1, x: 2, y: 3, down: true }] })
    m.beginTick()
    const snap = m.snapshot()
    m.set({ buttons: { left: false }, pointers: [] })
    m.beginTick()
    m.restore(snap)
    expect(m.state).toEqual(snap.current)
    m.beginTick()
    expect(m.state.buttons.left).toBe(true)
    expect(m.state.axes.x).toBe(-1)
    expect(m.state.pointers[0]).toMatchObject({ id: 1, down: true })
  })

  it('zeroInput / isEmptyInput / clonePartial', () => {
    const z = zeroInput()
    expect(Object.keys(z.buttons)).toEqual([...BUTTONS])
    expect(isEmptyInput({})).toBe(true)
    expect(isEmptyInput({ axes: { x: 0, y: 0 } })).toBe(false) // 提供了字段就要应用（0 是明确的"停"）
    expect(isEmptyInput({ buttons: { a: false } })).toBe(false) // 松开是指令，不是空
    expect(isEmptyInput({ buttons: { a: true } })).toBe(false)
    expect(isEmptyInput({ pointers: [{ id: 1, x: 0, y: 0, down: true }] })).toBe(false)
    expect(isEmptyInput({ pointers: [] })).toBe(false) // 清空指针也是动作
    expect([isIdleInput({}), isIdleInput({ axes: { x: 0, y: 0 } }), isIdleInput({ buttons: { a: false } }), isIdleInput({ buttons: { a: true } }), isIdleInput({ axes: { x: 0.1 } }), isIdleInput({ pointers: [{ id: 1, x: 0, y: 0, down: false }] })]).toEqual([true, true, true, false, false, false])
    const p: PartialInput = { axes: { x: 1, y: 0 }, buttons: { a: true }, pointers: [{ id: 1, x: 1, y: 2, down: true }] }
    const c = clonePartial(p)
    expect(c).toEqual(p)
    expect(c.pointers).not.toBe(p.pointers)
  })

  it('悬停位置：set({ mouse }) 下一 tick 生效并保持；省略 = 保持；null = 离开；不产生任何边沿；随快照回滚（旧快照没有该字段也行）', () => {
    const m = new InputManager()
    expect(m.state.mouse).toBeNull()
    expect(isEmptyInput({ mouse: null })).toBe(false) // 给了就是指令（与 false / 0 同理）
    expect(isIdleInput({ mouse: { x: 3, y: 4 } })).toBe(true) // 悬停不算"按住"
    m.set({ mouse: { x: 10, y: 20 } })
    m.beginTick()
    expect(m.state.mouse).toEqual({ x: 10, y: 20 })
    m.set({ mouse: { x: 11, y: 20 } })
    m.beginTick()
    expect(m.state.mouse).toEqual({ x: 11, y: 20 })
    m.beginTick() // 什么都没给：保持
    expect(m.state.mouse).toEqual({ x: 11, y: 20 })
    for (const b of BUTTONS) expect([m.state.pressed[b], m.state.released[b]]).toEqual([false, false]) // 移动不产生边沿
    const snap = m.snapshot()
    expect(snap.pendingMouse).toEqual({ x: 11, y: 20 })
    m.set({ mouse: null }) // 离开画布
    m.beginTick()
    expect(m.state.mouse).toBeNull()
    m.restore(snap)
    expect(m.state.mouse).toEqual({ x: 11, y: 20 })
    m.beginTick()
    expect(m.state.mouse).toEqual({ x: 11, y: 20 })
    // 旧快照（加悬停之前）：没有 mouse / pendingMouse → 当作没有悬停，不崩
    const legacy = { ...snap, current: { ...snap.current, mouse: undefined }, pendingMouse: undefined } as unknown as Parameters<typeof m.restore>[0]
    m.restore(legacy)
    expect([m.state.mouse, m.snapshot().pendingMouse]).toEqual([null, null])
    expect(clonePartial({ mouse: { x: 1, y: 2 } })).toEqual({ axes: undefined, buttons: undefined, pointers: undefined, mouse: { x: 1, y: 2 } })
  })
})
