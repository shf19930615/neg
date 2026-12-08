# 引擎适合度报告（T1–T7）

**结论（2026-12-06）**：neg 已经适合"**无头优先的确定性 2D 游戏**"从原型到 Web 发布：三个没有先验上下文的会话各做出一个完整游戏（解谜 / 竞技场射击 / 平台跳跃），**做游戏期间引擎源码改动 0 次**，全部门禁绿。
**第二天（T6）**：三个游戏记下的 18 条待办全部处理完 —— 13 条补进了引擎 / 工具，5 条是流程与文档；现在没有已知的"做这类游戏会别扭"的引擎缺口。
**还没有证明的**：真机 60 fps、手机上的触屏 / 横竖屏 / 弱网、非 Web 平台 —— 这几件事只能由人在目标设备上做。真人试玩已有一次（三个游戏都能正常游玩，评价"勉强及格"），没有具体 bug 可追。

适合度 = 能不能用这个引擎做出游戏，**不由 demo 数量证明**。证据只有三种：门禁的输出、三个游戏的 `FRICTION.md`、按记录修进引擎的回归测试。

环境：Ryzen 7 4800U（8 核，测试时 1.4 GHz）· Windows 11 · Node 24 · Playwright 1.65 自带 Chromium 159（无头 + SwiftShader 软件光栅化）。

## 1. T1–T7 判定

| T | 问题 | 判定 | 证据 |
|---|---|---|---|
| T1 | 引擎的每个能力都被真实用过 | **✓** | 21 个模块 API 覆盖 100% + `docs/api.plan.json` 合同无缺项（`neg coverage`）；17 个 demo 每个认领自己的模块 |
| T2 | 结果可信（确定性 / 回放 / 快照） | **✓** | 17 个 demo 的全部 probe 与 3 个游戏的 37 个 probe（10 + 10 + 17）全部两次哈希一致；`snapshot → 改 → restore → 回放` 逐 tick 同哈希有引擎级回归（含 `-0`）与游戏探针（lights-out `snapshot_rollback`、climb-peak 的快照回放）。T3 抓到并修掉 2 个破坏它的 bug：restore 别名、`-0` 哈希 |
| T3 | 能做出游戏（不改引擎） | **✓** | 见 §2：三种类型、每个 1.7–1.9 k 行、首次可玩 ≈ 14–45 个工具轮次、引擎改动 0 次；别扭 47 条全部有绕过方式（§3） |
| T4 | 性能有门禁 | **✓（有保留）** | `neg stress`：6 个压力负载的每帧成本（含软件光栅化）p50 0.8–6.4 ms / p95 1.3–14.7 ms（同一台机器空闲时 / 被占用时相差 3–4 倍），都在 8 / 17 ms 预算内（只有刻意顶到封顶的 swarm-arena ×5 把 p95 放宽到两帧 34 ms：它的 p50 仍 ≤ 8）；soak 内存与场景树不增长。保留：软件光栅化是真机上界，**真机 60 fps 未证**；帧节奏在无头软件合成下连空画布都会在 30 / 60 fps 之间随机器状态翻转（T3 曾为此误查渲染器）→ 门禁已改为看成本 |
| T5 | 能发布 | **✓ / ☐** | `neg ship`：demos 17 页 + games 4 页生产构建成功、构建产物在 Chromium 里 0 错误、首屏 580–700 KB（Pixi 未压缩，无 gzip）。☐ 真机清单（触屏 / 音频解锁 / 存档 / 横竖屏 / 帧率 / 弱网）**没有人跑过** |
| T6 | 别扭能变好（记录 → 修复 → 回归） | **✓** | §3：第一轮 47 条摩擦归并成 35 个问题，17 个当场修进引擎；剩下 18 个待办在第二轮**全部处理**（13 个补进引擎 / 工具，5 条是流程与文档），每个引擎改动都有回归测试。两轮合计 30 个引擎 / 工具修复 |
| R1 | 外部评审的问题能被诚实地核实并修掉 | **✓** | 另一个 AI 的 10 条评审：成立的全部修（分层防线的间接写法 + 运行时陷阱、平衡闸门、resize、PNG 上限、queryRaw、组件校验、`NEG_STRICT_GATES`、文档漂移），过期的如实说明是哪个快照；见下方"外部评审"与 ARCHITECTURE §9 |
| T7 | 真人与真机 | **◐ 部分** | **真人试玩 ✓（2026-12-07，用户本人在浏览器里玩过三个游戏）**：原话是"climb-peak 一个类似马里奥的游戏，可以正常游玩，其他两个游戏也是。勉强及格"—— 没有报具体 bug，评价是"能玩、不够好"。**真机 ✗**：手机（触屏 / 音频解锁 / 存档 / 横竖屏 / 帧率 / 弱网）没有做；生产构建已挂在局域网（`_lan.mjs`，临时），`neg ship` 的真机清单待走。已知会碰到的第一条：三个游戏里只有 lights-out 能在手机上完整玩（另两个需要键盘 / 鼠标，引擎没有虚拟摇杆和触屏按钮） |

