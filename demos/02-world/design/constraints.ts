import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 02-world --runs 5 --ticks 600（2026-12-05）：entities 10、rewinds 1、events 2、detects 2、probeX 246.7 */
export const constraints = defineConstraints('02-world', (c) => {
  c('entities_mean', { bot: 'driver', note: 'spawn / despawn 循环后实体数有界（报告 10）' }).between(5, 20)
  c('rewinds_mean', { bot: 'driver', note: '每局都有 snapshot → restore 回退演示（报告 1）' }).above(0)
  c('events_mean', { bot: 'driver', note: '事件总线有流量（报告 2）' }).above(0)
  c('detects_mean', { note: '探测器 3.2 s 一趟：600 tick 内用 querySolids 传感器检测到墙 1–3 次（报告 2；回滚会倒带计数）' }).between(1, 3)
  c('probeX_mean', { note: '探测器始终在左边缘与墙之间巡逻（报告 246.7；墙左缘 300）' }).below(300)
})
