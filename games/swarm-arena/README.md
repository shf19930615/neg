# swarm-arena — Swarm Arena：竞技场射击

用 neg 做的游戏（`pnpm new` 脚手架）：俯视竞技场、实体密集、鼠标瞄准 + 自动射击、波次递增、连击计分、限时道具、死亡结算 + 原地重开。

## 怎么玩

- 浏览器：`corepack pnpm neg dev --games` → http://127.0.0.1:5174/swarm-arena/ （右侧「验收指南」：应看到 / 试一试 / 一键运行 probe）
- **WASD / 方向键** 移动（斜向不加速，场地边界钳位）；**鼠标位置**瞄准，飞船**自动射击**（每 8 tick 一发；没有鼠标 / 无头时自动瞄准最近的敌人并按其速度预判提前量）
- 敌人从**四条边缘外成簇涌来**，每 10 s 一波、每波 +6 只：粉色虫子（1 血）、橙色甲虫（3 血，第 3 波起）、紫色飞镖（快、按航向转向，第 2 波起）
- 碰到玩家：**HP −1**、敌人自毁、闪白 + 1 s 无敌闪烁 + 震屏；HP 归零 → **结算面板**（分数 / 波次 / 击杀 / 最大连击 / 存活时间 / 最佳）+ **RESTART** 按钮（或空格 / Enter）
- **连击**：2.5 s 内连杀不断 → 10 连 ×2、25 连 ×3、50 连 ×4（左上角连击条 = 剩余时间）
- **道具**（每 15 s 一个、随机位置、10 s 不吃消失）：绿十字回血 +1 / 黄三点三向散射 10 s / 青双箭头连发 10 s
- 音效 / BGM 全部走资产管线（`neg assets gen`）：射击、命中、爆炸、受伤、道具、死亡、循环 BGM

## 怎么测

```bash
corepack pnpm neg probe --game swarm-arena --pretty          # 10 个 probe（每个两次哈希一致）
corepack pnpm exec vitest run games/swarm-arena               # 同一份 probes + 约束在 2 局样本上也成立
corepack pnpm neg simulate --game swarm-arena                 # 4 bot × 12 局 × 18000 tick（≈ 12 s）→ reports/swarm-arena-*.simulate.{json,md}
corepack pnpm neg validate --game swarm-arena                 # 21 条设计约束（design/constraints.ts）
corepack pnpm neg assets gen --game swarm-arena --pretty      # data/forge.yaml + forge.ts → assets/（9 图 + 7 音频）
corepack pnpm neg assets check --game swarm-arena             # 文件 ↔ 清单 ↔ 生成器
corepack pnpm neg screenshot --games --demo swarm-arena       # 第 700 tick 确定性截图 + 健康检查
corepack pnpm neg visual-diff --games --demo swarm-arena      # 对基线 0 像素
corepack pnpm neg stress --games --demo swarm-arena           # T4：?stress=5 → 484 个可见实体
corepack pnpm exec tsc -p games/tsconfig.json --noEmit && corepack pnpm exec tsc -p games/tsconfig.web.json --noEmit && corepack pnpm exec tsc -p games/tsconfig.test.json --noEmit
corepack pnpm exec eslint games/swarm-arena
```

## 结构

| 文件 | 内容 |
|---|---|
| `demo.ts` | L0 场景：组件（Health / Foe / Pickup）、系统（ui → combat → reset ‖ move → player → waves → combo → fx → particles → audio ‖ stats）、`guide`、`simulate` / `screenshot` / `stress` 标准参数 |
| `bots.ts` | kiter（绕圈躲）/ dodge（远离最近敌人）/ camper（站桩）/ random（乱按，只用 ctx.rng） |
| `probes.ts` | 移动 · 瞄准与子弹 · 波次 · 击杀计分与连击 · 受伤死亡重开 · 道具 · 碰撞对分组 · 快照回放 · 资产预算 · 压力负载 |
| `content.ts` + `data/*.yaml` | zod schema；数值在 `tuning.yaml`，实体模板 / 层掩码在 `entities.yaml`，资产规格在 `forge.yaml` |
| `forge.ts` | 资产生成器：飞船（灰阶 + tint）、虫子、飞镖、子弹、道具、地板；shoot / hit / gameover 音效 |
| `view.ts` / `web/main.ts` | VisualRegistry（共享纹理 Sprite）；壳：上传 forge 纹理、按真实采样率加载 WAV、悬停鼠标走 L0 的 `InputState.mouse`、tween 震屏、assets/ 文件哈希核对 |
| `design/constraints.ts` | 21 条可证伪约束（区间来自 12 局报告；2 局闸门样本也核对过） |

碰撞全部走引擎层 / 掩码：玩家 1 · 子弹 2 · 敌人 4 · 道具 8（子弹×敌人、敌人×玩家、道具×玩家；敌人互不碰撞，"挤开"是走引擎 `SpatialHash` 的转向力）。

## 设计（可证伪）

站桩 < 乱按 < 会躲 < 绕圈：中位存活 44 s / 49 s / 66 s / 83 s；所有 bot 5 分钟内必然被淹没；站桩拿不到道具（0 个）而绕圈平均捡 1 个。

## 门禁结果（2026-12-06）

| 门禁 | 结果 |
|---|---|
| tsc ×3（logic / web / test） | ✓ 0 错误 |
| eslint | ✓ |
| vitest（games/swarm-arena） | ✓ 2/2 |
| neg probe | ✓ 10/10，全部两次哈希一致 |
| neg simulate + validate | ✓ 21/21，`unfalsifiable: []` |
| neg assets gen + check | ✓ 16/16 资产（9 图 + 7 音频），0 issues |
| neg screenshot（健康） | ✓ 1252 色 · 墨水 21.7% · 1 批次 · 41 可见 · 0 JS 错误 |
| neg visual-diff | ✓ 0 像素 |
| neg stress（×5，10 s + soak 30 s） | ✓ 每帧成本 p50 3.2 / p95 14.6 / p99 17.7 ms（机器被占用时 6.4 / 14.7 / 20.4；> 17 ms 的帧 6–11 个 / 10 s，是 GC 尾部）· 1 批次 · 391–484 可见 · soak 场景树 381 → 487 → 479（前半段填池、后半段趋平）、内存 −6%。帧节奏跟环境基线走（16.7 或 33 ms），不当作证据 |

压力负载（`demo.stress`，level 5）：每波敌人 ×5、波间隔 ÷5（120 tick）、在场敌人封顶 480（稳态：soak 才能查泄漏）、子弹三向；压力模式下玩家无敌，负载才能撑满整个测量窗口。软件光栅化下的每帧成本是真机上界；帧节奏不是 60 fps 证据。

## 适合度记录

FRICTION.md：造这个游戏时引擎哪里别扭 / 有 bug / 缺什么（含 2 个引擎 bug 与绕过方式）。
