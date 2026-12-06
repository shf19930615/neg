# climb-peak — Climb Peak：平台跳跃

用 neg 做的游戏（`pnpm new` 脚手架）：横向卷轴平台跳跃，用引擎的角色控制器（土狼时间 / 跳跃缓冲 / 可变跳高）爬上一座山。
地图是一张 120×12 的 ASCII 画布（`tools/gen-level.mjs` → Tiled JSON），资产全部由 `data/forge.yaml` 生成。

## 怎么玩

- 浏览器：`corepack pnpm neg dev --games` → http://127.0.0.1:5174/climb-peak/ （右侧「验收指南」：应看到 / 试一试 / 一键运行 probe）
- **→ / D** 往右走，**空格 / ↑** 跳（长按满跳约 3.5 格，轻点矮跳约 1 格）；**Esc / P** 或右上角 **RESTART** 重开
- 走出平台边缘后 0.1 s 内按跳仍能起跳（土狼时间）；落地前 0.12 s 按跳会在落地瞬间起跳（跳跃缓冲）
- **金币** +1（上下浮动、旋转）；**紫色甲虫**来回巡逻：碰到 **HP −1** + 击退 + 闪烁无敌 + 震屏，从上方踩它 → 甲虫扁掉、玩家弹起
- 掉进坑里或 HP 归零 → 一条命消失（红心变灰）、回起点重生；三条命用完 → **GAME OVER**
- 一路跳到山顶碰到**红旗** → **PEAK REACHED!** + 彩纸 + 号角音效

## 怎么测

```bash
corepack pnpm neg probe --game climb-peak --pretty          # 17 个 probe（每个两次哈希一致）
corepack pnpm exec vitest run games/climb-peak               # 同一份 probes + 约束在 2 局样本上也成立
corepack pnpm neg simulate --game climb-peak                 # 3 bot × 5 局 × 3600 tick（60 s）→ reports/climb-peak-*.simulate.{json,md}
corepack pnpm neg validate --game climb-peak                 # 16 条设计约束（design/constraints.ts）
corepack pnpm neg assets gen --game climb-peak --pretty      # data/forge.yaml + forge.ts → assets/（8 图 + 7 音频）
corepack pnpm neg assets check --game climb-peak             # 文件 ↔ 清单 ↔ 生成器
node games/climb-peak/tools/gen-level.mjs                    # 改关卡画布后重新生成 data/levels/peak01.json
corepack pnpm neg screenshot --games --demo climb-peak       # 第 520 tick 确定性截图 + 健康检查
corepack pnpm neg visual-diff --games --demo climb-peak      # 对基线 0 像素
corepack pnpm neg stress --games --demo climb-peak           # T4：?stress=2 + soak 10 s
corepack pnpm exec tsc -p games/tsconfig.json --noEmit && corepack pnpm exec tsc -p games/tsconfig.web.json --noEmit && corepack pnpm exec tsc -p games/tsconfig.test.json --noEmit
corepack pnpm exec eslint games/climb-peak
```

## 结构

