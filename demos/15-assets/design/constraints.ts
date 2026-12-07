import { defineConstraints } from '@neg/core-api'

/** 依据：neg simulate --demo 15-assets --runs 5 --ticks 600（2026-12-06，B10：bg 改为外部文件资产）：fixedIssues 0、forgeAssets 8、forgeFiles 2、forgeSkipped 2、forgeIssues 0、frameCount 6、heroPalette 6、tilesPalette 24、atlasRects 10、atlasOverlaps 0、wavSampleRate 22050；clicker audioPlayed 30、idle 0 */
export const constraints = defineConstraints('15-assets', (c) => {
  c('fixedIssues_mean', { note: '修好的清单 0 问题（报告 0）' }).below(1)
  c('forgeAssets_mean', { note: 'forge.yaml 的 8 个资产全部生成（报告 8；T11 加了 BMFont 图集 tiny12）' }).between(8, 8)
  c('forgeIssues_mean', { note: '预算全过 0 问题（报告 0）：改坏 forge.yaml 这里先红，neg assets gen 也会拒绝落盘' }).below(1)
  c('frameCount_mean', { note: 'hero 精灵表切出 6 帧（报告 6）' }).between(6, 6)
  c('forgeFiles_mean', { note: '2 个外部文件资产（bg 美术稿、tiny12 BMFont 页图片：neg font import 登记的 generator: file；报告 2）—— 无头跑时跳过（forgeSkipped 2），页面从 assets/ 换入' }).between(2, 2)
  c('forgeSkipped_mean', { bot: 'idle', note: '无头没有文件系统：外部文件资产跳过 2 个（报告 2）' }).between(2, 2)
  c('heroPalette_mean', { note: 'hero 5 色 + 透明 = 6（报告 6；forge.yaml 预算 ≤ 8）' }).between(5, 8)
  c('atlasRects_mean', { note: '图集放下 hero 6 帧 + 3 占位符 + tiles（报告 10；外部文件 bg 不进图集）' }).between(10, 10)
  c('atlasOverlaps_mean', { note: '图集无重叠（报告 0）' }).below(1)
  c('wavSampleRate_mean', { note: '锻造的 WAV 22050 Hz（报告 22050）' }).between(22000, 22100)
  // clicker 每 20 tick 按 a：600 tick 播 30 次 jump（曾把 bot 的松开当空输入吞掉：只按下一次 → 1 次）
  c('audioPlayed_mean', { bot: 'clicker', note: '30 次按键 = 30 次 jump（报告 30）' }).between(28, 32)
  c('audioPlayed_mean', { bot: 'idle', note: '不按键 → 未解锁 → 0（报告 0）' }).below(1)
  c('currentFrame_mean', { bot: 'idle', note: '帧轮播位置在 0..5 内（报告 2）' }).between(0, 5)
})