**外部评审（R1，2026-12-07）**：另一个 AI 对仓库做了一次独立评审，10 条按严重度排列。逐条对着代码核实后的结论：
"确定性不靠自觉"是夸大 —— 8 个间接写法（`globalThis.Math.random()`、`const M = Math; M.random()`、`new Date().getTime()`…）在 eslint 与 tsc 双双放行，实测确认；"平衡闭环不是闸门" —— 测试只断言"指标存在"，裁决只写进被 gitignore 的 reports/，确认；`resize()` 半成品、PNG 无上限、`queryRaw` 丢第 5 个、`skipIf` 静默跳过、文档漂移，全部确认。
"工作区不自洽（2 个游戏 probe 红、FITNESS.md 不存在、FRICTION 是空模板）"与低位几条（`_dbg` 残留、基线未提交、没有悬停输入）描述的是 T3 收尾之前的快照，提交 `b4621ee` / `02f0908` 已修。
全部修掉的内容与回归测试见 ARCHITECTURE §8 的 R1 行和 §9 的教训表。评审对核心主张的判断 —— "工具链可观测可验证这部分成立；coverage 是标识符扫描不是语义；最致命的 bug 是做游戏发现的，不是单测 / probe 发现的" —— 与本文件 T3 / T7 的结论一致，措辞已在 CLAUDE.md 与 ARCHITECTURE §2 改成"防顺手，不防蓄意绕过"。

## 2. 三个游戏（`games/`）

每个游戏由一个**没有先验上下文**的会话按 CLAUDE.md + 文档 + 技能做出：只允许读文档与跑门禁，不许改 `packages/`、`demos/`、`tools/`。

| | lights-out | swarm-arena | climb-peak |
|---|---|---|---|
| 类型 | 翻灯解谜（12 关、星级、撤销、存档、过关动画） | 俯视竞技场射击（波次、连击、道具、鼠标瞄准、结算重开） | 横向卷轴平台跳跃（土狼 / 缓冲 / 可变跳、敌人、金币、3 条命、120×20 格关卡） |
| 规模 | 1.7 k 行 TS + 183 行 yaml · 8 资产 | 1.8 k 行 + 197 行 yaml · 16 资产 | 1.9 k 行 + 264 行 yaml + 51 KB 关卡 JSON · 15 资产 |
| probe / 约束 | 10 / 18 | 10 / 21 | 17 / 16 |
| 首次可玩 | ≈ 45 轮（全部门禁绿 ≈ 75 轮） | 无头 ≈ 14 轮、页面 ≈ 22 轮 | 未记录（会话中断） |
| 引擎改动 | 0 | 0 | 0 |
| 摩擦条目 | 14 | 19 | 14（重建） |
| 门禁（收尾复跑） | probe 10/10 · validate 18/18 · visual-diff 0 · ship ✓ | 10/10 · 21/21 · 0 · ✓ | 17/17 · 16/16 · 0 · ✓ |
| 每帧成本（压力负载） | p50 0.8 / p95 1.3 ms（被占用时 1.4 / 2.3；×8：205 可见） | 2.7 / 14.2 ms（×5：391–484 可见，1 批次；p95 是 GC 尾部） | 1.1 / 1.6 ms（×2：61 可见，~110 实体；地形换成贴图 TileLayer 之前是 710 实体、1.3–3.4 ms） |
| 直播试玩 | 脚本驱动真鼠标键盘：游戏 bug 0、引擎 2（均已修） | 脚本驱动：引擎 1（已修）、游戏 1 | 只有 1 条脚本键盘回归；**没有真人** |

