# lights-out — Lights Out：翻灯解谜

用 neg 做的小游戏：N×N 网格，点一格翻转它和上下左右（十字）的灯，全部熄灭即过关。鼠标 / 触屏驱动。

- 浏览器：`corepack pnpm neg dev --games` → http://127.0.0.1:5174/lights-out/ （页面右侧有「验收指南」+ 一键跑 probe）
- 无头：`corepack pnpm neg probe --game lights-out` · `neg simulate --game lights-out` · `neg validate --game lights-out`
- 资产：`corepack pnpm neg assets gen --game lights-out --pretty` → `neg assets check --game lights-out`（`neg assets brief` 出交付合同）
- 门禁：`neg screenshot --games --demo lights-out` · `neg visual-diff --games --demo lights-out` · `neg stress --games --demo lights-out --seconds 5` · `neg ship --games`
- 适合度记录：FRICTION.md

## 怎么玩

| 操作 | 效果 |
|---|---|
| 点棋盘上一格 | 翻转它和上下左右五盏灯（角 3 / 边 4 / 中心 5），播放 flip 音效，格子弹一下 |
| 全部熄灭 | 过关：光波从中心扫过、`CLEAR!` 横幅与星星依次弹出（tween）、粒子、win 音效；步数 ≤ 目标 = 3 星，≤ 2× 目标 = 2 星 |
| 过关后 2.5 s | 自动进入下一关（最后一关停在过关画面） |
| Undo / Reset | 退回上一步（步数 −1）/ 回到本关初始局面 |
| 关卡按钮 1–12 | 随时切关：3×3（1–4）→ 4×4（5–8）→ 5×5（9–12），已过关的按钮是绿色，当前关蓝色 |
| Sound | 静音 / 恢复（音效 + BGM） |

进度（每关最佳步数与星数）存在 localStorage（键 `neg:lights-out:progress`），刷新仍在。

## 结构

```
demo.ts            L0 场景：Cell / Btn 组件，controls / board / advance / fx 系统，过关 tween 的重建寻址，存档，demo.stress / simulate / screenshot / guide
content.ts         zod schema：tuning / levels / forge；levels 的 superRefine 证明"按 solution 点完全灭、par = 解长度"
data/levels.yaml   12 关：start（初始局面）+ solution（解法）+ par；由"从全灭出发随机点若干格"生成，解经 GF(2) 消元验证为最短解
data/tuning.yaml   布局 / 星级 / 过关动画 / 存档前缀 / 音效 key / 压力倍率
data/entities.yaml 实体模板（cell / button / panel / star / label / banner / burst / deco）
data/forge.yaml    资产规格：bulb_on / bulb_off / star_on / star_off（forge.ts 像素画）+ flip / undo / win（synthMelody）+ theme（内置 bgm）
bots.ts            solver（按解法点，12 关全通）· clicker（网格里乱点）· fumbler（边点边撤销 / 重置）
probes.ts          10 条 probe：翻灯规则 / 过关判定 / 撤销重置 / 星级 / 按钮命中与阻挡 / 关卡选择 / 存档往返 / 快照回滚 / 资产预算 / 过关动画
design/constraints.ts  18 条约束，区间来自 neg simulate 报告
view.ts / web/main.ts  VisualRegistry / 浏览器壳（纹理上传、localStorage 存档、WebAudio、文件 ↔ 清单核对、热重载串台防护）
test/probes.test.ts    vitest：全部 probe 通过且两次哈希一致
```

规则层全是 L0：灯态在 `Cell` 组件，撤销栈 / 计数 / 进度在公开 blackboard 键（进哈希 / 快照）；画面里会进哈希的动画（光波、弹跳、按钮高亮）是 tick 的纯函数；tween 驱动的横幅 / 星星缩放按"重建 + 逐 tick 寻址"在 restore 后精确复现。

## 怎么测

```bash
corepack pnpm exec tsc -p games/tsconfig.json --noEmit && corepack pnpm exec tsc -p games/tsconfig.test.json --noEmit && corepack pnpm exec tsc -p games/tsconfig.web.json --noEmit
corepack pnpm exec eslint games/lights-out
corepack pnpm exec vitest run games/lights-out
corepack pnpm neg probe --game lights-out --pretty
corepack pnpm neg simulate --game lights-out && corepack pnpm neg validate --game lights-out --pretty
corepack pnpm neg assets gen --game lights-out --pretty && corepack pnpm neg assets check --game lights-out
corepack pnpm neg screenshot --games --demo lights-out --pretty && corepack pnpm neg visual-diff --games --demo lights-out
corepack pnpm neg stress --games --demo lights-out --seconds 5 --pretty
```

## 门禁结果（2026-12-06）

| 门禁 | 结果 |
|---|---|
| tsc ×3（games/tsconfig.json / test / web） | lights-out 0 错误 |
| eslint | 0 问题 |
| vitest `games/lights-out` | 1/1 通过（10 个 probe，每个两次哈希一致） |
| neg probe | 10/10 ✓（flip_rule · win_detection · undo_reset · star_rating · ui_button_hit_block · level_select · storage_roundtrip · snapshot_rollback · forge_budget · win_animation） |
| neg simulate → validate | 3 bot × 6 局 × 4000 tick；18/18 规则通过，unfalsifiable 空 |
| neg assets gen / check | 8 个资产全 ✓（alphaRatio 0.68–0.74、palette ≤ 8、sfx rmsDb −8.8 / −8.7 / −7.7、theme seam 0.0）；文件 ↔ 清单 ↔ 生成器 一致 |
| neg screenshot | 健康 ✓（色数 602、墨水比 49.3%、batches 1、visible 65、0 JS 错误）；人眼确认：3×3 棋盘 3 亮 6 灭、关卡按钮、Undo/Reset/Sound、星星、过关横幅、5×5 关卡 |
| neg visual-diff | 基线 `reports/baseline/lights-out-30-1.png`，复跑 0 像素 |
| neg stress（×8，5 s + soak 10 s，bot clicker） | ✓ 每帧成本 p50 0.8 / p95 1.3 ms（机器被占用时 1.4 / 2.3）· 1 批次 · 205 可见（65 + 140 颗压力装饰星）· soak 场景树 209 → 209 → 209（+0）、内存 +0.1%。帧节奏跟环境基线走（同一浏览器里空画布 16.7 或 33 ms），不当作证据 |
| neg ship | ✓（编排者 2026-12-07 复跑）生产构建成功 · 首屏 ~0.6 MB（Pixi 未压缩）· 构建产物冒烟 0 错误 |

平衡结论（design/constraints.ts 的依据）：solver 每关步数 = 解长度 → 36 星、1841 tick 全通；乱点的 clicker 平均只过 0.67 关（3×3 第 1 关靠运气）、永远全通不了；边点边撤销的 fumbler 撤销 131 次 / 重置 74 次，靠运气反复过第 1 关但从没走出第 1 关。
