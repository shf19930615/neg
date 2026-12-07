# WORKFLOW —— 从一句想法到可提交的批次

版本 1.0 · 本文是操作手册；设计原理见 `ARCHITECTURE.md`，API 见 `ENGINE_API.md`，硬规则见 `CLAUDE.md`。

## 一句话

**设计是数据，验收是 probe，平衡是报告，完成是门禁。** 六个技能（`.claude/skills/`）各管一段，每段的产物都能被工具读取：

```
/design ──▶ data/*.yaml + content.ts + entities + design/constraints.ts + bots
   │
   ▼
/build ───▶ demo.ts（L0 系统）→ view.ts → web/main.ts；每个系统先过 probe
   │
   ▼
/playtest ─▶ probes.ts（带数字的断言 + 回放）→ neg probe / vitest / screenshot / visual-diff
   │
   ▼
/balance ──▶ neg simulate（N 局 × bots）→ 只改 yaml → 真实区间写进 constraints → neg validate
   │
   ▼
/review ───▶ 14 条硬规则逐条给证据 + 全部门禁
   │
   ▼
/ship ─────▶ api.json / 基线 / 文档同步 → 提交
```

## 0 · 开工前

```bash
corepack pnpm install && corepack pnpm build      # tests / CLI / MCP 都依赖 dist
corepack pnpm neg list demos                       # 有哪些 demo
corepack pnpm neg dev --demo 99-showcase           # 浏览器里看一眼最终形态
```

读 `CLAUDE.md`（14 条硬规则）与 `docs/ARCHITECTURE.md §9`（记录在案的教训）。

## 1 · design：把"好玩"写成可证伪的句子

- 数值进 `data/tuning.yaml`，schema 进 `content.ts`，实体进 `data/entities.yaml`。
- 设计约束进 `design/constraints.ts`：每条 `c('metric', { bot, note })` 都是一句可证伪的话（"乱按的玩家中位存活 30 s–2 min"）。先放占位区间，**等 simulate 出数据再写真实区间**。
- bots 进 `bots.ts`：random（基线）/ 有技能的 / 站桩 —— 三种玩家。
- 新模块？`packages/engine/src/<m>/` → 在 `docs/api.plan.json` 登记它的导出 → `node tools/gen-demo.mjs NN-name "标题" <m>`（脚手架自带 constraints 占位 / demo.simulate / README 标记，开箱即过门禁的形状）。

## 2 · build：先无头，再表现

1. `defineScene` 里的系统只碰 L0。伤害 / 击杀这类"碰撞之后"的逻辑放下一 tick 的 `pre` 系统，队列用公开键。
2. `neg probe --demo <id>` 看到带数字的绿。
3. 再写 `view.ts` / `web/main.ts`；首帧后才上传的纹理要 `renderer.refresh()`；浏览器包不能含 core-api。
4. `neg screenshot` + **人眼看图**。

## 2.5 · asset：探针先行，目检在后

像素图 / 精灵表 / 瓦片集 / 音效 / BGM 都走锻造（`/asset` 技能）：`data/forge.yaml` 写规格（生成器 + 参数 + seed + 预算）→ `neg assets gen --demo <id>` → `issues` 全 ✓ 才 Read `reports/assets/<id>/` 里的联系表 / 波形图（形态 / 帧序 / 脏边 / 爆音）→ ≤3 轮 → 浏览器 fetch 文件 `decodePng / decodeWav` 接入 → `assets/` 与规格一起提交。预算不过一个文件都不写；给旧角色追加帧由 `keepFrames` 门禁保证旧帧不变（`--force` 是人的决策）；合入前 `neg assets check` 绿。

**后期换人做资源**：游戏代码只认 key。`neg assets brief --demo <id>` 给美术 / 音效师出交付合同（尺寸 / 帧序 / 预算 / 参考图）；交付物 `neg assets import raw/hero.png --as hero --license <许可>` 登记成 `generator: file`（抠底 / 裁 / 缩放 / 减色自动做）→ `neg assets gen`（过同一道探针 / 预算）→ `neg assets check` 绿；`neg visual-diff` 飘红的基线逐个更新（人的决策）。