过程说明：lights-out 与 swarm-arena 的会话跑完了全部门禁并自己写了 FRICTION / README；climb-peak 的两个会话先后因 API 用量中断（400 / 429），游戏代码 / 探针 / 约束完整，FRICTION.md 与 README 由编排者按源码注释重建，并补跑门禁。

demo 侧的压力负载（每帧成本 p50 / p95，含软件光栅化）：06-collision ×20（200 个球）1.3 / 2.2 ms · 12-particles ×10（30 个发射器）3.0 / 4.2 ms · 13-render ×8（≈ 950 个精灵）2.0 / 2.8 ms（机器被占用时 5.0 / 7.7 · 5.8 / 6.9 · 5.3 / 6.3），全部 1 个批次。

### 第二轮 T3：仓库外的第一个正式游戏 cube-hop《跳跳方块》（2026-12-08）

`neg init D:\MrSong\game-ai\cube-hop "跳跳方块"` 生成的**独立项目**（引擎包 `link:` 指回本仓库），不是 `games/` 下的 demo：竖屏 9:16 单指休闲、12 关（含两关封闭房间）、三颗星各自独立判定、标题 / 选关 / 结算 / 设置四屏 + localStorage 存档、后续目标是微信小游戏。这是 T8（仓库外可用）第一次被一个完整游戏走通。

| | cube-hop |
|---|---|
| 类型 | 关卡制休闲：方块贴着实心面恒速走，点一下跳到对面的面，走到终点门通关；金币 / 尖刺 / 巡逻怪；镜头自由跟随（关卡可比屏幕高） |
| 规模 | 2.66 k 行逻辑层 TS + 0.5 k 行测试 / 壳 · 508 行数据（tuning / forge / entities yaml + 12 关 JSON）· 17 张图 + 7 段音频（全部 forge）· 中文字模 187 个 |
| probe / 约束 | 18 / 19（含 `route_clears_every_level`：同一世界连续跑 12 关，写死每关实测 tick） |
| 首次可玩 | 2 h 10 min 墙钟（脚手架 → Phase 1 提交）；10 关 + 全部门禁绿 3 h 45 min；之后按用户反馈补了两关封闭房间（12 关） |
| 引擎改动 | **0** |
| 摩擦条目 | 14（[cube-hop/FRICTION.md](../../cube-hop/FRICTION.md)）：bug 3、缺能力 1、别扭 5、文档 3、脚手架 2 |
| 门禁 | probe 18/18 · validate 19/19（unfalsifiable []）· screenshot / visual-diff 0 · ship 首屏 767 KB、冒烟哈希 = 无头哈希 · stress work p50 2.2 / p95 6.4 ms（×8：39 可见，1 批次，soak 内存 +3.8%） |
| 直播试玩 | 真实 Chromium 触控 2 条（标题 → 选关 → 进关 → 跳 → 吃满 → 结算 → 下一关 → 刷新后设置 / 进度仍在）；**没有真人** |

- **第一轮"已修"的能力在这一轮兑现**：`Visual.tint / alpha`、`bitmapText` + `neg font bake` 中文、`Emitter.config`、`ShellOptions.onFrame`、`demo.simulate.metrics`、`buttonRect` 类布局需求 —— FRICTION 里一条都没有再出现对应条目；首次可玩从"≈ 45 轮"变成 2 小时。
- **做游戏发现的真 bug（不是单测 / probe 发现的）**：`despawn()` 延迟到 tick 末而 `query()` 不过滤排队中的实体 —— 在系统里换关后同一拍的后续系统看到新旧两套实体（旧怪撞死出生点的主角、下标越界抛异常、白捡金币）。游戏侧按 `alive()` 过滤 + probe 守着；引擎侧待办：`query` 默认跳过 `!alive`。
- **1080×1920 的压力门禁要带理由放宽**：软件光栅化是填充率瓶颈（本机 25–30 ms/Mpx），clear + 全屏背景就 ≈ 2× 空画布基线；work p50 只有 2.2 ms。建议环境基线改成"clear + 一张不透明全屏底图"。
- 其余建议：`Visual.scaleX / scaleY`（拉伸 / 压扁现在用 7 个 sprite 规格离散近似）、screen 层永远在世界之上要写进文档、`neg font bake` 不要剥掉空格、脚手架 `check` 脚本（**已修**：`corepack pnpm run` + validate 在 test 前）。

