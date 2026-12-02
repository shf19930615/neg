import type { Bot } from '@neg/core-api'

export const bots: Record<string, Bot> = {
  /** 向右下走 2 秒再向左上走：相机跟随并最终撞到世界边界 */
  mover: { name: 'mover', skill: 0.5, decide: (_w, _s, ctx) => ((Math.floor(ctx.tick / 120) % 2 === 0) ? { axes: { x: 1, y: 0.6 } } : { axes: { x: -1, y: -0.6 } }) },
  /** 冲向左上角：验证钳位 */
  corner: { name: 'corner', skill: 0.5, decide: () => ({ axes: { x: -1, y: -1 } }) },
  idle: { name: 'idle', skill: 0, decide: () => ({}) },
}
