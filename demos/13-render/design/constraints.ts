import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 13-render --runs 5 --ticks 600（2026-12-03；T11 后重跑）：total 141（加了两个中文文字实体）、visible idle 76 / runner 76 / wanderer 59.6、culled runner 59、visibleNoCull 135 */
export const constraints = defineConstraints('13-render', (c) => {
  // T11：加了中文标题（屏幕层）与中文标签（世界层）两个文字实体 → 141；区间随之更新（结构计数，不是平衡数值）
  c('total_mean', { note: '候选条目 141 = 120 精灵 + 10 标签 + 3 HUD + hero + hero 标签 + 位图文字 + 中文标题 / 标签（报告 141）' }).between(138, 144)
  c('visible_mean', { bot: 'idle', note: '相机居中时可见 60–90 条（报告 76）：剔除生效且画面不空' }).between(60, 90)
  c('culled_mean', { bot: 'runner', note: '来回跑动时剔除 40–80 条（报告 59）' }).between(40, 80)
  c('visibleNoCull_mean', { note: '关闭剔除 = 全部可见（报告 135）' }).above(130)
})
