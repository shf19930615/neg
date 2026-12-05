# neg 架构设计文档

版本 1.3 · 状态：B8 完成 + 计划符合性对齐（V1–V5）+ 真人试玩修复（V6） · 本文是权威蓝图；实现细节以 `docs/ENGINE_API.md` 为准，本文记录"为什么这样设计"。

## 0. 一句话

一个 **AI 可独立操作的 2D 游戏引擎**（无头、确定性、全状态可观测、数据驱动），验收单位是 **demo**：每个引擎模块有一个可运行 demo，覆盖该模块全部公开 API，由工具强制。

## 1. 三个前代各取什么

| 前代 | 取 | 不取 |
|---|---|---|
| ege | "每个模块一个 demo"的验收方式；Autopilot 式无头验收；实战红线 | 约束靠 README 自觉；工作流三度重写；design.db 过度工程 |
| eg | 分层由类型系统强制 + 反证；确定性哈希；场景脚本（→ probe）；"没被使用的代码不许存在" | 自研渲染器；内嵌 LLM agent 循环（Critic 死代码） |
| ge | 无头 L0 + Renderer 接口 + PixiJS；CLI + MCP；设计约束即代码；YAML+zod 内容层；文档诚实 | 约束只到 tsconfig（Math.random 漏网）；平衡闭环跑在有 bug 的游戏上指标全绿 |

## 2. 分层与强制

```
demos/<id>/            L0 逻辑（demo/bots/probes/view/content/test）+ web/*.ts（DOM）
packages/tools         L4  neg CLI · MCP server · screenshot(Playwright) · visual-diff(pixelmatch) · dev
packages/core-api      L4  loadProject(tsx) · runHeadless · replay · bots · probes · simulate · constraints · coverage
packages/platform      L3  Platform 接口 · WebPlatform · FixedStepLoop · startGame
packages/content       L2  YAML → zod → 数据表 · negContent vite 插件（热重载）
packages/render-pixi   L1  Renderer 接口的 PixiJS v7 实现（形状/精灵/文字；插值；屏幕空间层）
packages/engine        L0  零依赖：core · input · world · probe ·（后续 collision physics tilemap camera tween animation particles render audio assets）
```

依赖只能向下。**三道防线**（`pnpm verify:layering` 45 项反证，每一类违规都必须"失败得正确"）：

1. **tsconfig**：L0 工程 `lib: [ES2022]`（无 dom）、`types: []`、独立 `tsconfig.test.json`（测试不能用同一个 project —— `@types/node` 会泄漏进 src，这条是反证跑出来的）。效果：`document/window/fetch/console/process/Buffer/setTimeout/performance/node:fs/@neg/platform` 在 L0 全是"不存在的名字"。
2. **eslint**：`no-restricted-properties`（`Math.random/Date.now/performance.now`，tsconfig 挡不住）+ `no-restricted-globals`（DOM/定时器）+ `no-restricted-imports`（engine 禁一切 `@neg/*`；逻辑层禁表现层**值**导入，`allowTypeImports`）。表现层/平台层可用 DOM 但仍禁非确定性 —— 合法破例必须 `eslint-disable-next-line` 并写理由。
3. **反证**：`tools/verify-layering.mjs` 用 TypeScript 编译器 API 在**内存**里放虚拟探针（不往源码树写文件），只看探针文件的 diagnostics；ESLint 用 `lintText` 对字符串断言。还包含"应通过"用例，诚实记录每层的边界。

## 3. 确定性契约

- 固定 dt = 1/60；逻辑只走 `world.tick`；`Accumulator` 把帧时间转成步数（追帧上限 5，epsilon 防 16.7ms 抖动帧漏步）。
- 随机只经 `world.rng.stream(name)`（mulberry32，命名流，`snapshot/restore`）。
- `world.hash()`：tick + 实体（id 升序、组件名排序，`stableStringify`）+ blackboard 纯数据 + 全部 rng 流状态 → 16 hex。
- 同运行时内同 seed + 同输入 → 哈希逐 tick 一致（`neg probe` 每个场景跑两遍比对；`replayRecord` 校验检查点）。跨 Node↔Chromium 不保证（`Math.sin/cos` 1 ulp）；B0 实测 00-smoke 浏览器截图哈希 = 无头哈希（该场景无三角函数）。
- **快照**：`snapshot/restore` 覆盖 ECS 存储、blackboard 公开纯数据键（`_` 前缀私有键除外）、rng、tick、nextId、输入、data；不含闭包（事件 handler / 系统内部状态）。要可回滚的逻辑状态必须进组件或 blackboard（硬规则 6）。
- bot 随机：`hashString(bot.name) ^ seed ^ 0x9e3779b9`，浏览器 `startGame` 与无头 `runHeadless` 同一派生 → 同 seed 截图与运行一致。

