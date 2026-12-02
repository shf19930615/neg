import type { Bot } from '@neg/core-api'

/** 指针 bot：按脚本点击 / 滑动 / 长按（确定性，不依赖 rng） */
export const bots: Record<string, Bot> = {
  /** 每 30 tick 在固定点按一次（tap） */
  tapper: {
    name: 'tapper',
    skill: 0.5,
    decide: (_w, _s, ctx) => {
      const phase = ctx.tick % 30
      if (phase === 0) return { pointers: [{ id: 1, x: 100, y: 100, down: true }] }
      if (phase === 3) return { pointers: [{ id: 1, x: 100, y: 100, down: false }] }
      if (phase < 3) return { pointers: [{ id: 1, x: 100, y: 100, down: true }] }
      return {}
    },
  },
  /** 每 60 tick 做一次长按（40 tick） */
  holder: {
    name: 'holder',
    skill: 0.5,
    decide: (_w, _s, ctx) => {
      const phase = ctx.tick % 60
      if (phase === 0) return { pointers: [{ id: 2, x: 300, y: 200, down: true }] }
      if (phase > 0 && phase <= 40) return { pointers: [{ id: 2, x: 300, y: 200, down: true }] }
      if (phase === 41) return { pointers: [{ id: 2, x: 300, y: 200, down: false }] }
      return {}
    },
  },
  /** WASD 乱走 + 偶尔空格 */
  walker: {
    name: 'walker',
    skill: 0.3,
    decide: (_w, _s, ctx) => (ctx.tick % 20 === 0 ? { axes: { x: ctx.rng.sign(), y: ctx.rng.sign() }, buttons: { a: ctx.rng.chance(0.3) } } : {}),
    reset() {},
  },
  idle: { name: 'idle', skill: 0, decide: () => ({}) },
}
