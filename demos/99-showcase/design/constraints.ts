import { defineConstraints } from '@neg/core-api'

/**
 * 设计约束（数值意义上的"好玩"）—— 区间来自真实报告：
 *   `neg simulate --demo 99-showcase --bots random,dodge,camper --runs 20 --ticks 18000`（reports/99-showcase-*.simulate.md）
 * 2026-12-03 报告：random ticks_p50 3547 / dodge 9266 / camper 3722；hits_mean ≈ 3.1（3 命即死）；kills_mean 25 / 43 / 25；score_mean 521 / 805 / 541。
 *
 * 规则（CLAUDE.md 12）：AI 不得为了让 validate 通过而放宽区间 —— 调数值是平衡工作（改 yaml → 重跑 simulate），改区间是人的决策。
 * 注：hits_mean 对三种 bot 都 ≈ 3（3 次受击必死，道具只回少量血），不能区分技能；技能的信号是存活时长 ticks_p50。
 */
export const constraints = defineConstraints('showcase', (c) => {
  c('ticks_p50', { bot: 'random', note: '乱按的玩家中位存活 59 s（报告 3547）：太短 = 开局即死，太长 = 没有威胁' }).between(1800, 7200)
  c('ticks_stopped_rate', { bot: 'random', note: '乱按的玩家 95% 以上会在 5 分钟内死掉（报告 1.0）：游戏必须能结束' }).above(0.9)
  c('ticks_p50', { bot: 'dodge', note: '会躲的玩家中位存活 ≥ 100 s（报告 9266）：闪避有回报' }).above(6000)
  c('gameOver_rate', { bot: 'dodge', note: '会躲的玩家最终也会被淹没（报告 1.0）：难度随波次上升，没有"安全站位"' }).above(0.9)
  c('kills_mean', { bot: 'dodge', note: '会躲的玩家平均击杀 ≥ 30（报告 42.75）：躲的同时打得到' }).above(30)
  c('score_mean', { bot: 'camper', note: '守中央乱射也有 ≥ 300 分（报告 541）：最低限度的正反馈' }).above(300)
  c('powerups_mean', { bot: 'camper', note: '道具位置随机：站着不动平均捡不到 3 个（报告 0.25）：不能靠站位白拿' }).below(3)
  c('hits_mean', { bot: 'random', note: '乱按的玩家平均受击 < 4（报告 3.1）：3 命即死，回血道具只是少量补偿' }).below(4)
})
