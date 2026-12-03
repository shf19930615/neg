import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 08-tilemap --runs 5 --ticks 600（2026-12-03）：walker jumps 24 / px 88、idle px 24、rects 5 */
export const constraints = defineConstraints('08-tilemap', (c) => {
  c('jumps_mean', { bot: 'walker', note: '自动行走每 25 tick 跳一次：600 tick = 24（报告 24）' }).between(15, 30)
  c('px_mean', { bot: 'walker', note: '行走被墙 / 台阶阻挡后 x 停在 88 附近（报告 88）：碰撞体偏移正确' }).between(60, 120)
  c('px_mean', { bot: 'idle', note: '不按键 → 原地（报告 24）' }).below(40)
  c('rects_mean', { note: '贪心合并后的碰撞矩形数 ≤ 8（报告 5）' }).below(8)
})
