import type { Bot } from '@neg/core-api'

export const bots: Record<string, Bot> = {
  /** 一直向右，每 45 tick 跳一次 */
  jumper: { name: 'jumper', skill: 0.6, decide: (_w, _s, ctx) => (ctx.tick % 45 === 0 ? { axes: { x: 1 }, buttons: { a: true } } : ctx.tick % 45 === 3 ? { axes: { x: 1 }, buttons: { a: false } } : { axes: { x: 1 } }) },
  /** 原地满跳（按住） */
  hopper: { name: 'hopper', skill: 0.5, decide: (_w, _s, ctx) => (ctx.tick % 60 === 0 ? { buttons: { a: true } } : ctx.tick % 60 === 50 ? { buttons: { a: false } } : {}) },
  idle: { name: 'idle', skill: 0, decide: () => ({}) },
}