## 4. 组件以名字为身份

`defineComponent(name, defaults)` 的工厂**就是** def，名字是身份。原因：CLI/MCP 用 tsx 运行时加载项目源码，工具层与项目可能拿到不同的模块实例；按名字存储让 `spawnFrom('rect')` 的 yaml 模板与内置组件在任何加载方式下一致。全局注册表只追加、同名后者覆盖（热重载语义）；每个 World 创建时拷贝一份。内置名保留。

## 5. 系统管线

```
snapshotPrev(Position.px/py) → input.beginTick → pre → sim → post → solveCollisions → events.flush → cleanup → despawn.flush → tick++
```

`spawn` 立即生效；`despawn` 延迟到 tick 末（之后 `alive()` 立即 false）。`query` 迭代最小存储、按插入顺序；规则：回调内不改结构（硬规则 8）。

## 6. demo × 覆盖率主线

- `demos/<NN-name>/demo.ts` 导出 `DemoDef { id, title, modules, includes?, scene, view, bots, probes, constraints?, screenshot }`。
- 一个 demo 既是**浏览器页**（`_shared/web/shell.ts`：WebPlatform + PixiRenderer + startGame + HUD + "API 覆盖"面板 + `window.__neg` 调试句柄），也是**无头场景**（`neg probe` / `neg run` / `neg inspect` / `neg simulate`），还有**截图基线**（`neg visual-diff`）。
- **覆盖率强制**（`@neg/core-api/coverage.ts`）：TS 编译器 API 枚举每个 barrel 的导出（展开 `export *`，区分 value/type）→ 扫描 demo 全部源码的标识符（类型位置的引用也算；属性访问只认 `import * as M from '@neg/...'`）→ 任一导出未被触及即 `ok=false`、退出码 1。同一份数据写进 `demos/<id>/api.json` 供页面面板使用，`demos/_shared/coverage.test.ts` 让它成为 vitest 闸门。
- 没被 demo 认领的模块必须出现在 `demos/coverage.ignore.json`（带 `reason` + `until`，过期即失败）。**没有 demo 的模块不允许合入。**
- probe（`@neg/engine/probe`）：`defineProbe({ id, ticks, inputs, setup, expect })`，脚本化输入（key/pointer 按 tick；方向键同时驱动轴，与平台键盘映射一致），`AssertTools`（eq/near/gt/between/hashEquals/noErrors/eventCount/collisionPairCount）。`runProbeTwice` 是确定性回归。

## 6.5 页面自证（验收指南）

每个 demo 页面右侧有「验收指南」面板：**应看到**（人对照，可勾选、记在 localStorage）、**试一试**（做什么 → 应发生什么）、**功能验收**（一键在页面里跑 `demo.probes`，与 `neg probe` 同一份 L0 代码：每个 probe 两次哈希一致 + 逐条断言）。来自 `demo.guide`（`gen-demo` 脚手架自带，`guide.test.ts` 门禁）。看页面的人不读 README 也能判断显示与功能是否正常。

## 7. 工具层

