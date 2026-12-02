import type { Bot } from '@neg/core-api'

export const bots: Record<string, Bot> = {
  idle: { name: 'idle', skill: 0, decide: () => ({}) },
  /** 第 1 tick 切 walk、第 5 tick 让木桩播 hit、第 9 tick 切 speed ×2 */
  walker: { name: 'walker', skill: 0.5, decide: (_w, _s, ctx) => (ctx.tick === 0 ? { buttons: { x: true } } : ctx.tick === 4 ? { buttons: { a: true } } : ctx.tick === 8 ? { buttons: { b: true } } : {}) },
  /** 每 90 tick 循环 idle → walk → spin → idle */
  switcher: { name: 'switcher', skill: 0.3, decide: (_w, _s, ctx) => (ctx.tick % 90 === 0 ? { buttons: { start: true } } : ctx.tick % 90 === 30 ? { buttons: { x: true } } : ctx.tick % 90 === 60 ? { buttons: { y: true } } : {}) },
}
