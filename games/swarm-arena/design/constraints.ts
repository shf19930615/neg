import { defineConstraints } from '@neg/core-api'

/**
 * 设计约束（数值意义上的"好玩"）—— 区间来自真实报告：
 *   `neg simulate --game swarm-arena`（= demo.simulate：bots random/dodge/kiter/camper × 12 局 × 18000 tick）
 * 2026-12-06 报告（reports/swarm-arena-20261206-030534.simulate.md；波次 16 / +6）：
 *   random  ticks_p50 2949（49 s）· score 3801 · wave 5.3 · maxCombo 44 · pickups 0.33
 *   dodge   ticks_p50 3989（66 s）· score 9949 · wave 7.4 · maxCombo 126
 *   kiter   ticks_p50 4954（83 s）· score 12683 · wave 8.8 · maxCombo 145 · pickups 1.08
 *   camper  ticks_p50 2630（44 s）· score 2723 · wave 4.6 · maxCombo 31 · pickups 0
 *   全部 bot：gameOver_rate 1.0、ticks_stopped_rate 1.0、hits_mean ≈ 3（3 命即死，回血只是少量补偿）
 *
 * 可证伪的技能排序：kiter > dodge > random > camper（站桩有自动瞄准能撑一会儿，但拿不到道具、连击低）。
 * 注 1：games/_shared/games.test.ts 只用 2 局（seed 1、2）验证同一份 constraints —— p50 类指标在小样本上方差很大，
 *       每条阈值都同时核对过 2 局样本（kiter 4112 / dodge 3697 / random 2609 / camper 2676），并写进 note。
 * 注 2：CLAUDE.md 12 —— AI 不得为了让 validate 通过而放宽区间；调数值是平衡工作（改 yaml → 重跑 simulate），改区间是人的决策。
 */
export const constraints = defineConstraints('swarm-arena', (c) => {
  // 乱按的玩家
  c('ticks_p50', { bot: 'random', note: '乱按的玩家中位存活 30–55 s（报告 2949 = 49 s；2 局 2609）：开局不会秒死，也没有安全站位' }).between(1800, 3300)
  c('ticks_stopped_rate', { bot: 'random', note: '乱按的玩家一定会死（报告 1.0）：游戏必须能结束' }).above(0.9)
  c('gameOver_rate', { bot: 'random', note: '5 分钟内必然结束（报告 1.0）' }).above(0.9)
  c('wave_mean', { bot: 'random', note: '乱按平均到不了第 7 波（报告 5.3）' }).below(7)
  // 会躲的玩家
  c('ticks_p50', { bot: 'dodge', note: '会躲的玩家中位存活 > 乱按的上界 3300（报告 3989 = 66 s；2 局 3697）：闪避有回报' }).above(3300)
  c('ticks_p50', { bot: 'dodge', note: '会躲的玩家中位存活 < 绕圈的下界 4000（报告 3989；2 局 3697）' }).below(4000)
  c('score_mean', { bot: 'dodge', note: '会躲的玩家平均得分 > 乱按的 1.7 倍（报告 9949 vs 3801；2 局 7075 vs 3025）' }).above(6500)
  c('maxCombo_mean', { bot: 'dodge', note: '会躲的玩家平均最大连击 ≥ 60（报告 126；2 局 77）：进入 ×3 档' }).above(60)
  c('gameOver_rate', { bot: 'dodge', note: '会躲的玩家最终也会被淹没（报告 1.0）：难度随波次上升' }).above(0.9)
  // 绕圈的玩家
  c('ticks_p50', { bot: 'kiter', note: '绕圈的玩家中位存活 > 会躲的上界 4000（报告 4954 = 83 s；2 局 4112）' }).above(4000)
  c('wave_mean', { bot: 'kiter', note: '绕圈的玩家平均撑到第 7 波以后（报告 8.8；2 局 7.5）' }).above(7)
  c('score_mean', { bot: 'kiter', note: '绕圈的玩家平均得分 > 8000（报告 12683；2 局 8435）' }).above(8000)
  c('pickups_mean', { bot: 'kiter', note: '绕圈的玩家平均捡到 ≥ 1 个道具（报告 1.08；2 局 1.0）：走位有额外回报' }).above(0.5)
  c('gameOver_rate', { bot: 'kiter', note: '最强的 bot 也会被淹没（报告 1.0）：没有"安全站位"' }).above(0.9)
  // 站桩
  c('ticks_p50', { bot: 'camper', note: '站桩中位存活 30–55 s（报告 2630 = 44 s；2 局 2676）：自动瞄准让它撑得住前几波，但是四种玩家里最短的' }).between(1800, 3300)
  c('ticks_p50', { bot: 'camper', note: '站桩中位存活 < 乱按的报告值（报告 2630 < 2949）' }).below(2949)
  c('score_mean', { bot: 'camper', note: '站桩乱射也有 ≥ 2500 分（报告 2723；2 局 3060）：最低限度的正反馈' }).above(2500)
  c('pickups_mean', { bot: 'camper', note: '道具位置随机：站着不动平均捡不到 0.1 个（报告 0）：不能靠站位白拿' }).below(0.1)
  c('maxCombo_mean', { bot: 'camper', note: '站桩的最大连击平均 < 60（报告 31）：连击靠走位收割虫群' }).below(60)
  c('wave_mean', { bot: 'camper', note: '站桩平均到不了第 7 波（报告 4.6）' }).below(7)
  // 全体（不带 bot = 对每个 bot 序列都必须成立）
  c('hits_mean', { note: '所有 bot 都是 3 命即死量级（报告 3.0–3.08）：回血道具只是少量补偿' }).below(4)
})
