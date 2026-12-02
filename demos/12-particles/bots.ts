import type { Bot } from '@neg/core-api'

export const bots: Record<string, Bot> = {
  idle: { name: 'idle', skill: 0, decide: () => ({}) },
  /** 每 45 tick 在 rng 给定的位置放一次烟花（tap：down 2 tick 后 up） */
  fireworks: {
    name: 'fireworks',
    skill: 0.5,
    decide: (_w, _s, ctx) => {
      const phase = ctx.tick % 45
      if (phase === 0) {
        const x = 40 + Math.floor(ctx.rng.next() * 320)
        const y = 40 + Math.floor(ctx.rng.next() * 150)
        return { pointers: [{ id: 1, x, y, down: true }] }
      }
      if (phase === 2) return { pointers: [{ id: 1, x: 0, y: 0, down: false }] }
      return {}
    },
  },
  /** 拖着火焰发射器从左往右走 */
  dragger: {
    name: 'dragger',
    skill: 0.3,
    decide: (_w, _s, ctx) => {
      if (ctx.tick === 0) return { pointers: [{ id: 1, x: 80, y: 200, down: true }] }
      if (ctx.tick < 90) return { pointers: [{ id: 1, x: 80 + ctx.tick * 2, y: 200 - ctx.tick, down: true }] }
      if (ctx.tick === 90) return { pointers: [{ id: 1, x: 260, y: 110, down: false }] }
      return {}
    },
  },
}
