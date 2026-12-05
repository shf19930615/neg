import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 14-audio --runs 5 --ticks 600（2026-12-05，isEmptyInput 修复后重跑）：audioPlayed idle 0 / drummer 95 / mixer 39；audioDropped idle 40 / drummer 5；mixer volMaster 1.0 */
export const constraints = defineConstraints('14-audio', (c) => {
  c('audioPlayed_mean', { bot: 'idle', note: '没有手势 → 未解锁 → 0 次播放（报告 0）' }).below(1)
  c('audioDropped_mean', { bot: 'idle', note: '节拍器每 15 tick 请求一次：600 tick = 40 次全部丢弃（报告 40）' }).between(35, 45)
  // 鼓点 60 次（每 10 tick）+ 节拍器 40 次（每 15 tick）= 100 次请求；sfx 静音窗口（tick 37–65）丢 5 次 → 播 95
  // （曾把 bot 的松开当空输入吞掉：鼓点只按下一次 → 6 次）
  c('audioPlayed_mean', { bot: 'drummer', note: '鼓点 + 节拍器在静音窗口外全部播出（报告 95）' }).between(90, 100)
  c('audioDropped_mean', { bot: 'drummer', note: '静音窗口里丢弃的请求（报告 5）' }).between(3, 8)
  c('audioPlayed_mean', { bot: 'mixer', note: '只调音量的 bot 解锁后节拍器全部播出（报告 39）' }).above(30)
  c('volMaster_mean', { bot: 'mixer', note: '↑ 三次各 +0.1 → 0.8 + 0.3 钳到 1.0（报告 1.0；曾只登记第一次按下 → 0.9）' }).between(0.95, 1)
})
