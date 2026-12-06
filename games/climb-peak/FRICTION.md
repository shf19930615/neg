# climb-peak — 引擎适合度记录

规则：做游戏**不改引擎源码**（packages/、demos/、games/_shared）。每次"不得不改"或"别扭"记一行；这就是引擎的真实分数。
本次：做游戏的会话**没有改引擎源码**（0 次）。

> **这份记录是重建的。** 做这个游戏的两个会话先后中断（API 400 / 5 小时用量上限 429），FRICTION.md 与 README 没能写出。
> 下面每一行都来自游戏源码里标了"见 FRICTION.md"的注释、探针与门禁输出 —— 事实可核对，但"哪一轮卡了多久"这类过程信息已经丢了（见 #12）。
> 标 **已修** 的条目是编排者在 T3 收尾时按本记录改了引擎（`docs/FITNESS.md` 的"摩擦 → 修复"表）。

| # | 阶段 | 类型（bug / 别扭 / 缺能力 / 文档） | 发生了什么 | 绕过方式 | 建议 |
|---|---|---|---|---|---|
| 1 | build / playtest | **缺能力**（physics） | `CharacterController2D` 对象不在快照里（闭包）。`world.restore()` 之后它的私有计时器（土狼 / 跳跃缓冲 / grounded）还是被放弃那条时间线的值 → 回滚后回放与第一次不一致。游戏已经按规则把状态镜像进 `CharacterState` 组件（随快照恢复），却**没有 API 把镜像写回控制器** | 检测 tick 不连续（= 回滚）就 `new` 一个控制器，再 `as unknown as { grounded_: boolean; coyoteTimer: number }` 写私有字段（`demo.ts` `playerController`） | **已修**：`ctrl.state()`（镜像的纯数据形态）+ `ctrl.restore()`（从 CharacterState 回填）；`mirror()` 改为逐位一致（曾四舍五入到 1e-6，回填会在窗口边缘差一个 tick）。游戏已改用 `ctrl.restore()` |
| 2 | playtest | **bug**（core/hash） | `stableStringify` 区分 `-0` 与 `0`，但快照 / 存档走 JSON（`-0` 过不去）→ 组件里只要出现 `Math.round(-0.4)` 这种 `-0`，`snapshot → restore` 后哈希就对不上。金币浮动 `Math.round(Math.sin(...) * px)` 就是 | 到处写 `+ 0`（`demo.ts` fxSystem 的三处） | **已修**：哈希把 `-0` 当 `0`（哈希域 = JSON 可往返的纯数据） |
| 3 | build（perf） | **bug**（render-pixi / tiles） | 引擎的 `TileLayer` 视图是"每层一个 Graphics，可见范围一变就 clear + 重画几百个矩形"：卷轴游戏相机一直在动，`neg stress` 下每帧 50–66 ms（SwiftShader） | 不用 TileLayer：每个实心格一个精灵实体（共享 5 张 16×16 纹理，进同一个批次）—— 实体数从 ~130 涨到 ~740，每帧成本 p50 1.3–3.4 ms（看机器状态） | **已修**：瓦片视图改成精灵池，只改 position / tint；`08-tilemap` 差异 0 像素。**但游戏还没换回去**，见 #14 |
| 4 | build（perf） | 别扭（render-pixi / text） | HUD 文字（`TIME 0:03` 每秒变、`HP` / `x 2`）每次内容变化都让渲染器**销毁并重建** `PIXI.Text`（canvas 栅格化 + 纹理上传 + GC），因为重建键里含文字内容 | 无（每秒一次，影响小） | **已修**：重建键不含文字，内容变了只改 `Text.text`。实测软件渲染下改一次 45×8 的文字 0.3 ms —— 修的是 GC 压力，不是帧率 |
| 5 | ship（stress） | **工具 / 环境**（neg stress） | 直播页面 30 fps（rAF p50 33.3 ms），主线程 75% 空闲。把渲染器当成嫌疑查了很久（瓦片 → #3、HUD 每帧 `world.hash()` → 节流到 30 tick 一次、文字 → #4）都没有改变节奏。真相：**无头 Chromium 的软件合成路径本身 > 16.7 ms**，同一浏览器里一张只做 `fillRect` 的 2D 画布也是 33.3 ms；同一台机器早些时候是 16.7 ms（swarm-arena 当天实测 47–57 fps）—— 随机器状态变 | 当时只能把预算写成"30 fps 下限" | **已修**：`neg stress` 先量环境基线（空画布的节奏），门禁改看**每帧成本**（`Game.work()`：固定步进 + 同步 + `gl.finish()` 等软件光栅化做完）；节奏只要求不超过基线的 2 倍 |
| 6 | build | 缺能力（render） | `Visual` 没有逐实体的 `alpha` / `tint`：受击闪白只能放大（`flashScale` 1.15），无敌闪烁只能缩放（`blinkScale` 0.7），"丢失的命"要第二张纹理 `heartLost`（`VisualSpec.sprite.tint` 是按 key 的，不是按实体） | 全部用 `Visual.scale` / 换 key | `Visual.tint?: number`、`Visual.alpha?: number`（有值时覆盖 spec）—— 受击 / 无敌 / 淡出是每个动作游戏都要的 |
| 7 | build | 缺能力（content） | `negContent` 插件只校验 / 热重载 `*.yaml`；Tiled 地图是 JSON（`data/levels/peak01.json`）→ 浏览器侧没有 schema 校验、没有热重载，`web/main.ts` 得手动 `Level.safeParse(levelJson)`；L0 侧 `loadProject` 又是另一条路 | 手动过同一份 zod schema | 插件接受 `*.json`（`content.ts` 按文件名导出 schema） |
| 8 | build | 别扭（壳） | 震屏：L0 只记 `shakeSeq` / `shakeMag`（进哈希），表现层要每帧把它变成 `renderer.shake()` 的衰减 —— 壳没有"每帧表现回调"，只能在 `web/main.ts` 再开一个 `FixedStepLoop` + `TweenManager`（`fxLoop`，页面上的第三个 rAF 循环） | 自己开循环 | `ShellOptions.onFrame?: (world, game, renderer) => void`，或引擎提供 `shakeSystem`（L0 发请求 → 表现层消费，像 `requestSfx` → `audioSystem`） |
| 9 | build | 文档（render / text） | 画布内文字 = `PIXI.Text` + monospace：无头 Chromium 不一定有中文字体 → 画布里的 HUD 文案只能 ASCII（`HP` / `TIME` / `x` / `RESTART` / `PEAK REACHED!` / `GAME OVER`），中文只能放在 DOM 的 HUD / 验收指南里 | `data/tuning.yaml` 的 `texts` 全英文 | 文档写明；长期：位图字体 / 资产管线出字模（与 lights-out #7 同一条） |
| 10 | asset | 别扭（forge） | 图片和音效**共用一个 key 命名空间**：金币的音效不能叫 `coin`（图片已占），只能叫 `pickup` —— 报错只说 key 重复，不说"图片和音频共享命名空间" | 音效叫 `pickup` | `images` / `audio` 各自一个命名空间，或在错误信息里写明 |
| 11 | asset（工具） | 文档 | 往 `forge.yaml` 加了 `terrain` 精灵表后直接跑门禁：`neg assets check` 报"terrain: 规格里有但清单里没有"，没说要跑哪条命令 | 读 CLAUDE.md 找到 `neg assets gen --game climb-peak` | 错误信息带上命令：`先跑 neg assets gen --game <id>` |
| 12 | 全程 | **流程**（非引擎） | 两个会话先后因 API 用量中断：游戏代码 / 探针 / 约束都在工作区，但 FRICTION.md 和 README 留到最后写 → 全丢；探针 `asset_budget_and_view` 还停在加 terrain 之前的 14 个资产（实际 15）；约束 `entityCount_max < 200` 是地形还是 TileLayer 时写的（现在 710–737） | 编排者按源码注释重建本文件、修正过期数字 | `/build` 技能：**每遇到一条就立刻追加到 FRICTION.md**（不要留到最后）；README 在第一次可玩时就写 |
| 13 | build | 别扭（ui） | `uiSystem(root)` 的 root 在模块加载时固定，而视口尺寸在 `tuning.view` → 只能包一层系统每 tick `uiSystem(root).fn(world, dt)` | `uiSystemWrap` | **已修**：`uiSystem((world) => Rect)`（与 lights-out #6 同一条） |
| 14 | 收尾（编排者补记） | 缺能力（render-pixi / tiles） | 引擎的 TileLayer 视图修成精灵池后，本可以把手写的"每个实心格一个精灵"换回 `TileLayer` 实体（一个实体代替 ~670 个）。但瓦片视图**只支持调色板纯色**，不支持 tileset 贴图（引擎有 `tileSourceRect`，视图没用它）→ 带贴图的平台跳跃游戏只能继续手写精灵 | 保持每格一个精灵；`entityCount_max` 的上限按新架构改成 800（不是放宽平衡约束：静态地形精灵不是玩法实体，玩法实体仍然只减不增，报告 runner 710 / jumper 733 / idle 737） | `TileLayer` 视图支持 `tileset.image`：有纹理就按 `tileSourceRect` 切 frame，没有才退回调色板纯色 |

