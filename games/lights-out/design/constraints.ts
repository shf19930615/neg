import { defineConstraints } from '@neg/core-api'

/**
 * 设计约束（数值意义上的"好玩"）—— 区间来自真实报告：
 *   `neg simulate --game lights-out`（demo.simulate：3 bot × 6 局 × 4000 tick）reports/lights-out-20261206-025132.simulate.md
 * 2026-12-06 报告：
 *   solver：1841 tick 全通（ticks_p50 = 1841，每局相同：12 关 × 150 tick 自动进入 + 54 步 × 4 tick）；levelsSolved 12、starsTotal 36、
 *           moves 10 = 第 12 关的解长度、undos 0、saveWrites 12、allClear_rate 1
 *   clicker：levelsSolved_mean 0.67（p50 1、max 1：3×3 第 1 关靠运气能撞出来，第 2 关起撞不到）、allClear_rate 0、undos 0
 *   fumbler：undos_mean 131.5（min 120）、resets 74（每 9 步一次，确定）、levelsLoaded 75 = 1 + 74 次 reset（从未离开第 1 关：reset 取消了自动进入下一关）、
 *            levelsSolved_mean 9.83（min 6 / max 15：reset 后第一下 1/9 概率直接命中解）、moves_max 1、allClear_rate 0
 *
 * 规则（CLAUDE.md 12）：AI 不得为了让 validate 通过而放宽区间 —— 调数值是平衡工作（改 yaml → 重跑 simulate），改区间是人的决策。
 * 注：solver / fumbler 的若干指标是确定性的（与 seed 无关），区间写成精确值；clicker 的乱点有随机性，区间按 6 局均值给宽一些。
 */
export const constraints = defineConstraints('lights-out', (c) => {
  // solver：懂规则的玩家 —— 每关步数 = 解长度 → 3 星，12 关全通，场景在预算 tick 内结束
  c('allClear_rate', { bot: 'solver', note: 'solver 12 关全通（报告 1.0）' }).above(0.9)
  c('levelsSolved_mean', { bot: 'solver', note: '每局正好解 12 关（报告 12）' }).between(12, 12)
  c('starsTotal_mean', { bot: 'solver', note: '每关步数 = 解长度 → 每关 3 星，共 36（报告 36）' }).between(36, 36)
  c('moves_mean', { bot: 'solver', note: '最后一关（第 12 关）的步数 = par 10（报告 10）' }).between(10, 10)
  c('undos_mean', { bot: 'solver', note: '按解法点不需要撤销（报告 0）' }).below(0.5)
  c('ticks_p50', { bot: 'solver', note: '全通需要 1841 tick：12 × 150 自动进入 + 54 × 4 点击节拍（报告 1841）；区间留出改 autoNextTicks 的余量' }).between(1500, 2500)
  c('ticks_stopped_rate', { bot: 'solver', note: '每一局都以 allClear 结束（报告 1.0）' }).above(0.9)
  c('saveWrites_mean', { bot: 'solver', note: '每过一关写一次存档（报告 12）' }).between(12, 12)
  // clicker：乱点 —— 3×3 的第 1 关靠运气能撞出来，但撞不出整局
  c('allClear_rate', { bot: 'clicker', note: '乱点 4000 tick 不可能全通（报告 0）' }).below(0.1)
  c('levelsSolved_mean', { bot: 'clicker', note: '乱点平均只过 0.67 关（p50 1、max 1）：3×3 第 1 关 512 个局面能撞到，第 2 关起撞不到；给到 3 关仍远高于报告' }).below(3)
  c('undos_mean', { bot: 'clicker', note: '只在网格里乱点，不碰 UI（报告 0）' }).below(0.5)
  c('litCount_p50', { bot: 'clicker', note: '乱点后棋盘上还有 5 盏亮着（报告 5）：远未全灭' }).above(2)
  // fumbler：边点边撤销 —— 撤销 / 重置在长跑里真的能用，但永远走不出第 1 关
  c('undos_mean', { bot: 'fumbler', note: '4000 tick 里撤销 131.5 次（min 120；每 3 步一次，过关动画期间的撤销被忽略）' }).above(100)
  c('resets_mean', { bot: 'fumbler', note: '每 9 步重置一次 = 74 次（报告 74，确定性）' }).between(70, 78)
  c('moves_max', { bot: 'fumbler', note: '两步一点、一步一撤、九步一重置 → 终态步数永远 ≤ 1（报告 1）' }).below(5)
  c('levelsLoaded_mean', { bot: 'fumbler', note: '1 + 74 次 reset = 75：reset 取消了自动进入下一关，从未离开第 1 关（报告 75）' }).between(70, 80)
  c('levelsSolved_mean', { bot: 'fumbler', note: '靠运气反复过第 1 关（reset 后第一下 1/9 命中）：平均 9.8 次（min 6 / max 15）' }).between(3, 20)
  c('allClear_rate', { bot: 'fumbler', note: '同样不可能全通（报告 0）' }).below(0.1)
})