## 3 · playtest：弱断言放过了不可见的岛

每个 probe 必含三类断言：对手是谁（`collisionPairCount`）、事件对账（`eventCount` vs 计数键）、回放（`snapshot → N → restore → N → 同哈希`）。`runProbeTwice` 的 `deterministic: true` 是免费的。

## 4 · balance：指标绿在有 bug 的游戏上也全绿

```bash
corepack pnpm neg simulate --demo <id> --bots random,dodge,camper --runs 20 --ticks 18000
corepack pnpm neg validate --demo <id> --write-gate     # 通过的裁决 → design/validate.json，和 constraints.ts 一起提交（闸门）
```

改区间 / 改 note / 改 yaml / 改逻辑之后必须重跑这两条：`pnpm check` 对着提交的裁决断言 pass + 约束指纹 + 数值指纹 + 每个 bot 前 2 局的终局哈希，任何一处不一致都会红（区间的改动连同当时的实际值一起进 git 历史，可审计）。

读 `ticks_p50`（存活）、`score_mean`（正反馈）、`*_rate`（是否真的结束）。只改 yaml；区间最后写一次；`unfalsifiable` 必须为空。范本：`demos/99-showcase/design/constraints.ts` 与 `/balance` 技能里的两次迭代表。

## 4.5 · 计划书是合同

`docs/api.plan.json` 逐模块列出计划承诺的导出；`neg coverage` 对缺项直接红，刻意改名写 `renamed`、取舍写 `notes`。与计划的全部偏差表在 `docs/ARCHITECTURE.md §10`。

## 5 · review：证据，不是印象

`/review` 清单：全部门禁 + 14 条规则逐条证据 + 教训表自问"这次会不会重踩"。

## 6 · ship：完成的定义

`/ship` 清单：check / probe / coverage / visual-diff / validate / **stress** / **ship** / MCP 冒烟 / 文档同步 / 提交信息格式 / 不提交的产物。

**T4 性能**：`neg stress --all`（demos 声明了 `stress` 标准参数的）/ `neg stress --games --demo <id>`：**每帧成本**（固定步进 + 同步 + 软件光栅化）p50 ≤ 8 / p95 ≤ 17 ms、成本 > 40 ms 的帧数、soak（GC 后堆 + 场景树）必须在预算内。输出的**帧节奏**（rAF 间隔）先对照同一行里的"环境基线"：无头软件合成下空画布也只有 30 fps，节奏不是游戏的问题，也不是 60 fps 的证据（真机帧率看 T5 的真机清单）。新游戏在 `demo.stress` 写负载倍率（预算通常用引擎默认，只在池化的场景树增长上放宽 `maxNodeGrowth`）。

**T5 发布**：`neg ship --all` / `neg ship --games`：生产构建、每个入口首屏字节 ≤ 预算、构建产物在 Chromium 里 0 错误、与无头哈希对照；输出的**真机清单**（触屏 / 音频解锁 / 存档 / 横竖屏 / 真机帧率 / 弱网）只能由人在目标设备上确认 —— 这是"适合做游戏"的最后一关。

**做游戏**：`pnpm new <name> "<title>"` → games/<name>（脚手架自带指南 / probes / constraints / forge / FRICTION.md）→ 按 design → build → playtest → balance → review → ship 走，**不改引擎源码**；

