import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 02-world --runs 5 --ticks 600（2026-12-03）：entities 10、rewinds 1、events 2 */
export const constraints = defineConstraints('02-world', (c) => {
  c('entities_mean', { bot: 'driver', note: 'spawn / despawn 循环后实体数有界（报告 10）' }).between(5, 20)
  c('rewinds_mean', { bot: 'driver', note: '每局都有 snapshot → restore 回退演示（报告 1）' }).above(0)
  c('events_mean', { bot: 'driver', note: '事件总线有流量（报告 2）' }).above(0)
})
