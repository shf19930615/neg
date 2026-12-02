import type { Bot } from '@neg/core-api'

/** bot：确定性玩家。随机只能用 ctx.rng。 */
export const bots: Record<string, Bot> = {
  /** 按住右 → 方块两倍速 */
  spinner: {
    name: 'spinner',
    skill: 0.5,
    decide: () => ({ axes: { x: 1 } }),
  },
  /** 随机左右切换方向（有记忆 → reset） */
  drifter: {
    name: 'drifter',
    skill: 0.3,
    decide: (_world, _self, ctx) => (ctx.tick % 30 === 0 ? { axes: { x: ctx.rng.sign() } } : {}),
    reset() {},
  },
}
