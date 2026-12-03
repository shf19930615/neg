import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 06-collision --runs 5 --ticks 600（2026-12-03）：begin 62.8、ballWall 37.8、ballBall 18.8、meanSpeed 80.61 */
export const constraints = defineConstraints('06-collision', (c) => {
  c('begin_mean', { note: '600 tick 内 begin 事件 50–80 次（报告 62.8）：碰撞在持续发生' }).between(50, 80)
  c('ballWall_mean', { bot: 'idle', note: '球 × 墙 begin 事件（报告 37.8）' }).between(30, 45)
  c('meanSpeed_mean', { note: '平均速率有界：反射不增能（报告 80.61，初速 80）' }).between(60, 100)
})