## 统计（由做游戏的会话填写 —— 会话中断，过程数据缺失）

- 首次可玩耗时：未记录（会话中断）。结果：17 个探针全绿、16 条约束全部来自真实报告（3 bot × 5 局 × 60 s）
- 引擎源码改动次数（目标 0）：**0**（做游戏的会话）
- 门禁第一次就绿：未记录。收尾时的状态（2026-12-06，按当前引擎重跑）：probe ☑（17/17；修正了一条过期的资产计数 #12）· simulate ☑ · validate ☑（16/16）· screenshot ☑ · visual-diff ☑（基线按引擎渲染修复重拍）· stress ☑（每帧成本 p50 1.3–3.4 / p95 2.0–5.2 ms，soak 10 s 场景树 +5、内存 −3.5%）· ship ☑
- 真人试玩 10 分钟发现的 bug 数：**未做**（会话在直播页面真人试玩之前就中断了 —— 这是这次测试最大的缺口：平台的"手感四件套"只有探针证据，没有人的证据）
- 对引擎的建议 Top 3：
  1. **可回滚的控制器**（#1 / #2）：`ctrl.restore()` + `-0` 哈希 —— "无头确定性"要覆盖平台跳跃游戏，这两条是硬前提，现在都已修
  2. **瓦片贴图 + `Visual.tint / alpha`**（#14 / #6）：带贴图的卷轴平台游戏是 2D 引擎最核心的场景，现在一条要手写几百个精灵、一条靠换 key 凑
  3. **性能门禁要看每帧成本而不是 rAF 节奏**（#5）：已修；剩下的 #7（JSON 数据校验）与 #8（每帧表现回调）是卷轴游戏每次都会碰到的

