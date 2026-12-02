import type { Bot } from '@neg/core-api'

export const bots: Record<string, Bot> = {
  /** 每 20 tick 按一次 a → 触发 manual 事件 */
  pulsar: { name: 'pulsar', skill: 0.5, decide: (_w, _s, ctx) => (ctx.tick % 20 === 0 ? { buttons: { a: true } } : { buttons: { a: false } }) },
  /** 乱按（随机只能用 ctx.rng） */
  random: { name: 'random', skill: 0.2, decide: (_w, _s, ctx) => ({ buttons: { a: ctx.rng.chance(0.1) } }), reset() {} },
  idle: { name: 'idle', skill: 0, decide: () => ({}) },
}
