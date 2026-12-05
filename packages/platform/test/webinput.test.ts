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
})
