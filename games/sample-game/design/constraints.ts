import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --game sample-game --runs 5 --ticks 600（脚手架：runner 吃满 3 枚、停在 x ≈ 326；idle 原地 40）。改成你的游戏后按真实报告重写区间 */
export const constraints = defineConstraints('sample-game', (c) => {
  c('score_mean', { bot: 'runner', note: '一直往右走吃完 3 枚金币（报告 3）' }).between(2, 3)
  c('x_mean', { bot: 'runner', note: '吃完第三枚金币时在 x ≈ 326（报告 326；isOver 后不再走）' }).between(310, 340)
  c('x_mean', { bot: 'idle', note: '不按键 → 原地（报告 40）' }).below(41)
  c('score_mean', { bot: 'idle', note: '不吃金币（报告 0）' }).below(1)
})