- **CLI `neg`**：list / run / inspect / replay / probe / simulate / validate / coverage / screenshot / visual-diff / assets / dev。所有输出单行 JSON；出错 stderr `{error}` 退出 1。
- **MCP `neg_*`**：Claude Code 原生调用。`neg_session_*` 维持活 World：open → input → step → inspect → snapshot → step → restore = 文本化调试器。`neg_screenshot` 直接返回 PNG；`neg_assets` 返回资产摘要 + 联系表 / 波形图。`neg_docs` 读 `docs/ENGINE_API.md` 的 `## ` 章节。
- **资产锻造（B9）**：`data/forge.yaml`（生成器 + 参数 + seed + 预算）→ `neg assets gen`（core-api `generateAssets`：runForge → 延续门禁 → 落盘 PNG / WAV / manifest.json，目检图到 `reports/assets/`）；`neg assets check`（`checkAssets`：文件 ↔ 清单 ↔ 生成器）。生成器是 L0 代码（内置 placeholder / frames / tileset 与 ege 配方音效；项目在 `forge.ts` 里扩展）。有问题一个文件都不写。
- **适合度门禁（B11）**：`neg stress`（T4：真实 Chromium 帧时间分位数 / 掉帧 / soak —— `Game.perf()` 的环形缓冲 + `?stress=L` 负载倍率；SwiftShader = 真机上界）、`neg ship`（T5：vite 生产构建 + 首屏字节预算 + 构建产物冒烟 + 真机清单）、`games/`（用引擎做的游戏：`pnpm new` 脚手架，加游戏不改任何共享文件）、`docs/FITNESS.md`（T1–T7 适合度记录：由三游戏测试产出）。
- **人做资源的入口（B10）**：`generator: file` 的资产从 `raw/` 读源文件（`loadFile`），经抠底色 / 裁留白 / 缩放 / 减色（音频：重采样 / 掐静音 / 淡入淡出 / 归一）后走**同一条**探针 / 预算 / 清单 / 目检管线，另需 `license`（gen / check 的发布门禁）；`neg assets import` 把交付文件登记进 `raw/` + `forge.yaml`，`neg assets brief` 给人写交付合同。游戏代码只认 key：原型期生成 → 后期换人做资源，代码零改动。无头场景没有文件系统 → file 资产进 `skipped`（页面用占位符，再从 `assets/` 换入真文件）。
- **设计约束**：`defineConstraints(name, c => c('ticks_p50', {bot}).between(a,b))` → `neg validate` 逐条 pass/fail，并标记不可证伪规则（阈值超出 `maxTicks`）。
- **报告**：`reports/<demo>-<stamp>.simulate.{json,md}` / `.validate.md`；`latestReport` 按前缀取最新；测试必须用临时 root（硬规则 14）。

## 8. 路线图（批次即闸门）

| 批 | 内容 | demo |
|---|---|---|
| **B0 ✓** | 脚手架、三道防线、全部包、harness、覆盖率强制 | `00-smoke` |
| **B1 ✓** | core | `01-core` |
| **B2 ✓** | world + probe | `02-world` |
| **B3 ✓** | input（手势，时间基 = tick）/ screen（四种模式 + 安全区）/ ui（锚点布局、捕获与阻挡、控件状态机） | `03-input` `04-screen` `05-ui` |
| **B4 ✓** | spatial（SpatialHash / StaticGrid）/ collision（层掩码、AABB·圆流形、begin/stay/end、World.step 集成）/ physics（CharacterController2D 精确扫掠：土狼 / 缓冲 / 可变跳；TopDownController2D） | `06-collision` `07-physics` |
| **B5 ✓** | tilemap（Tiled 解析、贪心合并碰撞、瓦片动画、可见范围、TileLayer 组件）/ camera（跟随、钳位、世界↔屏幕、优先级；多相机合成属表现层未实现）/ tween（31 缓动、sequence/parallel、repeat/yoyo） | `08-tilemap` `09-camera` `10-tween` |
| **B6 ✓** | animation（Clip / Animator、帧边界容差、anim:end 一次）/ particles（SoA ParticleSim、预设、rate 累计器、隔离 rng 流、configOf 记忆化）/ render（Text 组件、buildFrame 剔除·排序·统计）；render-pixi 用 buildFrame 驱动、PIXI.Text、ParticleViews | `11-animation` `12-particles` `13-render` |
| **B7 ✓** | audio（BUSES / AudioSink / SilentAudio 日志 / audioSystem：手势解锁·音量·静音·计数进哈希）/ assets（validateManifest 6 类问题、PixelBuffer、makePlaceholder、sliceSheet、packAtlas、synthAudio·analyzeAudio·encodeWav、MemoryStorage·PrefixStorage）；platform `WebAudio` 桥（假上下文可测）；render-pixi `fromPixels` + `refresh()`；loadProject 现在用 content.ts 的 schema 校验数据 | `14-audio` `15-assets` |
| **B11 ✓** | 适合度门禁：`FrameTimes` / `Game.perf` / `PixiRenderer.nodeCount`、`demo.stress` 负载倍率（13-render ×8 ≈ 950 精灵、06-collision ×20、12-particles ×10）、`neg stress`（帧时间 + CDP 强制 GC 的 soak）、`neg ship`（vite build + 首屏字节 + 构建产物冒烟 + 真机清单）、`games/` 包 + `pnpm new` 脚手架 + games 闸门测试、CLI `--game/--games`、MCP `neg_stress/neg_ship`。压力测试抓到并修掉：每个圆一个 Graphics 几何体（200 球 30 fps → 共享纹理精灵 60 fps）、粒子每帧重建几何体（→ 精灵池）、vite 多页构建漏了 rollupOptions.input（生产产物只有 hub） |
| **B10 ✓** | 人做资源的入口：`generator: file` + `ForgeOptions.loadFile`（无头跳过）、像素整理 scalePixels / quantizePalette / keyColor / trimPixels、音频 trimSilence / fadeEdges、清单来源（source / src / author / license / labels）；core-api `importAsset`（raw/ + forge.yaml 保留注释）/ `writeAssetBrief`、license 政策；CLI `neg assets import|brief`；15-assets 的 bg 改为外部文件资产 |
| **B9 ✓** | 资产锻造：L0 PNG 编解码（零依赖 deflate / inflate、逐行滤波）、图像探针 / 预算 / 联系表 / 延续比对、波形图、音序合成（滑频 / 频率吸附无缝循环 / 混音 / 归一 / 低通 / 重采样）、WAV 解码、ForgeSpec → runForge / 清单 / diff；core-api `generateAssets / checkAssets`、`loadProject` 读 forge.ts；CLI `neg assets`、MCP `neg_assets`；`/asset` 技能。顺手修掉：bot 的松开被 isEmptyInput 吞掉、WebAudio 不重采样（快 2.18 倍） | `15-assets`（重做） |
| **B8 ✓** | `99-showcase` 太空射击（全部模块集成；UI 面板 / 碰撞 / 相机变焦 / 动画 / 粒子 / 音频 / 占位符 / 四份 yaml；壳里 tween 驱动震屏）；`design/constraints.ts` 区间来自 20 局报告；`docs/WORKFLOW.md`；6 个 skill（design / build / playtest / balance / review / ship）；loadProject 读取 content.ts schema 与 design/constraints.ts | `99-showcase` |

