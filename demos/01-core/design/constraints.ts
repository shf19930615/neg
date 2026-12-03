import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 01-core --runs 5 --ticks 600（2026-12-03）：pulses 10、followerDist 9.38、alignment -0.85（三种 bot 相同：场景与输入无关） */
export const constraints = defineConstraints('01-core', (c) => {
  c('pulses_mean', { note: '每 60 tick 一次脉冲：600 tick = 10（报告 10）' }).between(9, 11)
  c('followerDist_mean', { bot: 'random', note: '跟随者收敛到脉冲源附近（报告 9.38）' }).below(15)
  c('alignment_mean', { bot: 'pulsar', note: '示向向量与参考方向的点积稳定为负（报告 -0.85）' }).between(-1, -0.5)
})
