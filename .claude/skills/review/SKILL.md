---
name: review
description: 本地评审清单（不是 PR 模板）：对照 CLAUDE.md 14 条硬规则与记录在案的教训逐项检查改动，跑全部门禁，列出证据。用于提交前自审或审别人的改动。
---

# review —— 本地清单，不是 PR

评审的输出是"每条规则的证据"，不是"看起来没问题"。

## 门禁（全部必须绿，贴输出）

```bash
corepack pnpm check              # typecheck + lint + build + 全部测试 + 分层反证
corepack pnpm neg probe --all    # 每个 demo 两次哈希一致
corepack pnpm neg coverage       # 21 个模块 100% + 计划合同（docs/api.plan.json）无缺项 + 有 bots 的 demo 都有 constraints；api.json / README 表与之一致
corepack pnpm neg screenshot --all  # 健康：0 JS 错误、非空白、预算不超
corepack pnpm neg validate --all               # 每个有 bots 的 demo：pass 且 unfalsifiable 为空（先 neg simulate --all）
corepack pnpm neg visual-diff --demo <id>     # 每个 demo 0 像素
```

## 逐条对照（CLAUDE.md 硬规则）

| # | 检查什么 | 证据形式 |
|---|---|---|
| 1 Headless first | 新功能在 Node 可跑 | `neg probe` 输出 |
| 2 L0 纯净 | engine 无 DOM / Node / Math.random / Date.now | `verify:layering` 45/45 |
| 3 demo 逻辑层 L0 | 只有 `web/*.ts` 碰 DOM；`import type` 表现层 | `demos/tsconfig.json` 通过 |
| 4 单一时钟 | 逻辑只用 `world.tick` | grep `performance` / `setTimeout` 为空 |
| 5 种子随机 | `world.rng.stream`；表现层随机有 eslint-disable + 理由 | grep `Math.random` |
| 6 逻辑状态进哈希 | 可回放状态在组件 / 公开键；`_` 前缀只放表现态与对象 | `snapshot_restore_replay` 类 probe |
| 7 组件名字唯一 | `defineComponent` 名不撞内置 | 测试 |
| 8 query 回调不增删 | spawn / despawn 在循环外 | 代码 |
| 9 数据驱动 | 魔法数字在 yaml；schema 在 content.ts | grep 数字字面量 |
| 10 模块有 demo、覆盖 100%、履行计划合同 | `neg coverage`（含计划缺项） | 输出 |
| 11 闭环可验证 | 单测 / probe / 截图基线 | 三者都有 |
| 12 约束不可证伪 | 每个 bot demo 都有 constraints；区间来自 demo.simulate 标准参数的报告；无 ≥ maxTicks 阈值 | `neg validate --demo <id>` unfalsifiable 为空；`demos/_shared/constraints.test.ts` |
| 13 bot 确定 | 随机只用 `ctx.rng`；有记忆实现 reset | 代码 |
| 14 报告不污染 | 测试写临时目录 | `git status` 无 reports/*.simulate |

## 记录在案的教训（ARCHITECTURE §9）

每条教训都是一次真实事故：弱断言放过不可见的岛、蹭墙扣血指标全绿、Critic 死代码、@types/node 泄漏、tsx 双引擎实例、反射符号、控制器扫掠、左上角 vs 中心、Map 丢动画、sequence 同 tick 接续、UI 事件被消费、浮点帧边界、configOf 重建 sim、BLEND_MODES 魔法数、统计口径、yaml 只在浏览器校验、首帧纹理缓存、Float32 容差、私有键消耗 rng……评审时问：**这次改动会不会重新踩其中一条？**

## 红旗

- 测试里出现 `toBe(true)` 却没有数字 / 口径。
- 新导出没有 demo 认领（coverage 会拦，但别靠拦）。
- 改了 constraints 的区间而不是 yaml。
- 截图没看就说"表现正常"。
- 为了让某个门禁过而加 `coverage.ignore.json` 条目却没有 `until`。