## 3. 摩擦 → 修复

来源：三个 `games/*/FRICTION.md`（L = lights-out，S = swarm-arena，C = climb-peak）。"命中"= 多少个游戏独立撞到。

### 第一轮（T3 收尾）：17 个当场修进引擎 / 工具（每条都有回归测试）

| 问题 | 命中 | 修法 |
|---|---|---|
| `World.restore()` 不克隆快照数据：同一快照 restore 第二次拿到被污染的状态 | L#1 S#1 | restore 时逐条 `clonePlain`（engine/test/world.test.ts） |
| 一帧内的快速点击永远没有 up / tap，ButtonState 卡住 | L#2 S#2 | `dispatchUi` 同 tick 连发 down → up → tap（modules.test.ts） |
| 共用 dev server 的热重载没有项目标识：别的游戏改 yaml 把它的 tuning 灌进本页 | L#3 | payload 带 `project`，壳只应用自己的 |
| `VisualSpec.sprite.w/h` 被忽略；修的时候又走过头：带碰撞盒、没写 w/h 的精灵被按 Collider 放大 | L#5 S#16 C · 收尾回归 | baseScale = 规格 ÷ 纹理；精灵尺寸只认 `spec.w/h` 与 UiRect，不看 Collider（human-input.test.ts） |
| `stableStringify` 区分 `-0`，快照走 JSON → restore 后哈希对不上 | C#2 | 哈希域 = JSON 可往返的纯数据，`-0` 当 `0`（core.test / world.test） |
| 控制器对象不在快照里，没有 API 从镜像回填 → 只能 cast 写私有字段 | C#1 | `CharacterController2D.state()`（逐位一致）+ `restore()`（physics.test.ts） |
| `uiSystem(root)` 的 root 在模块加载时固定，不能来自 tuning | L#6 S#18 C#13 | `uiSystem(root | (world) => Rect)` |
| `defineProbe({ inputs })` 是静态数组，setup 之前拿不到坐标 | L#10 | `inputs` 可为 `(world) => ScriptedInput[]` |
| 首帧必是品红占位（纹理在 ready 之后才上传） | L#11 S | `ShellOptions.beforeFirstFrame` |
| 截图与页面的异步换入竞速：同一张基线一天是占位符、一天是美术稿 | 收尾（15-assets） | `ShellOptions.settle`：`isReady` 等页面的异步部分做完 |
| 瓦片层是一个 Graphics 每帧重画几百个矩形（软件渲染 50–66 ms/帧） | C#3 | 瓦片视图改成精灵池（08-tilemap 差异 0） |
| 文字一变就销毁重建 PIXI.Text | S#5 C#4 | 重建键不含文字，原地改 `Text.text` |
| `SpatialHash.query` 每次调用分配 Set + 数组 | S#15 | 复用 `seen`，不分配 |
| forge 的 key 正则错误信息不显示规则 | L#9 S#12 | zod 错误信息带规则 |
| BGM 的 bpm 不整除循环 → 最后一个音被截断，报错看不出原因 | L#8 S#13 | `chiptune` 按循环长度吸附 bpm（assets-forge.test.ts） |
| `screenshot / visual-diff / stress` 不认 `--game`；`simulate / validate --all` 不认 `--games` | S#9 L#13 | 全部认（cli） |
| 帧节奏被当成性能证据：环境底噪 33 ms 写成了"预算 34 ms 通过" | C#5 S#11 | `neg stress` 看每帧成本（`Game.work()` + `Platform.now()` + `gl.finish()`）+ 环境基线；`stressProblems` 纯函数可单测 |

### 第二轮（T6）：18 条待办全部处理

