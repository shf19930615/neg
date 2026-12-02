import type { Bot } from '@neg/core-api'

/** 指针 bot：点击按钮 / 拖滑杆 / 点世界空间 */
export const bots: Record<string, Bot> = {
  /** 每 40 tick 点一次按钮（100,60） */
  clicker: {
    name: 'clicker',
    skill: 0.5,
    decide: (_w, _s, ctx) => {
      const phase = ctx.tick % 40
      if (phase === 0 || phase === 1) return { pointers: [{ id: 1, x: 100, y: 60, down: true }] }
      if (phase === 2) return { pointers: [{ id: 1, x: 100, y: 60, down: false }] }
      return {}
    },
  },
  /** 把滑杆从左拖到右（每 tick 一步） */
  dragger: {
    name: 'dragger',
    skill: 0.5,
    decide: (_w, _s, ctx) => {
      if (ctx.tick < 60) return { pointers: [{ id: 1, x: 220 + ctx.tick * 2, y: 50, down: true }] }
      if (ctx.tick === 60) return { pointers: [{ id: 1, x: 340, y: 50, down: false }] }
      return {}
    },
  },
  /** 按住世界空间的空白处（300,250）→ 粉点朝它走 */
  worldToucher: {
    name: 'worldToucher',
    skill: 0.5,
    decide: () => ({ pointers: [{ id: 1, x: 300, y: 250, down: true }] }),
  },
  idle: { name: 'idle', skill: 0, decide: () => ({}) },
}
