---
name: playtest
description: 用 probe DSL 写无头场景脚本：脚本化输入、带数字的断言、碰撞对 / 事件计数、snapshot→restore→replay 哈希对账；跑 neg probe / vitest / 截图 / visual-diff。用于验证一个系统或机制"真的在跑"。
---

# playtest —— 弱断言放过了不可见的岛

每个系统合入前必须有 probe，且断言要带**具体数字**和**口径**（"visible + culled = total"、"sink 日志数 = 播放数"）。

## Probe 骨架

```ts
defineProbe({
  id: 'snake_case_id',
  ticks: 120,
  setup: (world) => ({ player: findTagged(world, 'player') }),   // createWorld 之后、第一步之前；可在这里 snapshot / 布置局面
  inputs: [{ f: 1, type: 'key', button: 'a', phase: 'down' }, { f: 30, type: 'pointer', id: 1, phase: 'down', x: 120, y: 60 }],
  expect: (s, t) => {
    t.noErrors()
    t.eq(t.world.blackboard.get('wave'), 2, '第 60 / 270 tick 各一波 → wave 2')
    t.gt(t.collisionPairCount('bullet', 'enemy'), 0, '子弹真的撞到敌人')
    t.eq(played + dropped, t.eventCount('sfx'), '播放 + 丢弃 = sfx 事件数')
  },
})
```

- `runProbeTwice` 自动跑两遍比对哈希：**deterministic: true** 是每个 probe 的免费断言。
- `t.eq` 是纯数据深度比较；`t.near` 用于浮点（Float32 存储的 0.8 是 0.8000000119 → 容差 1e-6）。
- 时间口径：`f = 1` 的输入在第一步前注入，系统在第一步看到 `tick 0`；状态切换当 tick 不推进，下一步才推进。
- 调试技巧：把局面直接布置在 `setup` 里（改 hp、在玩家头顶 spawn 一只敌人），比等随机事件可靠。

## 必含的三类断言（教训）

1. **对手是谁**：`collisionPairCount(tagA, tagB)` 或 `t.events.filter(e => e.type === 'Collision')` —— 能回答"是谁撞了谁"。
2. **事件对账**：`eventCount('sfx')`、`eventCount('wave')` 与计数键互证。
3. **回放**：`snapshot → step N → restore → 同输入 step N → 哈希相同`（`snapshot_restore_replay` 是范本）。过不了 = 有状态没进哈希或在私有键里消耗了 rng。
4. **绘制成本**：`t.visibleAtLeast(n)` / `t.visibleBelow(n)` / `t.frameStats()`（buildFrame 可见条目数，视口 = demo.viewSize）；Pixi 实测批次用 `demo.screenshot.budget{maxBatches}` 交给 `neg screenshot`。

## 命令

```bash
corepack pnpm neg probe --demo <id>              # JSON 报告：每个 probe 两次哈希 + 逐条断言
corepack pnpm vitest run demos/<id>/test        # 同一份 probes 的 vitest 包装（CI 用）
corepack pnpm neg screenshot --demo <id>         # Playwright 截图（?deterministic=1 → stepTo）
corepack pnpm neg visual-diff --demo <id> [--update]   # pixelmatch 对基线；第一次或改了表现用 --update
```

`neg screenshot` 现在自带健康检查：pageerror / console.error / HTTP ≥ 400、色数 ≥ 8 且墨水比 ≥ 0.5%、预算不超 → 不健康退出码 1（它抓到过 HUD 首帧崩溃与壳中途中断）。页面上「验收指南 → 运行 N 个 probe」= 在浏览器里跑同一份 probes（每个两次哈希一致），看页面的人不用开终端就能确认功能正常。截图后仍要**人眼看一次**：粒子混合模式写错（MULTIPLY 当 ADD）时健康检查也是绿的。
