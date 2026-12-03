import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 15-assets --runs 5 --ticks 600（2026-12-03）：fixedIssues 0、frameCount 16、atlasRects 19、atlasOverlaps 0、wavBits 16、currentFrame 11 */
export const constraints = defineConstraints('15-assets', (c) => {
  c('fixedIssues_mean', { note: '修好的清单 0 问题（报告 0）' }).below(1)
  c('frameCount_mean', { note: '4×4 精灵表切出 16 帧（报告 16）' }).between(15, 17)
  c('atlasRects_mean', { note: '图集放下全部 16 帧 + 3 占位符（报告 19）' }).between(18, 20)
  c('atlasOverlaps_mean', { note: '图集无重叠（报告 0）' }).below(1)
  c('wavBits_mean', { note: 'WAV 16 位（报告 16）' }).above(15)
  c('currentFrame_mean', { bot: 'idle', note: '帧轮播位置在 0..15 内（报告 11）' }).between(0, 16)
})
