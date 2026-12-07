---
name: ship
description: 收尾与提交：所有门禁、api.json 与基线更新、文档同步（ENGINE_API / ARCHITECTURE / CLAUDE 状态）、提交信息格式、哪些产物不进仓库。用于一个批次或功能收尾。
---

# ship —— 完成的定义

一个批次"完成"= 下面每一行都有输出证据，而不是"应该没问题"。

## 清单

1. `corepack pnpm check` exit 0（typecheck / lint / build / vitest / 分层反证）
2. `corepack pnpm neg probe --all` → 17 个 demo 全绿，每个 probe `deterministic: true`
2.5 每个 demo 页面右侧有「验收指南」（应看到 / 试一试，`demos/_shared/guide.test.ts` 门禁），点「运行 N 个 probe」全 ✓
3. `corepack pnpm neg coverage --write` → 21 模块 100% + 计划合同无缺项 + 有 bots 必有 constraints；`demos/*/api.json` 与 README 的 API 覆盖表已更新（coverage.test 会比对）
4. `corepack pnpm neg screenshot --all`（每个 demo 健康 ✓）+ 每个 demo `neg visual-diff --demo <id>` 0 像素；新 demo / 改了表现 → `--update` 基线并**人眼看图**
5. `corepack pnpm neg simulate --all` → `corepack pnpm neg validate --all --write-gate`（游戏：各加 `--games`）：每个有 bots 的 demo 全绿、`unfalsifiable: []`，并把通过的裁决写成 `design/validate.json` **一起提交**（闸门：`pnpm check` 断言它是 pass 且指纹 / 前 2 局哈希与现在一致 —— 改区间 / 改 yaml / 改逻辑之后忘了重跑，这里会红）
5.5 **T4 性能**：`corepack pnpm neg stress --all`（声明了 `demo.stress` 的 demo）/ `neg stress --games --demo <id> --soak 30` → **每帧成本** p50 ≤ 8 / p95 ≤ 17 ms、成本 > 40 ms 的帧数、soak（GC 后内存 / 场景树）全在预算内。帧节奏（rAF）只对照输出里的"环境基线"看：无头软件合成下空画布也只有 30 fps，节奏慢 ≠ 游戏慢，节奏快 ≠ 真机 60 fps（SwiftShader 软件光栅化的成本是真机上界）
5.6 **T5 发布**：`corepack pnpm neg ship --all` / `neg ship --games` → 生产构建成功、每个入口首屏字节 ≤ 预算、构建产物在 Chromium 里 0 错误；把输出的**真机清单**交给人在目标设备上确认（触屏 / 音频解锁 / 存档 / 横竖屏 / 帧率）
5.7 **串行**：别的会话在跑门禁时不要重建 dist（dist 写一半 → probe / 闸门瞬时报错），也不要并发跑 `neg stress` / `vitest`（帧成本与 RPC 都会被挤占）。测试里跑子进程一律异步 `execFile`（同步会卡住 vitest worker → "Timeout calling onTaskUpdate"）
5.8 **缺依赖不能"绿着不测"**：CLI / MCP / stress / ship 的测试在缺 Playwright / dist 时默认跳过；CI 与发布前的环境设 `NEG_STRICT_GATES=1`，缺依赖直接失败并说明缺什么
6. MCP 冒烟：`packages/tools/test/mcp.test.ts`（真实 stdio：list / run / probe / coverage / screenshot / stress / ship / session_*）
7. 文档：新 API 进 `docs/ENGINE_API.md` 对应章节；`docs/ARCHITECTURE.md` 路线图打勾 + 新教训进 §9 表；`CLAUDE.md` 当前状态更新
8. `git status`：`reports/baseline/` 之外的 reports 产物被忽略；没有临时脚本（`_fix.cjs`、`_dbg.*`）

## 提交信息

```
B<N>: <标题> —— <一句话>

- <模块 / demo 清单与要点>
- 测试 X/X、分层反证 45/45、coverage N 模块 100%、<k> 个 demo visual-diff 0 像素

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
```

## 不要提交

- `reports/shots/`、`reports/diff/`、`reports/*.simulate.*`（本地产物；`.gitignore` 已覆盖，但别手工 `git add -f`）
- 临时调试文件、`_dbg.test.ts`
- 带私钥 / token 的任何配置

## 提交后

更新 `CLAUDE.md` 当前状态的"下一步"；如果这一批关闭了 `coverage.ignore.json` 里的豁免，删掉条目（B8 后它必须是 `{}`）。
