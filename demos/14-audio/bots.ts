import type { Bot } from '@neg/core-api'
import type { ButtonName } from '@neg/engine'

const PATTERN = ['a', 'x', 'y'] as const

export const bots: Record<string, Bot> = {
  idle: { name: 'idle', skill: 0, decide: () => ({}) },
  /** 每 10 tick 敲一个触控板（a/x/y），第 5 tick 开 bgm，第 35 tick 静音 sfx，第 65 tick 解除 */
  drummer: {
    name: 'drummer',
    skill: 0.5,
    decide: (_w, _s, ctx) => {
      const t = ctx.tick
      const phase = t % 10
      const pick = (tick: number): ButtonName => PATTERN[(tick / 10) % PATTERN.length | 0] ?? 'a'
      if (phase === 0) return { buttons: { [pick(t)]: true } }
      if (phase === 1) return { buttons: { [pick(t - 1)]: false } }
      if (t === 5) return { buttons: { b: true } }
      if (t === 7) return { buttons: { b: false } }
      if (t === 35) return { buttons: { start: true } }
      if (t === 37) return { buttons: { start: false } }
      if (t === 65) return { buttons: { start: true } }
      if (t === 67) return { buttons: { start: false } }
      return {}
    },
  },
  /** 只调音量：up / up / right（master 0.8 → 1.0，music 0.5 → 0.6） */
  mixer: {
    name: 'mixer',
    skill: 0.2,
    decide: (_w, _s, ctx) => {
      const t = ctx.tick
      if (t === 2 || t === 8 || t === 14) return { buttons: { up: true } }
      if (t === 4 || t === 10 || t === 16) return { buttons: { up: false } }
      if (t === 20) return { buttons: { right: true } }
      if (t === 22) return { buttons: { right: false } }
      return {}
    },
  },
}
