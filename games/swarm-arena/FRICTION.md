# swarm-arena — 引擎适合度记录

规则：做游戏**不改引擎源码**（packages/、demos/）。每次"不得不改"或"别扭"记一行；这就是引擎的真实分数。
本次：引擎源码改动 **0** 次；下面每条都写了绕过方式。

| # | 阶段 | 类型（bug / 别扭 / 缺能力 / 文档） | 发生了什么 | 绕过方式 | 建议 |
|---|---|---|---|---|---|
| 1 | build / playtest | **bug** | `World.restore(snapshot)` 不克隆快照里的组件数据（`new Map(entries)` 直接别名快照对象）：第一次 restore 之后，活着的组件对象**就是快照的对象**，再走几 tick 快照就被改掉；第二次 `restore(同一快照)` 恢复的是被改过的状态（脚本复现：x 0 → 100 → restore#1 0 → 100 → restore#2 **100**；`load(save())` 正常） | probes 里用 `world.save()` / `world.load(json)`（字符串不可变）代替 snapshot / restore | `restore` 里 `entries.map(([id, d]) => [id, clonePlain(d)])`；加一条"同一快照 restore 两次"的单测（现有 snapshot_restore_replay 只 restore 一次，抓不到） |
| 2 | playtest（直播页面） | **bug** | 一帧之内的点击（Playwright `mouse.click` ≈ 0 ms）丢失：`InputManager.beginTick` 把它标成 quickTap（同一 tick pressed + released），但 `dispatchUi` 只处理 `pressed` → 捕获指针后，下一 tick 发现指针不在了就**静默删掉捕获**，永远不发 up / tap → RESTART 没反应。真人点击 80–150 ms 不会触发，但自动化 / 极快点击会 | 直播测试用 120 ms 的按下；probe 用两 tick（down 一 tick、up 一 tick） | `dispatchUi` 对 `ptr.pressed && ptr.released` 的指针立刻发 down + up + tap（命中则 tap，否则 cancel） |
| 3 | design / build | **缺能力** | 鼠标**悬停位置**拿不到：`WebInput.pointerMove` 只更新"已按下"的指针，`InputState.pointers` 里没有悬停的鼠标 → 俯视射击的"鼠标位置瞄准"没有 L0 输入源 | 壳监听 canvas `pointermove`，把设计坐标写进私有键 `_mouse`；逻辑优先级：按下指针 → `_mouse` → 自动瞄准最近敌人（无头 / bot）→ 默认方向。无头与页面同一套逻辑，只是输入源不同 | `InputState` 加 `mouse: { x, y } \| null`（WebInput 每帧采样 pointermove，无 DOM 的平台为 null），进 InputSnapshot 以便回放 |
| 4 | build | 别扭 | 想用 `setInput({ pointers: [{ down: false }] })` 喂悬停位置也不行：非按下且之前没按下的指针会被 `beginTick` 当成 quickTap → 每 tick 一次 `pressed` → UI 每 tick 做命中测试（悬停在按钮上会被捕获） | 同 #3，走 `_mouse` | 同 #3；或者给 InputManager 一个"悬停指针"语义（`down:false` 且非 released 不产生边沿） |
| 5 | build | 别扭 | `PixiRenderer.sync` 只要 `Visual.key` / 尺寸（`sizeKey`）/ 文本变了就**销毁并重建视图**（Sprite / Text / Graphics）：帧动画（切 key）、动态宽度的条（改 `UiRect.w`）、每 tick 变化的 HUD 文字都在制造 / 销毁 Pixi 对象。几百个实体的游戏里这是主要的 GC 来源 | 敌人"呼吸 / 受击"用 `Visual.scale`，飞镖用 `rotation`；连击条固定宽度 + `scale` 表示剩余时间；HUD 文本只在变化时写；飞船闪白才切 key（低频） | 同类型 sprite 换 key 时原地 `sprite.texture = …` / 改 tint；Text 视图只改 `.text`（不重建）；Graphics 尺寸变化时 `clear()+redraw()` 而不是 new |
| 6 | build | 缺能力 | `Emitter` 只有 3 个写死的预设（fire / fountain / burst）+ rate 覆盖，`configOf` 不读 data：没法做"绿色爆炸 / 向下火花"，`particlesOf` 读的是私有键 `_particles`，自己塞 ParticleSim 进去等于依赖内部实现 | 击杀用 burst（粉紫加色）、受伤用 fire（橙） | 允许 `Emitter.config`（Partial\<ParticleConfig\>）或 `data/particles.yaml` 注册预设到 `world.data.get('particles')` |
| 7 | balance | 别扭 | `neg simulate` 把**每一个公开数值键**都聚合成 6 列（含 `fireTimer` / `nextWaveTick` / `invulnUntil` / `spreadUntil` / `sfxExplodeAt` / `aimAngle` 这类计时簿记），.md 表 180+ 列不可读；而逻辑状态又必须公开（进哈希），不能靠 `_` 藏 | 读 .json 自己挑指标 | DemoDef 加 `simulate.metrics: string[]`（白名单）或约定后缀（`*Until` / `*Tick` / `*Timer` 不聚合） |
| 8 | balance | 别扭 | `games/_shared/games.test.ts` 用 **2 局**（seed 1、2）现场 simulate 来验证 constraints，而不是读最新报告：bot 局间方差很大（kiter 3860–6766 tick），"kiter > dodge" 这类 p50 排序约束在 12 局报告上成立、在 2 局样本上可能翻车 | 每条阈值同时核对 2 局样本并写进 note（kiter 4112 / dodge 3697 / random 2609 / camper 2676）；自己的 test 里加一条 2 局验证钉住它 | 闸门改成像 `neg validate` 一样读最新报告（缺报告才跑 `demo.simulate.runs` 局），或者至少用 `runs: demo.simulate.runs` |
| 9 | ship | **bug / 文档** | CLAUDE.md 说 `--game <id>` 对 probe / simulate / validate / **screenshot / visual-diff / stress** / ship / assets 都认；实际 screenshot / visual-diff / stress 三个命令只读 `o.demo`，`--game swarm-arena` 直接报 `--demo <id> or --all` | `--games --demo swarm-arena` | 三个命令用 `o.demo ?? o.game`（probe / simulate / validate / assets 已经这样做了） |
| 10 | ship（stress） | 别扭 | soak 检查假设**静态负载**（场景树增长 = 泄漏）：波次游戏在 soak 期间敌人本来就在累积（×5 时生成 64/s > 击杀 43/s）→ 被标成"持续增长 +907 视图泄漏？"。这是负载在涨，不是泄漏 | 压力设计改成**稳态**：`stress.maxAlive: 480` 显式封顶，约 10 s 到达稳态；soak 时场景树 475 → 493 → 477（+2）。probe 断言稳态区间 | `demo.stress` 加 `settleSeconds`（前 N 秒不计增长），或者直接用已有的 firstHalf / secondHalf 判定（后半段趋平即不算泄漏） |
| 11 | ship（stress） | 文档 / 环境 | 同一机器上 `neg stress` 两次完全相同的运行：57 fps / 45 fps（p99 33 → 50.1）。原因是另外两个会话在同时 build / 跑测试；p95 33.4 贴着 34 ms 预算时会飘。不是引擎问题，记给编排者：**性能门禁要串行跑** | 跑 4 次取稳定值；先降逻辑成本（见 #15）让余量变大 | stress 输出里带 CPU 争用提示（p50 ≈ 16.7 但 mean 高 → 怀疑外部争用）；门禁编排串行化 |
| 12 | asset | 别扭 | forge 的 key 正则 `^[a-z0-9][a-z0-9_-]*$` 拒绝 `pickupHeal`（报 "Invalid"，不显示正则） | 改成 kebab-case `pickup-heal` | 错误信息里带上正则 |
| 13 | asset | 文档 | BGM `bpm: 132` + 6 s 循环 → `loopSeamJump 0.216 > 0.1`：琶音音符没在循环点上结束（每和弦 1.5 s 不是八分音符的整数倍），报错没提示原因 | `bpm: 160`（1 拍 0.375 s，1.5 s = 4 拍整除）→ seam 0 | `/asset` 技能写一句"bpm 必须整除 loopSeconds / 和弦数"；或 `chiptune` 把琶音按 loop 截断并淡出 |
| 14 | build（TS） | 别扭 | `world.query(Position, Foe, cb)` 在回调里给外层 `let best: T \| null = null` 赋值，TS 的控制流看不见回调赋值 → 循环后 `best` 收窄成 `never`（5 个 TS2339） | 用单元素数组 `found[0]` | 文档里给一个"取最近实体"的范式（或提供 `world.queryFirst` / `world.reduce`） |
| 15 | build（perf） | 别扭 | `SpatialHash.query` 每次调用都 `new Set()` + 数组（去重）；480 个敌人每 tick 一次邻居查询 → 压力 p99 50.1 ms（超预算 0.1）。引擎自己的 `solveCollisions` 每 tick 也 `new Map` + `new SpatialHash` | 分离推力每 2 tick 重算一次并缓存在 `Foe.pushX/Y`（进哈希，确定性不变）→ p99 33.4 | 加一个不分配的 `forEachNeighbor(minX, minY, maxX, maxY, cb)`（用每个实体的 queryStamp 代替 Set 去重）；SpatialHash / PairMap 复用 |
| 16 | build | 缺能力 | 精灵没有逐实体的 tint：`tint` 在 VisualSpec（按 key），敌人受击闪白需要第二个 key → 视图重建（见 #5） | 玩家闪白用 `playerFlash` key（低频）；敌人受击用 `scale` 放大 | `Visual.tint?: number`（有值时覆盖 spec tint） |
| 17 | design | 文档 | `demo.guide` 必须是 demo.ts 里**2 空格缩进的纯字面量**（games.test.ts 用正则抠出来 `new Function`）：用辅助函数拼、或缩进不同，就会 silently 变成"没有 guide"。CLAUDE.md / 技能只说"guide 必写" | 读 games.test.ts 才知道；按字面量写 | 把这条写进 /build 技能；或者让闸门用 `loadProject` 读 `demo.guide` 而不是正则 |
| 18 | design | 别扭 | `uiSystem(root)` / `dispatchUi` 要在场景定义时拿到 root 矩形（常量），而视口尺寸在 `tuning.view`、`demo.viewSize`、index.html canvas 三处 → 加一个 ROOT 常量四处重复 | setup 里核对 `tuning.view === ROOT` 不一致就抛错 | uiSystem 每帧从 `world.data.get('tuning').view` 读 root（或由 DemoDef.viewSize 注入） |
| 19 | 全程 | 并发噪声（非引擎） | 门禁期间另一个会话在改 `packages/engine/src/{world,ui,probe,forge}.ts` 并重建 dist：`neg probe` 一次瞬时报 `forge_budget` 15 资产 / 1 issue（dist 写了一半），`games.test.ts` 在 lights-out 的 probe 里失败（它的 `ui_button_hit_block` 期望因引擎 quick-tap 改动而翻转）—— 都不是本游戏的问题 | 一分钟后重跑即绿 | 编排者在会话之间串行化 build / 门禁 |

