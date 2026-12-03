import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 11-animation --runs 5 --ticks 600（2026-12-03）：walker hitEnds 7 / replays 6 / heroSpeed 2；idle hitEnds 0；switcher heroFrame 7 */
export const constraints = defineConstraints('11-animation', (c) => {
  c('hitEnds_mean', { bot: 'walker', note: '非循环 hit 每 90 tick 播完一次（30 播 + 60 等重播）：600 tick ≈ 7 次（报告 7）' }).between(5, 9)
  c('replays_mean', { bot: 'walker', note: '自动重播 = hitEnds − 1（报告 6）' }).between(4, 8)
  c('heroSpeed_mean', { bot: 'walker', note: '按 b 一次 → speedScale 2（报告 2）' }).between(1.9, 2.1)
  c('hitEnds_mean', { bot: 'idle', note: '不触发 → 木桩从不播完（报告 0）' }).below(1)
  c('heroFrame_mean', { bot: 'switcher', note: '切 spin 的 hero 帧索引在推进（报告 7）' }).above(0)
})