每批闸门：`pnpm check`（typecheck + lint + 测试 + 反证）、`neg probe --all`、`neg coverage` 100%、`neg screenshot --all` + `visual-diff`、有约束的 demo `neg simulate` + `validate` 全绿。

## 9. 记录在案的教训（变成规则）

| 教训 | 来源 | 规则 |
|---|---|---|
| 弱断言放过了完全不可见的岛 | ege | 视觉断言必须像素/节点级（`visual-diff` + `buildFrame.stats`） |
| 指标绿在"蹭墙扣血"的 bug 上 | ge | probe 必含 `collisionPairCount` 与事件计数；能问"是谁撞了谁" |
| 写了没被调用的 Critic | eg | 没被 demo 覆盖的导出不允许存在 |
| `@types/node` 经测试工程泄漏进 L0 | neg B0 反证 | 测试用独立 tsconfig，并以反证固定 |
| 测试产物让 validate 读到错误的最新报告 | ge | 测试写临时目录（硬规则 14） |
| tsx 加载的项目与工具层持有不同的引擎实例（组件注册表不共享） | neg B1 | demo.ts 必须导出 `components`，工具层创建 World 时显式注册 |
| 反射公式按谁是 a/b 翻转符号 → 法向分量 ×3，能量爆炸 | neg B4 | probe 必含能量 / 速度上界断言；`ball_bounce_energy` 抓到了它 |
| 控制器查询只覆盖当前包围盒 → 一步穿过薄墙；无阻挡时 skin 退让误判撞顶 | neg B4 | 查询范围 = 当前 ∪ 扫掠路径；只有真正阻挡才退让（均为精确解，不再二分） |
| ColliderSpec 是左上角矩形，实体 Position 却是中心 → 所有瓦片碰撞体偏移半格 | neg B5 | probe 的"阻挡探针"抓到；spawn 时 Position = (x + w/2, y + h/2) |
| 解析后的地图含 Map → 存档丢失动画；表现层与逻辑层各持一份 | neg B5 | animations 改为纯 Record；parseTiledMap 幂等，解析结果写回 data 共用 |
| sequence 在同一 tick 内接续会吞掉前者的 dt | neg B5 | 接续发生在前者的下一个 tick |
| 游戏系统再次分发指针时事件已被消费 | neg B3 | `uiSystem` 把本 tick 事件写入 `uiEvents(world)`，系统只消费不再分发 |
| 浮点累加让帧边界晚 1 tick（15 × 1/15 = 0.9999999） | neg B6 | 帧推进带 1e-9 容差；probe 断言"每次换帧恰在第 k tick"而不是"大致每 5 tick" |
| configOf 每次返回新对象 → 系统误判"配置变了"每 tick 重建 sim，粒子永远只有 1 个 | neg B6 | 派生配置按参数记忆化（同一对象 = 没变）；probe 断言发射数精确值 |
| Pixi v7 `BLEND_MODES.ADD = 1`，写成魔法数 2（MULTIPLY）→ 加色粒子在深色底上几乎不可见，而所有测试都绿 | neg B6 | 表现层用枚举不写魔法数；截图必须人眼看一次（教训 1 的再次体现） |
| 统计口径：texts 只数可见条目；probe 把"全部文字"当成期望 | neg B6 | 断言写清口径，并用 items 反算互证（stats.texts = items 里带 text 的数量） |
| 浏览器里 yaml 被 zod 拒绝（noise 的 freq 0），无头 probe 却全绿 —— loadProject 对 demo 不套 schema | neg B7 | loadProject 从 content.ts 取 schemas（与 vite 插件同一份）；坏数据在两侧同时炸 |
| 首帧用品红占位画过后纹理才上传（fromPixels 在 ready 之后）→ 视图缓存永远不换 | neg B7 | PixiRenderer.refresh() 显式重建；表现层"晚到的资源"必须配一次重建 |
| Float32 存储 0.8 → 0.8000000119，"peak ≤ 音量"差 1e-8 失败 | neg B7 | 断言带 Float32 容差（1e-6）；引擎承诺是"不削波"而不是"位相等" |
| 音频计数放私有键会让 restore 后哈希与首次运行不一致；sink 名放公开键会让浏览器与无头哈希不一致 | neg B7 | 逻辑状态（计数 / bgm / 解锁 / 设置）进公开键，表现信息（sink 对象 / sink 名）进私有键 |
| 覆盖率 100% 只证明"存在的导出都被用了"，不证明"计划里的都存在"：resolveUi→uiSystem、CameraSet 缺失、Text 挪模块、drawCallsBelow 没写 —— 全部静默通过 | neg V1 | 计划书变成合同 `docs/api.plan.json`：`neg coverage` 对计划缺项直接红；刻意改名写 renamed、取舍写 notes，不允许沉默偏差 |
| 截图工具只靠 isReady 超时间接发现错误：03-input 的 HUD 在第一步之前每帧抛异常、99-showcase 的壳在噪声 synth 没 rng 处中断（震屏 / 重开从未启动）—— 两张截图都"看起来正常" | neg V1 | `neg screenshot` 收集 pageerror / console.error / HTTP ≥ 400、统计色数与墨水比、检查 demo.screenshot.budget；不健康退出码 1 |
| validateConstraints 对不带 bot 的规则恒失败（找不到 bot 为 undefined 的序列） | neg V1 | 不带 bot = 对该指标的每个 bot 序列都必须成立；没有该指标的序列不参与 |
| UiRect 布局 = root 的 (ax, ay) 锚点 + (ox, oy)，与 Position 无关 → 控件全叠在 root 中心，脚本化点击落空 | neg V1 | ox/oy = 控件中心 − root 中心；每个有 UI 的 demo 必含一次脚本化点击 / 拖动 |
| 多相机：按主相机剔除后，画中画里的目标（主视图外）永远没有视图 | neg V3 | 多相机时剔除取所有相机可见集合的并集（不剔除）；非主相机各渲染进 RenderTexture |
| 用户："粒子显示之后不会消失"。ParticleViews 每帧 new Graphics 却忘了登记进 views 表 → 旧的永远留在场景里越叠越多。确定性截图每次只渲染一帧，永远只看到一层，visual-diff 0 像素 | neg V6 | 直播页面必须有真实浏览器的回归测试（human-input.test：子节点数有界、视图数 = 发射器数、暂停后归零）；"只渲染一帧"的截图不能证明多帧正确 |
| ParticleSim emit 自由游标 + 死亡 swap 压紧 → 游标扫过存活区把活粒子当空位覆盖而 count 不加 → 稳态粒子数随帧率震荡 / 下滑；constraints 区间 50–80 恰好盖住了下滑 | neg V6 | 稳态 = rate × 平均寿命，用精确断言（固定寿命 60 粒）而不是宽区间；修复时又引入 count 双自增（一半空槽）—— 同伴测试 emit 10 → count 10 抓到 |
| 玩家实体没有 Collider → 金币永远吃不到；probe 从未断言"收集"；用户试玩才发现 | neg V6 | 有"拾取 / 命中"的 demo 必含 pickup probe（放到目标上 → despawn + 计数 + 碰撞对） |
| 约束区间是"某个 maxTicks 下的终态 / 分位"，换 ticks 就失效（rotation_mean 在 600 tick = 20，18000 tick = 600） | neg V4 | `DemoDef.simulate` 固定每个 demo 的标准参数（ticks / runs / bots），constraints 的 note 写明依据；`neg simulate` 默认用它 |
| 粒子发射累计器放私有键：restore 后发射相位漂移 → 'particles' 随机流分叉，snapshot→restore→replay 哈希不一致 | neg B8 | 凡是消耗 rng 的相位必须是公开键（累计器进哈希）；表现态总数（粒子数）才放私有键 |
| demo.ts import 了 design/constraints.ts（依赖 core-api）→ 浏览器包炸 "Invalid or unexpected token" | neg B8 | 逻辑层只 import type core-api；约束文件由 loadProject 按约定路径读取 |
| 道具落在玩家头上 → 站桩 bot 70% 活满 5 分钟；dart 追踪 1.4/s → 所有 bot 20 s 内死 | neg B8 | 平衡闭环用三种 bot 的 ticks_p50 定位"太容易 / 太难"；调 yaml 不调区间（/balance 技能记录了两次迭代） |
| UiRect 用 ax/ay 锚点布局、与 Position 无关 → 控件全叠在 root 中心，脚本化点击落空 | neg B8 | ox/oy = 控件中心 − root 中心；probe 必含一次 UI 点击 / 拖动 |
| `isEmptyInput` 把"没有按住"（按钮 false / 轴 0）当成"空输入"，三处跑 bot 的循环据此跳过 setInput → bot 的松开被吞、按钮一直按住（15-assets clicker 600 tick 只响 1 次；07 jumper 变成满跳；14 drummer 鼓点只剩 1 次）；约束区间曾经是按这个 bug 的报告写的 | neg B9 | `isEmptyInput` = 没提供字段（给了就应用），`isIdleInput` = 没有按住；PartialInput 里 false / 0 是指令不是空；受影响的约束按修复后的报告重新推导（note 写明） |
| `WebAudio.load(key, samples)` 按 AudioContext 采样率 createBuffer，而 L0 合成默认 22050 → 音效快 2.18 倍，没人发现（指标只数播放次数） | neg B9 | `load(key, samples, sampleRate)` 不同就 `resampleAudio`；平台测试断言缓冲长度 |
| 波形图按列 min→max 画线：短音效每列只有 3 个样本，方波平台画成空心轮廓，AI 目检会误读 | neg B9 | 从中线向上下填充到 max / min（看图这一步真的用眼睛看过一遍） |
| synthMelody 先推进相位再取样 → 整段比 `sin(2πft)` 超前一个样本（吸附测试抓到） | neg B9 | 先取样再推进；频率吸附用哈希相等的精确断言而不是听感 |
| `demos/vite.config.ts` 没有 rollupOptions.input：dev 下 vite 顺手服务任何 html，生产构建却只打出 hub —— 17 个 demo 页从没进过产物，没人发现 | neg B11 | `neg ship` 做生产构建并在 Chromium 里加载**构建产物**；多页入口按目录自动枚举（demos / games 都是） |
| 每个 circle 视觉一个 Graphics（各自一份几何体）：200 个球在 SwiftShader 下 30 fps，而 950 个精灵 60 fps；L0 模拟只占 0.6 ms/tick —— 瓶颈在渲染，而截图门禁只看"画没画出来" | neg B11 | 圆 / 粒子都用共享圆形纹理的精灵（tint + 缩放）进同一个批次；`neg stress` 把帧时间变成门禁 |
| 粒子每帧 clear + drawCircle 重建几何体：CPU 工作（与 GPU 无关），30 个发射器就 30 ms/帧 | neg B11 | 精灵池只改 transform / tint；soak 的"场景树前半涨后半平"区分池填满与泄漏 |
| soak 内存：V8 的 usedJSHeapSize 不强制 GC 时波动 ±40%，把噪声当泄漏 | neg B11 | CDP `HeapProfiler.collectGarbage` 后取样取最小；预算 30% |

