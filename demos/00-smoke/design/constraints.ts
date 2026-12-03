import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 00-smoke --runs 5 --ticks 600（2026-12-03）：spinner rotation 20、drifter rectX 192 */
export const constraints = defineConstraints('00-smoke', (c) => {
  c('rotation_mean', { bot: 'spinner', note: '旋转矩形 2 rad/s：600 tick = 20 rad（报告 20）' }).between(19, 21)
  c('rectX_mean', { bot: 'drifter', note: '漂移 bot 把矩形推离原点但留在 400 宽画面内（报告 192）' }).between(150, 250)
  c('rectX_mean', { bot: 'spinner', note: '只旋转不漂移：x 不动（报告 0）' }).below(1)
})