**在仓库外做游戏**：`corepack pnpm neg init ../my-game "<title>"`（在引擎仓库里执行）→ 到 `../my-game` 里 `pnpm install`（引擎包用 `link:` 指回仓库，其余依赖钉成引擎正在用的版本）→ `pnpm validate`（simulate + 写裁决）→ `pnpm dev`（http://127.0.0.1:5173/）。同一套模板、同一套门禁：`pnpm probe / simulate / validate / screenshot / stress / ship`（都是 `neg --project . …`）、`pnpm typecheck / lint / test`（tsconfig 无 DOM、eslint 规则来自 `@neg/tools/lint`：分层纪律随脚手架带出去）、`pnpm check` 一条龙；报告与截图落在项目自己的 `reports/`。改了引擎 → 仓库里 `pnpm build` → 外部项目立即生效（链接的是 dist，不用重新 install）。每次不得不改 / 别扭**当场**记进 FRICTION.md（不要留到最后写：climb-peak 的会话中断，记录全丢），README 在第一次可玩时就写 —— 那是引擎适合度的真实分数（`docs/FITNESS.md`）。

## 附：命令速查

| 目的 | 命令 |
|---|---|
| 全部门禁 | `corepack pnpm check` |
| 反证分层 | `corepack pnpm verify:layering` |
| 变异测试（测试会红吗） | `corepack pnpm verify:mutation`（默认增量：源码 / 测试没变秒级沿用缓存，补了测试只对新文件重跑幸存者，改了目标源码才完整跑 0.5–1.5 小时；`--file physics` 单跑一处，`--full` 忽略缓存）；幸存者登记 `docs/mutation-baseline.json`（id = 行:列:原文→变异），新幸存者 = 红，基线里被抓住的 = 提示删 |
| CI | `.github/workflows/ci.yml`：push / PR 跑 pnpm check + CLI 闸门（visual-diff 用 Linux 自己的基线，经 actions/cache 保存；画面刻意改了用 workflow_dispatch 的 refresh_visual 重新生成）；每晚跑变异测试（每个目标一个 job，完整跑） |
| 跑一个 bot | `corepack pnpm neg run --demo 99-showcase --bot dodge --ticks 600 --seed 1` |
| 看 inspect | `corepack pnpm neg inspect --demo 99-showcase --tick 120 --query "Position & Tag"` |
| probes | `corepack pnpm neg probe --demo <id> [--all]` |
| 覆盖率 + 计划合同 + constraints 规则 | `corepack pnpm neg coverage [--write]`（红 = 未达 100% / `docs/api.plan.json` 缺项 / 有 bots 无 constraints） |
| 平衡（默认 demo.simulate 参数） | `corepack pnpm neg simulate --demo <id>` → `corepack pnpm neg validate --demo <id> --write-gate`；全部 demo：`neg simulate --all` → `neg validate --all --write-gate`（游戏各加 `--games`） |
| 截图（含健康检查：JS 错误 / 空白 / 绘制预算） | `corepack pnpm neg screenshot --demo <id>` → `corepack pnpm neg visual-diff --demo <id> [--update]` |
| 资产锻造 | `corepack pnpm neg assets gen --demo <id> --pretty`（探针 / 预算先于目检；目检图在 reports/assets/<id>/）→ `neg assets check --demo <id>` |
| 换人做资源 | `corepack pnpm neg assets brief --demo <id>`（交付合同）→ `neg assets import raw/<key>.png --as <key> --license <许可>` → `neg assets gen` → `neg assets check` |
| 性能门禁（T4） | `corepack pnpm neg stress --all` / `neg stress --games --demo <id> --soak 30`：每帧成本 p50 / p95 / p99、超预算帧、帧节奏（对照环境基线）、soak 内存与场景树 |
| 发布门禁（T5） | `corepack pnpm neg ship --all` / `neg ship --games`：生产构建 + 首屏字节 + 构建产物冒烟 + 真机清单 |
| 新建游戏（仓库内） | `corepack pnpm new <name> "<标题>"` → `neg dev --games`（5174） |
| 新建游戏（仓库外） | `corepack pnpm neg init <dir> "<标题>"` → 在 <dir> 里 `pnpm install && pnpm validate && pnpm dev`；任何 neg 命令 `pnpm neg <command>`（= `neg --project . <command>`） |
| 文本化调试器 | MCP：`neg_session_open → input → step → snapshot → step → restore → inspect` |
| API 文档 | MCP `neg_docs({ topic })` / `docs/ENGINE_API.md` |
