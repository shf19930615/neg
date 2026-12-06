import { describe, expect, it } from 'vitest'
import { WebInput, type CanvasLike, type ListenerTarget } from '../src'

/** 假 DOM：只记录事件，由测试直接调用 WebInput 的处理器 */
function fakeTarget(): ListenerTarget & { fire(type: string, e: unknown): void } {
  const handlers = new Map<string, Array<(e: unknown) => void>>()
  return {
    addEventListener(type, fn) {
      handlers.set(type, [...(handlers.get(type) ?? []), fn as (e: unknown) => void])
    },
    removeEventListener(type, fn) {
      handlers.set(type, (handlers.get(type) ?? []).filter((h) => h !== (fn as unknown)))
    },
    fire(type, e) {
      for (const h of handlers.get(type) ?? []) h(e)
    },
  }
}
const canvas: CanvasLike = Object.assign(fakeTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }) })

describe('WebInput：真人的快速输入不丢失', () => {
  it('一帧之内按下并抬起的键：下一次采样当 1 tick 的按住，之后恢复', () => {
    const input = new WebInput({ w: 400, h: 300 })
    input.keyDown({ code: 'Space' })
    input.keyUp({ code: 'Space' })
    const a = input.sample()
    expect(a.buttons?.['a']).toBe(true)
    expect(a.axes).toEqual({ x: 0, y: 0 })
    const b = input.sample()
    expect(b.buttons?.['a']).toBe(false)
    // 正常按住：持续为 true，抬起后 false
    input.keyDown({ code: 'KeyD' })
    expect(input.sample().axes).toEqual({ x: 1, y: 0 })
    expect(input.sample().axes).toEqual({ x: 1, y: 0 })
    input.keyUp({ code: 'KeyD' })
    expect(input.sample().axes).toEqual({ x: 0, y: 0 })
  })

  it('一帧之内的 down+up：采样给出带坐标的 down=false 指针（引擎据此算 tap）；按住的指针持续', () => {
    const input = new WebInput({ w: 400, h: 300 })
    input.attach(fakeTarget(), canvas)
    input.pointerDown({ pointerId: 1, clientX: 120, clientY: 60 }, canvas)
    input.pointerUp({ pointerId: 1, clientX: 120, clientY: 60 }, canvas)
    expect(input.sample().pointers).toEqual([{ id: 1, x: 120, y: 60, down: false }])
    expect(input.sample().pointers).toEqual([])
    input.pointerDown({ pointerId: 2, clientX: 10, clientY: 20 }, canvas)
    expect(input.sample().pointers).toEqual([{ id: 2, x: 10, y: 20, down: true }])
    expect(input.sample().pointers).toEqual([{ id: 2, x: 10, y: 20, down: true }])
  })

  it('没有按下的鼠标移动也算输入：sample().mouse = 设计坐标（只在变过时带上）；离开画布 → null；按下时指针与悬停同位置', () => {
    const input = new WebInput({ w: 400, h: 300 })
    input.attach(fakeTarget(), canvas)
    expect(input.sample().mouse).toBeUndefined() // 鼠标没来过：不带字段（省略 = 保持）
    input.pointerMove({ pointerId: 7, clientX: 200, clientY: 150 }, canvas) // 曾直接 return：悬停位置拿不到
    expect(input.sample()).toEqual({ axes: { x: 0, y: 0 }, buttons: expect.anything(), pointers: [], mouse: { x: 200, y: 150 } })
    expect(input.sample().mouse).toBeUndefined() // 没再动：不再带
    input.pointerDown({ pointerId: 7, clientX: 210, clientY: 150 }, canvas)
    const s = input.sample()
    expect([s.pointers, s.mouse]).toEqual([[{ id: 7, x: 210, y: 150, down: true }], { x: 210, y: 150 }])
    ;(canvas as unknown as ReturnType<typeof fakeTarget>).fire('pointerleave', {})
    expect(input.sample().mouse).toBeNull()
  })
})