## 10. 与计划书的偏差（全部已声明，合同见 `docs/api.plan.json`）

| 计划书 | 实际 | 性质 |
|---|---|---|
| `ui.resolveUi(world)` | `uiSystem(root)`（pre：布局 + 分发 + 记录）+ `uiEvents(world)`（消费） | 改名（api.plan.json renamed） |
| `tilemap.tileRange` | `tileRangeOf` | 改名 |
| `camera.CameraSet` | V3 已实现：`CameraEntry / CameraSet / camerasOf / cameraSet`；多相机合成走 RenderTexture（不依赖 GL viewport/scissor） | 已对齐 |
| L0 `render.VisualSpec / VisualRegistry` | V2 已下沉到 L0；render-pixi 重导出 | 已对齐 |
| L0 `audio.AudioBridge` | V2：L0 权威定义 `AudioBridge`（原 AudioSink），platform 重导出并实现 | 已对齐 |
| `assets.StorageBridge` | V2：原 StorageLike 改名 | 已对齐 |
| world 内置 `Text / UiRect / TileLayer` | V2 改为 `defineBuiltin`（仍定义在各自模块并导出） | 已对齐 |
| `FrameStats{visible culled texts sprites}` | `total/visible/culled/world/screen/texts`，无单独 sprites（L0 不知道 spec 类型） | 取舍（notes） |
| 视图 `text.ts`、tiles 用 `ParticleContainer` | text 并入 renderer.ts；tiles 用 Sprite（百级瓦片无差别，千级再换） | 取舍（notes） |
| 13-render "draw call 预算（Pixi 实测）"、probe `drawCallsBelow / visibleAtLeast` | V1：`demo.screenshot.budget{maxBatches}` 由 `neg screenshot` 实测执行；probe 侧 `visibleAtLeast / visibleBelow / frameStats`（无头代理） | 已对齐（drawCallsBelow 由预算替代） |
| 99 验收 `hits_mean(dodge) < hits_mean(random)` | 改用 ticks_p50 / score_mean / *_rate：3 命即死时 hits 对三种 bot 都是 ≈3，分不出技能（constraints note 写明） | 取舍 |
| §5 "有 bot 时必带 constraints" | V4：17 个 demo 全部有 `design/constraints.ts`，区间来自 `demo.simulate` 标准参数的报告 | 已对齐 |
| `Camera{x y zoom w h viewport priority mask minX maxX…}`、存于 `world.cameras` | 字段为 `vx/vy/vw/vh`（归一化视口）+ `bounds{x,y,w,h}`，无 mask；存储 = Camera 组件实体（进哈希 / 快照） | 取舍（notes） |
| `UiRect{… anchor …}` | 没有 anchor：ax/ay（0..1）+ ox/oy 更一般 | 取舍（notes） |
| `InputManager.state`、`ParticleSim.maxParticles`、`TextureStore 接 atlas` | V5：state 即 current（命名）；maxParticles 已改名；`TextureStore.fromAtlas` 已实现（15-assets：打包 → 合成图集像素 → 一次上传 → 子纹理） | 已对齐 |
| 13-render "合批 / 断批"、15-assets "清单加载进度" | 合批只以 Pixi 实测批次预算（maxBatches）体现，没有"断批"演示；15-assets 显示问题数而非加载进度 | 取舍 |

## 11. 已知风险

PixiJS `Text` 依赖 canvas 栅格化（微信需 weapp-adapter）；多相机需 GL viewport/scissor（SwiftShader 下可能回退 RenderTexture）；跨运行时哈希不保证；Playwright Chromium 用缓存回退 + `NEG_CHROMIUM_PATH`；tween/粒子不进哈希（流隔离，文档写明）；PNG 解码只支持 8 位 RGBA / RGB 非隔行（调色板型 / 16 位 PNG 抛错，用外部工具转），deflate 只用定长哈夫曼（压缩比低于 zlib 约 10–20%，换取 L0 零依赖）；`neg stress` 的帧时间是 SwiftShader（软件渲染）下的上界 —— 真机 60 fps 只能由 `neg ship` 的真机清单人工确认；构建产物与无头的哈希在跨运行时（Node ↔ Chromium）可能差 1 ulp（17 个 demo 里 3 个不同：01-core / 06-collision / 15-assets），不算失败；forge 产物是文件，改生成器 / seed 后必须重新 gen 并提交（`neg assets check` 门禁）。
