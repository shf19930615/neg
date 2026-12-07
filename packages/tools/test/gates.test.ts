import { afterEach, describe, expect, it } from 'vitest'
import { gate } from './_gates'

describe('gate：缺依赖时的跳过', () => {
  afterEach(() => {
    delete process.env['NEG_STRICT_GATES']
  })
  it('默认：缺依赖 → 返回 true（跳过），不缺 → false；NEG_STRICT_GATES=1 → 缺依赖直接抛错', () => {
    delete process.env['NEG_STRICT_GATES']
    expect([gate(false, 'Chromium'), gate(true, 'Chromium')]).toEqual([true, false])
    process.env['NEG_STRICT_GATES'] = '1'
    expect(gate(true, 'Chromium')).toBe(false)
    expect(() => gate(false, 'Chromium')).toThrow('NEG_STRICT_GATES=1：缺少 Chromium —— 这个套件不允许被静默跳过')
  })
})