| 文件 | 内容 |
|---|---|
| `demo.ts` | L0 场景：玩家 / 敌人 / 战斗（金币 · 旗帜 · 踩踏 · 受伤）/ 表现镜像 / 输入 / 相机 / UI / 指标系统；`guide`、`simulate` / `screenshot` / `stress` 标准参数 |
| `components.ts` | `Patrol`（巡逻方向 / 被踩扁）、`Camera`；状态镜像用引擎的 `CharacterState` |
| `bots.ts` | runner（会看路：探坑 / 对岸 / 墙 / 敌人再决定跳不跳）/ jumper（乱跳，只用 ctx.rng）/ idle（站桩） |
| `probes.ts` | 移动速度 · 跳跃高度与短按 · 土狼 / 缓冲 · 瓦片碰撞（不穿透 / 崖壁挡人）· 金币 · 受伤 / 无敌 / 重生 · 踩踏 · 掉坑 · 过关 · 相机钳位 · 快照回放（回滚后逐 tick 同哈希）· 资产预算 · 重开按钮 |
| `content.ts` + `data/*.yaml` | zod schema；数值在 `tuning.yaml`，实体模板 / 层掩码在 `entities.yaml`，帧动画在 `animations.yaml`，资产规格在 `forge.yaml` |
| `data/levels/peak01.json` | 关卡（Tiled 格式，由 `tools/gen-level.mjs` 从 ASCII 画布生成；ground / items / deco 三层） |
| `forge.ts` | 资产生成器：登山者 8 帧、甲虫、金币、旗帜、装饰 6 帧、远山、红心、地形瓦片 5 帧；stomp / die / win 音效与 BGM |
| `view.ts` / `web/main.ts` | VisualRegistry（forge 精灵表按帧切片）；壳：上传纹理、WAV 按真实采样率进 WebAudio、tween 震屏、重开请求、assets/ 文件哈希核对 |
| `design/constraints.ts` | 16 条可证伪约束（区间来自 3 bot × 5 局报告） |

碰撞层 / 掩码：地形 1 · 玩家 2 · 敌人 4 · 金币 8 · 旗帜 16。地形碰撞 = ground 层贪心合并的静态 AABB（`buildTileColliders`）；
地形画面 = 一个 `TileLayer` 实体：关卡 tileset 的 `image: terrain.png` 指向 forge 的地形精灵表，渲染器按帧切子纹理画贴图瓦片
（曾是"每个实心格一个精灵"的 ~670 个实体 —— 引擎补上瓦片贴图后换回，见 FRICTION.md #3 / #14）。

## 设计（可证伪）

会看路的 runner 5 局全部 12.6 s 通关（25 金币、踩 2 只、0 死）；乱跳的 jumper 没有一局通关、60 s 内 3/5 局掉光 3 条命（死因全是起点高原的两道坑）；站桩 60 s 不死。

## 门禁结果（2026-12-07，按当前引擎重跑：含贴图 TileLayer、`onFrame` 震屏）

| 门禁 | 结果 |
|---|---|
| neg probe | ✓ 17/17，全部两次哈希一致 |
| neg simulate + validate | ✓ 16/16，`unfalsifiable: []` |
| neg assets gen + check | ✓ 15 资产（8 图 + 7 音频），0 issues |
| neg screenshot（健康） | ✓ 567 色 · 墨水 25.3% · 1 批次 · 38 可见（地形是一个 TileLayer 实体）· 0 JS 错误 |
| neg visual-diff | ✓ 0 像素（基线在换成贴图 TileLayer 后重拍；与"每格一个精灵"的版本逐像素相同） |
| neg stress（×2，5 s + soak 10 s） | ✓ 每帧成本 p50 1.1 / p95 1.6 ms（机器被占用时约 1.3–3.4）· 1 批次 · 61 可见 · soak 场景树 208 → 211 → 213（瓦片精灵池随相机移动填满，后半段趋平）、内存 +5.6% |
| neg ship | ✓ 首屏 ~682 KB（Pixi 未压缩）· 构建产物冒烟 0 错误 |
| 直播页面真人键盘（脚本驱动） | ✓ → 前进、空格起跳、松开停下、Esc 重开 |

帧节奏（rAF 间隔）跟着环境基线走（同一台机器 16.7 或 33 ms，同一浏览器里的空画布一样），不是这个游戏的问题（FRICTION.md #5）；门禁看的是每帧成本。
**没有做的**：10 分钟真人试玩的手感评价（做这个游戏的会话在试玩前中断了）—— 平台手感目前只有探针证据。

## 适合度记录

FRICTION.md：造这个游戏时引擎哪里别扭 / 有 bug / 缺什么（14 条；文末的"收尾备注"逐条写了后来怎么样了 —— 12 条已修进引擎，画布内中文与流程各算一条说明）。
