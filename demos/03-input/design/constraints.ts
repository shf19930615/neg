import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 03-input --runs 5 --ticks 600（2026-12-03）：tapper count_tap 20、holder count_longPress 10、walker flashes 4.2 */
export const constraints = defineConstraints('03-input', (c) => {
  c('count_tap_mean', { bot: 'tapper', note: '每 30 tick 一次 tap：600 tick = 20 次识别（报告 20）' }).between(15, 25)
  c('count_longPress_mean', { bot: 'holder', note: '按住 ≥ 30 tick 的长按：600 tick = 10 次（报告 10）' }).between(5, 15)
  c('flashes_mean', { bot: 'walker', note: '滑动手势驱动闪光的次数（报告 4.2）' }).above(0)
})