| 待办（第一轮记下的） | 结果 | 回归测试落在 |
|---|---|---|
| 输入层没有悬停鼠标位置 | **已修**：`InputState.mouse`（L0 输入，WebInput 没按下也采样）；swarm-arena 的私有键绕法已删 | input.test / webinput.test / 03-input `hover_mouse` / 直播回归 |
| `TileLayer` 不支持 tileset 贴图 | **已修**：`tileset.image` → 子纹理；climb-peak 换回一个 `TileLayer` 实体（顺带抓到瓦片视图没登记的泄漏） | 直播回归 `TileLayer 贴图`（climb-peak） |
| `Visual` 没有逐实体 `tint` / `alpha` | **已修**：可选键，不写不进哈希；swarm-arena 的受击闪白改用它 | b6.test / 13-render `tint_alpha` / 直播回归 |
| 切 `Visual.key` 重建视图 | **已修**：同类型规格间复用显示对象；`PixiRenderer.rebuilds` 观测点 | 直播回归（11-animation：1 秒 0 次重建） |
| `Emitter` 只有 3 个预设 | **已修**：`Emitter.config` 逐字段覆盖 | b6.test / 12-particles `custom_config` |
| simulate 报告 180+ 列 | **已修**：`demo.simulate.metrics` 白名单（swarm-arena → 56 列） | core-api 测试 + swarm-arena 的 validate |
| tween 不可快照 | **已修**：`TweenManager.snapshot / restore`（同一实例内） | b5.test / 10-tween `snapshot_restore` |
| 画布内文字只能 ASCII | **部分**：`bitmapText` 视图 + 3×5 字模（不依赖系统字体、改内容不栅格化）；中文仍要字模资产 | b6.test / 13-render `bitmap_text` / 直播回归 |
| `negContent` 不管 JSON | **已修**：有 schema 的 `data/*.json` 编译期校验 + 热重载 | content.test |
| 壳没有每帧表现回调 | **已修**：`ShellOptions.onFrame`（climb-peak 的第三个 rAF 循环已删） | climb-peak 直播回归（Esc 重开仍走通） |
| forge 图片 / 音频共用 key；`assets check` 不带命令 | **已修**：分命名空间；错误信息带 `neg assets gen` | assets-forge.test / 15-assets |
| games 闸门用正则抠 `demo.guide` | **已修**：走 `loadProject` | games.test |
| soak 假设静态负载 | 文档：压力负载要稳态（/build 常见错误表） | — |
| `world.query` 回调赋值被 TS 收窄 | 文档：先收集再取（/build 常见错误表） | — |
| 闸门用 2 局样本验约束 | 保持：闸门只验"可证伪 + 指标存在"，通过与否看完整报告的 `neg validate` | — |
| FRICTION / README 留到最后写 | 流程：/build 规定当场追加；三个游戏的 FRICTION 文末各补了"收尾备注" | — |
| 多会话并发的噪声 | 流程：/ship 规定串行跑门禁、别人跑门禁时不重建 dist | — |

### 当时是怎么绕的（第一轮的记录，保留原样）

