import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 10-tween --runs 5 --ticks 600（2026-12-03）：active 32、eases 31、yoyoX 105 */
export const constraints = defineConstraints('10-tween', (c) => {
  c('active_mean', { note: '画廊 31 个 repeat+yoyo 循环 tween + 1 个 yoyo 点 = 32 永不结束（报告 32）' }).between(25, 40)
  c('eases_mean', { note: '31 种缓动（报告 31）' }).between(30, 32)
  c('yoyoX_mean', { note: 'yoyo 点在 20–360 的轨道内（报告 105）' }).between(15, 365)
})
