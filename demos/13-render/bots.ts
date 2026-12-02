import type { Bot } from '@neg/core-api'

export const bots: Record<string, Bot> = {
  idle: { name: 'idle', skill: 0, decide: () => ({}) },
  /** 向右 60 tick，再向左 60 tick：相机跟随 → 剔除集合持续变化 */
  runner: { name: 'runner', skill: 0.5, decide: (_w, _s, ctx) => (ctx.tick % 120 < 60 ? { axes: { x: 1 } } : { axes: { x: -1 } }) },
  /** 每 30 tick 用 rng 换一个方向 */
  wanderer: {
    name: 'wanderer',
    skill: 0.3,
    decide: (_w, _s, ctx) => {
      if (ctx.tick % 30 !== 0) return {}
      const k = Math.floor(ctx.rng.next() * 4)
      return { axes: { x: k === 0 ? 1 : k === 1 ? -1 : 0, y: k === 2 ? 1 : k === 3 ? -1 : 0 } }
    },
  },
}
