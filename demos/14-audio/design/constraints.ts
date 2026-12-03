import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 14-audio --runs 5 --ticks 600（2026-12-03）：audioPlayed idle 0 / drummer 6 / mixer 39；audioDropped idle 40；mixer volMaster 0.9 */
export const constraints = defineConstraints('14-audio', (c) => {
  c('audioPlayed_mean', { bot: 'idle', note: '没有手势 → 未解锁 → 0 次播放（报告 0）' }).below(1)
  c('audioDropped_mean', { bot: 'idle', note: '节拍器每 15 tick 请求一次：600 tick = 40 次全部丢弃（报告 40）' }).between(35, 45)
  c('audioPlayed_mean', { bot: 'drummer', note: '鼓手在静音期前后只播出少数（报告 6）' }).between(3, 10)
  c('audioPlayed_mean', { bot: 'mixer', note: '只调音量的 bot 解锁后节拍器全部播出（报告 39）' }).above(30)
  c('volMaster_mean', { bot: 'mixer', note: '↑ 两次、↓ 一次 → master 0.8 + 0.1 = 0.9（报告 0.9）' }).between(0.85, 0.95)
})
