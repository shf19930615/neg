import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 07-physics --runs 5 --ticks 600（2026-12-03）：jumper px 370 / py 244.8、topdownX 108、traceLen 600、idle px 30 */
export const constraints = defineConstraints('07-physics', (c) => {
  c('px_mean', { bot: 'jumper', note: '向右连跳 600 tick 后 x ≈ 370（报告 370）：既没穿墙也没卡死' }).between(300, 420)
  c('py_mean', { bot: 'jumper', note: '落地高度 ≈ 245（报告 244.8）：站在地面上' }).between(240, 250)
  c('px_mean', { bot: 'idle', note: '不按键 → 原地（报告 30）' }).below(40)
  c('topdownX_mean', { note: 'TopDown 推挤位移有界（报告 108）' }).between(50, 150)
  c('traceLen_mean', { note: '轨迹记录满 600（报告 600）' }).above(500)
})