## 统计（由做游戏的会话填写）

- 首次可玩耗时：**无头可玩 ≈ 14 轮**（脚手架 → demo/bots/probes 写完 → `neg probe` 全绿 20 轮；中间修了 1 个引擎 bug 的绕过 + 1 个重开 tick 锚点的自身 bug）；**页面可玩 ≈ 22 轮**（纹理 / 音频接入 + 截图人眼）；直播页面真人输入验证 ≈ 40 轮
- 引擎源码改动次数（目标 0）：**0**
- 门禁第一次就绿：probe ☐（5/10：口径 + restore 别名 + 重开锚点）· simulate ☑ · validate ☑ · assets gen ☐（bgm 循环缝）· assets check ☑ · screenshot ☐（可见 27 < 30，调 tick）· visual-diff ☑ · stress ☐（第一次 soak 把负载增长当泄漏，第二次 p99 50.1 > 50）· tsc ×3 ☐（3 个 TS2339）· eslint ☐（1 个 `??` 常量）· vitest ☐（countBase 改了后 probe 期望值过期 → 改成从 tuning 推导）
- 真人试玩（直播页面，脚本驱动键盘 / 鼠标）发现的 bug 数：**引擎 1**（quick-tap 丢点击）/ **游戏 1**（RESTART 文字被按钮矩形盖住，z 序）
- 对引擎的建议 Top 3：
  1. **输入层补悬停鼠标**（#3 / #4）：任何"鼠标位置瞄准"的游戏都需要；现在只能靠壳写私有键。
  2. **修两个确定性 / UI 正确性 bug**（#1 restore 别名、#2 quick-tap 丢 tap）：都能一行修，而且现有 demo 的 probe 抓不到（只 restore 一次 / 不在一帧内点击）。
  3. **渲染视图复用 + simulate 指标白名单**（#5 / #7 / #15）：几百实体的游戏里，切 key 重建视图与每次查询分配 Set 是主要 GC 来源；报告 180 列不可读让平衡闭环变慢。