## 收尾备注（编排者，T6"摩擦清零"）

上面每一行是做游戏当时的记录，保留原样。之后按这张表改了引擎 / 工具（每条都有回归测试）：

| # | 状态 | 现在怎么做 |
|---|---|---|
| 1 | 已修 | `ctrl.state()` / `ctrl.restore()`（本游戏已改用，不再写私有字段） |
| 2 | 已修 | 哈希把 `-0` 当 `0`（`+ 0` 的绕法不再需要，留着无害） |
| 3 14 | 已修 | 瓦片视图是精灵池，且支持 tileset 贴图：关卡 tileset 写 `image: terrain.png` → 一个 `TileLayer` 实体代替 ~670 个精灵实体（实体数回到 109–136，`entityCount_max` 的上限也就回到了最初的 200）。顺带抓到精灵池没登记视图表的泄漏（每帧新建一个容器） |
| 4 | 已修 | 文字变了原地改 `Text.text` |
| 5 | 已修 | `neg stress` 看每帧成本 + 环境基线 |
| 6 | 已修 | `Visual.tint / alpha`（本游戏的无敌闪烁 / 受击放大仍保留：那是设计选择，不再是能力缺口） |
| 7 | 已修 | `negContent` 接管 `data/` 下有 schema 的 JSON：页面不用手动 safeParse，改关卡 JSON 会热重载 |
| 8 | 已修 | `mountDemo({ onFrame })`：本游戏的震屏 / 重开搬进壳的每帧回调，第三个 rAF 循环已删 |
| 9 | 部分 | `bitmapText`（3×5 字模）不依赖系统字体，但只有 ASCII；中文仍要字模资产 |
| 10 11 | 已修 | forge 的图片 / 音效分命名空间；`assets check` 的"清单里没有"带上要跑的命令 |
| 12 | 流程 | `/build` 技能：摩擦当场追加、README 早写、架构变化后重跑 probe + simulate |
| 13 | 已修 | `uiSystem((world) => root)`（本游戏仍用包装系统，能用） |
