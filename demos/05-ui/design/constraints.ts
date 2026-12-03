import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 05-ui --runs 5 --ticks 600（2026-12-03）：clicker clicks 15 / slider 40、dragger slider 100、worldToucher dotDist 0.14 */
export const constraints = defineConstraints('05-ui', (c) => {
  c('clicks_mean', { bot: 'clicker', note: '每 40 tick 点一次按钮：600 tick = 15 次 tap 计数（报告 15）' }).between(10, 20)
  c('slider_mean', { bot: 'dragger', note: '拖到轨道末端 = 100（报告 100）' }).above(90)
  c('slider_mean', { bot: 'clicker', note: '不碰滑杆 → 初值 40 不变（报告 40）' }).between(30, 50)
  c('dotDist_mean', { bot: 'worldToucher', note: '未被 UI 阻挡的指针驱动世界点：位移 > 0（报告 0.14）' }).above(0)
})