## 收尾备注（编排者，T6"摩擦清零"）

上面每一条是做游戏当时的记录，保留原样。之后按这张表改了引擎 / 工具（每条都有回归测试）：

| # | 状态 | 现在怎么做 |
|---|---|---|
| 1 2 | 已修 | restore 克隆 / 快速点击补 up + tap |
| 3 4 | 已修 | 输入层有悬停位置：`world.input.mouse`（`{x,y} | null`，L0 输入；WebInput 没按下也采样，离开画布 = null）。本游戏的 `_mouse` 私有键 + 壳的 pointermove 监听已删，探针改用 `setInput({ mouse })` |
| 5 16 | 已修 | 同类型规格之间复用显示对象（精灵换纹理、矩形原地重画、文字原地改），`PixiRenderer.rebuilds` 是观测点；受击闪白用 `Visual.tint`（本游戏的 `playerFlash` key 已删） |
| 6 | 已修 | `Emitter.config`：逐字段覆盖预设（复用同一个对象） |
| 7 | 已修 | `demo.simulate.metrics` 白名单：本游戏 180+ 列 → 56 列 |
| 8 | 说明 | games 闸门仍然用 2 局样本，但只验"约束可证伪 + 指标存在"，不验通过与否（通过与否看 `neg validate` 对完整报告） |
| 9 13 12 15 17 18 | 已修 | `--game` 全命令认 / bpm 吸附 / key 正则进错误信息 / `SpatialHash.query` 不分配 / 闸门的 guide 走 `loadProject` / `uiSystem((world) => root)` |
| 10 11 14 19 | 说明 | soak 要稳态负载（写进 /build）；性能门禁改看每帧成本、串行跑（写进 /ship）；TS 回调收窄的范式写进 /build 的常见错误表 |
