import type { Bot } from '@neg/core-api'

export const bots: Record<string, Bot> = {
  idle: { name: 'idle', skill: 0, decide: () => ({}) },
  /** 每 20 tick 按 a（页面壳用它演示"刷新仍在"的存档：按一次记一次） */
  clicker: { name: 'clicker', skill: 0, decide: (_w, _s, ctx) => (ctx.tick % 20 === 0 ? { buttons: { a: true } } : ctx.tick % 20 === 2 ? { buttons: { a: false } } : {}) },
}
