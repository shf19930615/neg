import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 07-physics --runs 5 --ticks 600（2026-12-05，isEmptyInput 修复后重跑）：jumper px 370 / py 204.1、hopper py 245、topdownX 108、traceLen 600、idle px 30 */
export const constraints = defineConstraints('07-physics', (c) => {
  c('px_mean', { bot: 'jumper', note: '向右连跳 600 tick 后 x ≈ 370（报告 370）：既没穿墙也没卡死' }).between(300, 420)
  // jumper 是 3 tick 短按（短跳）：结束快照可能落在平台 3（中心 ≈ 127）/ 平台 2（≈ 177）/ 地面（≈ 245）或跳跃途中 —— 只约束"在关卡内、没穿地"
  // （曾把 bot 的松开当空输入吞掉 → a 一直按住变成满跳、快照恰好在地面 245；修复后报告 204.1）
  c('py_mean', { bot: 'jumper', note: '结束高度在平台 3 与地面之间（报告 204.1）：没穿过地面、没飞出关卡' }).between(110, 250)
  c('py_mean', { bot: 'hopper', note: '原地满跳的快照在地面（报告 245）' }).between(240, 250)
  c('px_mean', { bot: 'idle', note: '不按键 → 原地（报告 30）' }).below(40)
  c('topdownX_mean', { note: 'TopDown 推挤位移有界（报告 108）' }).between(50, 150)
  c('traceLen_mean', { note: '轨迹记录满 600（报告 600）' }).above(500)
})
