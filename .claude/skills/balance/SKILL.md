---
name: balance
description: 平衡闭环：确定性 bot → neg simulate（N 局 / bot）→ 读报告 → 只改 data/*.yaml → 重跑 → neg validate 对照 design/constraints.ts；不可证伪检查；区间是人的决策。用于调难度与经济。
---

# balance —— 指标绿在有 bug 的游戏上也全绿

ge 的教训：平衡闭环跑在"蹭墙扣血"的 bug 上，指标全绿。所以闭环的第一步永远是**先有能抓 bug 的 probe**（见 `/playtest`），再谈数值。

## 闭环

```bash
# 1. 三个 bot 代表三种玩家：random（乱按）/ 有技能的（dodge）/ 站桩（camper）；默认参数来自 demo.simulate
corepack pnpm neg simulate --demo 99-showcase            # = --bots random,dodge,camper --runs 20 --ticks 18000（游戏：--game <id>；全部游戏：simulate --all --games → validate --all --games）
#    → reports/<demo>-<stamp>.simulate.{json,md}：每个 blackboard 指标的 mean/min/p10/p50/p90/max、ticks_*、*_rate
#    公开键很多时（计时簿记 xxxUntil / fireTimer…）在 demo.simulate.metrics 写白名单：报告只聚合这些列（swarm-arena 180+ 列 → 56 列）；
#    约束用到的指标必须在白名单里 —— 不在 → 报告里没有 → validate 报 actual null
# 2. 读报告：ticks_p50 是存活时长；score_mean / kills_mean 是正反馈；*_rate 是"有多少局真的结束"
# 3. 只改 data/tuning.yaml（敌人速度 / 波次 / 道具位置……），不改 constraints
# 4. 重跑 simulate，直到数值满足设计表述
# 5. 把真实区间写进 design/constraints.ts（note 写报告日期与数值）
corepack pnpm neg validate --demo 99-showcase          # exit 1 = 某条不满足或有不可证伪阈值
# 6. 把通过的裁决写成要提交的文件（闸门）：每条规则当时的实际值 + 约束指纹 + 数值指纹 + 每个 bot 前 2 局的终局哈希
corepack pnpm neg validate --demo 99-showcase --write-gate   # → design/validate.json，和 constraints.ts 一起提交
```

## 裁决是闸门，不是 reports/ 里的一个本地文件

以前通过 / 失败只写进被 gitignore 的 `reports/*.validate.md`，测试只断言"指标存在" —— 改区间与"放宽到通过"在机制上无法区分。
现在 `demos/_shared/constraints.test.ts` 与 `games/_shared/games.test.ts` 对着提交的 `design/validate.json` 断言：

1. 裁决是 **pass**（每条规则当时的实际值都在文件里，git diff 可见区间改动前后的数值）；
2. 裁决之后**约束文件**（区间 / note）没被改过；
3. 裁决之后**数值**（`data/`）没被改过；
4. 每个 bot 前 2 局（seed 1、2）的终局哈希与现在一致 —— 逻辑 / bot 的行为没变。

任何一处变了，`pnpm check` 就红：先 `neg simulate`（标准参数）→ `neg validate --write-gate` → 把 `design/validate.json` 与改动一起提交，并在提交说明里写为什么要改区间。只改 note 也会红（它属于约束指纹）—— 这是有意的：动过约束文件就要重新看一眼实际值。

## 每个 demo 都有约束（不只是游戏）

模块 demo 的约束是"行为不变量"：脉冲 10 次 / 连跳 600 tick 后 x ≈ 370 / 火焰稳态 ≈ 65 粒 / 未解锁 0 次播放……写进 `design/constraints.ts`，note 写报告数字，`demo.simulate` 固定 ticks / runs（区间只在那个 ticks 下成立）。不带 bot 的规则 = 对所有 bot 序列都必须成立。

## 读约束的方式

- `c('ticks_p50', { bot: 'random' }).between(1800, 7200)`：乱按的玩家 30 s–2 min 内死掉。
- `ticks_*` 的阈值 ≥ `maxTicks` → **不可证伪**（等于没写）；`validate` 会列出。
- 所有 bot 都 N 命即死时，`hits_mean` 分不出技能 —— 用 `ticks_p50` / `score_mean` 当技能信号。
- `*_rate` 指标（布尔键）：`gameOver_rate > 0.9` = 游戏一定会结束。

## 实例（99-showcase 的两次迭代）

| 迭代 | 改动 | random p50 | dodge p50 | 结论 |
|---|---|---|---|---|
| 0 | 道具落在玩家头上、无追踪 | 8558 | 18000（75% 活满） | 站桩能白拿回血 → 太容易 |
| 1 | dart 横向追踪 1.4/s、波次 ×2 | 1247 | 1489 | 所有人 20 s 内死 → 太难 |
| 2 | 追踪 0.25/s、dart 权重 0.4、道具随机位置 | 3547 | 9266 | 乱按 59 s、会躲 154 s、最终都被淹没 ✓ |

调的是 yaml；区间只在最后写一次，然后**不再动**（CLAUDE.md 规则 12：AI 不得为了 validate 通过而放宽约束）。
