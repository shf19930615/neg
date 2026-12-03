import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 09-camera --runs 5 --ticks 600（2026-12-03）：cameraCount 3、lagDist mover 70 / corner 239 / idle 0、camZoom 1 */
export const constraints = defineConstraints('09-camera', (c) => {
  c('cameraCount_mean', { note: '三台相机：主 / 画中画 / 小地图（报告 3）' }).above(2)
  c('lagDist_mean', { bot: 'idle', note: '静止时相机对准玩家：滞后 0（报告 0）' }).below(1)
  c('lagDist_mean', { bot: 'mover', note: '移动中相机滞后有界：不超过 120 px（报告 70；稳态 ≈ 速度/平滑 = 22.5，终值取决于停步时刻）' }).between(10, 120)
  c('camZoom_mean', { bot: 'mover', note: '不按缩放键 → zoom 1（报告 1）' }).between(0.99, 1.01)
})
