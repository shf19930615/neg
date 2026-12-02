import type { Bot } from '@neg/core-api'

export const bots: Record<string, Bot> = {
  /** 每 40 tick 切到下一个模式 */
  cycler: { name: 'cycler', skill: 0.5, decide: (_w, _s, ctx) => (ctx.tick % 40 === 0 ? { buttons: { right: true } } : { buttons: { right: false } }) },
  /** 切到 fitHeight 后不动 */
  tall: { name: 'tall', skill: 0.5, decide: (_w, _s, ctx) => (ctx.tick === 0 ? { buttons: { x: true } } : ctx.tick === 1 ? { buttons: { x: false } } : {}) },
  idle: { name: 'idle', skill: 0, decide: () => ({}) },
}
