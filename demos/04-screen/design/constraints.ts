import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 04-screen --runs 5 --ticks 600（2026-12-03）：cycler modeIndex 1、tall 2、idle 0、modeChanges 1 */
export const constraints = defineConstraints('04-screen', (c) => {
  c('modeIndex_mean', { bot: 'cycler', note: '切模式 bot 的终态不是初始 contain(0)（报告 1）' }).between(1, 3)
  c('modeIndex_mean', { bot: 'idle', note: '不按键 → 停在 contain（报告 0）' }).below(1)
  c('modeChanges_mean', { bot: 'tall', note: '模式至少被设置过一次（报告 1）' }).above(0)
})
