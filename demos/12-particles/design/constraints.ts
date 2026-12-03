import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 12-particles --runs 5 --ticks 600（2026-12-03）：fireCount 65.8、peak 202.8、fireworks bursts 13.6 / burstCount 32.2、dragger hotTicks 90 */
export const constraints = defineConstraints('12-particles', (c) => {
  c('fireCount_mean', { note: '火焰 rate 120、寿命 0.4–0.9 s → 稳态 ≈ 65 粒（报告 65.8）' }).between(50, 80)
  c('peak_mean', { note: '三发射器粒子峰值有界（≤ max 之和；报告 202.8）' }).between(150, 260)
  c('bursts_mean', { bot: 'fireworks', note: '每 45 tick 一次烟花：600 tick ≈ 13 次（报告 13.6）' }).above(10)
  c('burstCount_mean', { bot: 'fireworks', note: '烟花粒子存活数 > 20（报告 32.2）' }).above(20)
  c('hotTicks_mean', { bot: 'dragger', note: '拖拽 90 tick 高亮（报告 90）' }).above(60)
})