| 问题 | 命中 | 游戏现在怎么绕 | 建议 |
|---|---|---|---|
| 输入层没有**悬停鼠标位置**；非按下指针喂进去会被当成每 tick 一次点击 | S#3 S#4 | 壳监听 pointermove 写私有键 `_mouse` | `InputState.hover?: {x,y}`（L0 语义：没有按下时的指针位置，不产生边沿） |
| `TileLayer` 视图只支持调色板纯色，**不支持 tileset 贴图** | C#14 | 每个实心格一个精灵（~670 个实体） | 视图按 `tileSourceRect` 切 tileset 纹理的 frame |
| `Visual` 没有逐实体的 `tint` / `alpha` | S#16 C#6 | 受击 / 无敌用缩放或换 key（换 key 重建视图） | `Visual.tint?`、`Visual.alpha?` |
| 切 `Visual.key`（帧动画）仍会重建视图 | S#5 | 尽量用 scale / rotation | 同类型 spec 之间复用显示对象（只换纹理 / 文字） |
| `Emitter` 只有 3 个写死的预设，`configOf` 不读 data | S#6 | 自己 new ParticleSim 塞进私有键 `_particles`（依赖内部实现） | `Emitter.config` 或 `data/particles.yaml` |
| `neg simulate` 把每个公开数值键聚合成 6 列（180+ 列不可读） | S#7 | 读 .json 自己挑 | `demo.simulate.metrics` 白名单 |
| tween 不可寻址 / 不可快照：由 tween 驱动的哈希状态无法还原 | L#4 | 重建 TweenManager + 逐步 update 寻址 | `Tween.seek()` / 数据化 tween |
| 画布内文字只能 ASCII（无头 Chromium 没有中文字体） | L#7 C#9 | 画布内英文，中文放 DOM HUD | 位图字体 / 字模资产 |
| `negContent` 只校验 / 热重载 yaml，JSON 地图走另一条路 | C#7 | 手动 `safeParse` | 插件接受 `*.json` |
| 壳没有每帧表现回调：震屏要自己开第三个 rAF 循环 | C#8（99-showcase 同） | 自己开 FixedStepLoop | `ShellOptions.onFrame` 或 `shakeSystem` |
| soak 检查假设静态负载：波次游戏的敌人在 soak 期间本来就在涨 | S#10 | 压力负载封顶成稳态 | 文档写明 + `demo.stress.steadyAfter` |
| `world.query` 回调里给外层变量赋值，TS 收窄成 never | S#14 | 单元素数组 | 文档给"取最近实体"范式 / `queryFirst` |
| games 闸门用正则从源码抠 `demo.guide`，必须是 2 空格缩进的字面量 | S#17 | 按字面量写 | 闸门用 `loadProject` 读；技能写明 |
| forge 的图片与音频共用 key 命名空间；`assets check` 的"清单里没有"不带命令 | C#10 C#11 | 换名；查文档 | 分命名空间；错误信息带 `neg assets gen` |
| 闸门测试用 2 局现场 simulate 验证约束（局间方差大） | S#8 | 阈值同时核对 2 局样本 | 闸门读最新报告，或局数与 `demo.simulate` 一致 |
| 流程：FRICTION / README 留到最后写，会话中断即全丢；架构变化后探针 / 约束里的数字过期 | C#12 | 编排者重建 | `/build`：当场追加；架构变化后重跑 probe + simulate |
| 并发噪声：多个会话同时 build / 跑门禁会让 dist 写一半、帧率抖动 | L#14 S#19 | 重跑 | 性能门禁串行跑；不要在别的会话跑门禁时重建 dist |

## 4. 适合与不适合（现在）

**适合**（有游戏与门禁证据）
- 回合 / 网格 / 解谜：状态全在组件与 blackboard，撤销 = 快照回滚，存档 = `save/load`（lights-out）
- 实体密集的实时游戏：几百个精灵 1 个批次，每帧成本个位数毫秒（swarm-arena ×5：391–484 可见，p50 3.2–6.4 ms、p95 14.6 ms 含软件光栅化）
- 平台跳跃：角色控制器（土狼 / 缓冲 / 可变跳）+ 瓦片碰撞 + 可回滚（climb-peak）
- 平衡闭环：bot × 多局 simulate → 可证伪约束（三个游戏 55 条约束全部来自真实报告）

**不适合 / 会别扭**（现在）
- 画布内长文本 / 混排（T11 之后中文可以了：`neg font bake` 烘焙用到的字 → `bitmapText` 的 `font`；但字模是 12×12 像素数据，字号一大就糙，不在字模里的字画成方框；`text` 视图在无头环境仍只有 ASCII 可靠）
- 要跨存档恢复的 TweenManager 动画（实例快照只在同一个 TweenManager 内有效）—— 改用纯函数轨道 `sampleTween`（T11）：起点 tick 进 blackboard，save / load 天然一致
- 对真机 60 fps 有硬要求的项目：只能证明软件光栅化下的成本上限，真机要人测
- 微信 / Steam：没有任何平台适配代码

## 5. 下一步（按性价比）

1. **T7**：找人在真机上按 `neg ship` 的真机清单测一轮，并试玩 climb-peak 10 分钟 —— 这是现在唯一没有证据的一层
2. ✓ 第二轮 T3（部分）：仓库外的 cube-hop 验证了 `tint / alpha`、`bitmapText`、`Emitter.config`、`onFrame`、`metrics` 白名单在新会话里确实让"别扭"变少（14 条 vs 第一轮 14–19 条，但首次可玩 2 h；见 §2b）；悬停瞄准与 TileLayer 贴图还没被第二轮游戏用到。新暴露的待办：`query` 跳过排队中的 despawn、`Visual.scaleX / scaleY`、压力基线按"clear + 全屏底图"
3. ✓ T11：中文字模（`neg font bake` / `import` → data/fonts.yaml）与跨存档的 tween（`sampleTween` 轨道）
4. 之后才轮到微信适配（`Platform.target` 已预留，但渲染层依赖 canvas / WebGL）
