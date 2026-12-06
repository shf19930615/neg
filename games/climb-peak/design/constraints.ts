import { defineConstraints } from '@neg/core-api'

/**
 * 设计约束（数值意义上的"好玩"）—— 区间来自真实报告：
 *   `neg simulate --game climb-peak`（demo.simulate：3 bot × 5 局 × 3600 tick，seed 1–5）
 *   reports/climb-peak-20261206-031114.simulate.{json,md}
 *
 * 为什么是 3600 tick 而不是脚手架的 600：会看路的 runner 从起点到山顶要 755 tick（12.6 s），600 tick 连一次通关都观测不到；
 * 3600 tick（60 s）= "一局最多给玩家一分钟"—— runner 在 755 tick 结束（isOver），jumper 在 1497–3600 tick 之间结束或耗尽，idle 跑满。
 *
 * 2026-12-06 报告（runner / jumper / idle；收尾时按当前引擎重跑，reports/climb-peak-20261206-204706）：
 *   ticks_p50 755 / 2415 / 3600 · won_rate 1 / 0 / 0 · gameOver_rate 0 / 0.6 / 0 · lives_mean 3 / 0.4 / 3
 *   coins_mean 25 / 4.4 / 0 · stomps_mean 2 / 1 / 0 · deaths_mean 0 / 2.6 / 0 · jumps_mean 18 / 40.4 / 0
 *   px_mean 1818.49 / 255.81 / 40 · entityCount_max 710 / 733 / 737 · particleCount_max 60 / 27 / 0
 *   （entityCount 从 109–136 变成 710–737 不是平衡变化：地形改成"每个实心格一个精灵"后多了 ≈670 个静态实体，见 FRICTION.md #3；
 *    玩法相关的实体仍然只减不增 / 到期移除 —— runner 吃掉 25 金币 + 踩 2 只 → 710，站桩的 idle 737）
 *   runner 每局完全相同（脚本不看 rng：755 tick 通关、25 金币、踩 2 只、0 死）；jumper 的随机性来自 ctx.rng（seed 1–5：
 *   3 局掉光 3 条命 game over，2 局剩 1 条命耗满 60 s；死因全是起点高原的两道坑）。
 *
 * 规则（CLAUDE.md 12）：AI 不得为了让 validate 通过而放宽区间 —— 调数值是平衡工作（改 yaml → 重跑 simulate），改区间是人的决策。
 */
export const constraints = defineConstraints('climb-peak', (c) => {
  // runner：会看路的玩家 —— 跳坑 / 上台阶 / 踩敌人，一路到旗
  c('won_rate', { bot: 'runner', note: '5 局全部碰到旗帜通关（报告 1.0）' }).above(0.9)
  c('ticks_p50', { bot: 'runner', note: '熟练通关 10–20 s：起点到山顶 1800 px、18 次跳跃（报告 755 tick = 12.6 s）' }).between(600, 1200)
  c('deaths_mean', { bot: 'runner', note: '看路就不会掉命（报告 0）' }).below(0.5)
  c('coins_mean', { bot: 'runner', note: '金币铺在主路径上：直跑收 25 / 32（报告 25）' }).between(20, 30)
  c('stomps_mean', { bot: 'runner', note: '中段高原两只巡逻甲虫正好在落点上：踩 2 只、不受伤（报告 2）' }).between(1, 3)

  // jumper：乱跳的玩家 —— 起点高原都出不去
  c('won_rate', { bot: 'jumper', note: '5 局没有一局通关（报告 0）' }).below(0.2)
  c('gameOver_rate', { bot: 'jumper', note: '60 s 内多数局把 3 条命掉光 —— 全掉进起点前两道坑（报告 0.6）' }).above(0.4)
  c('deaths_mean', { bot: 'jumper', note: '平均掉 2.6 条命（min 2 / max 3；报告 2.6）' }).between(2, 3)
  c('coins_mean', { bot: 'jumper', note: '只在起点高原捡到 3–6 枚（报告 4.4）' }).between(2, 8)
  c('jumps_mean', { bot: 'jumper', note: '确实在乱跳：每局 22–57 次（报告 40.4）' }).above(15)

  // idle：站桩 —— 起点是安全区
  c('ticks_p50', { bot: 'idle', note: '不按键 60 s 不会结束：台阶挡住第一只甲虫（报告 3600 = 跑满）' }).above(3000)
  c('deaths_mean', { bot: 'idle', note: '站桩不掉命（报告 0）' }).below(0.5)
  c('px_mean', { bot: 'idle', note: '停在出生点（报告 40）' }).between(39, 41)
  c('coins_mean', { bot: 'idle', note: '不吃金币（报告 0）' }).below(1)

  // 场景级（对所有 bot 序列成立）：实体 / 粒子有界
  c('entityCount_max', { note: '任何玩法下实体数有界：≈670 个静态地形精灵 + 装饰，玩法实体只减不增（金币）/ 到期移除（敌人尸体）（报告 runner 710 / jumper 733 / idle 737）' }).below(800)
  c('particleCount_max', { note: '粒子在池上限内：dust 64 / spark 64 / confetti 128（报告最大 60）' }).below(128)
})
