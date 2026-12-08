# neg 架构设计文档

版本 1.4 · 状态：B0–B11 完成 + 计划符合性对齐（V1–V5）+ 真人试玩修复（V6）+ 三游戏适合度测试（T3）+ 摩擦清零（T6）+ 外部评审修复（R1）· 未证明：T7（真机 / 真人） · 本文是权威蓝图；实现细节以 `docs/ENGINE_API.md` 为准，本文记录"为什么这样设计"。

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
demos/<id>/            L0 逻辑（demo/bots/probes/view/content/test）+ web/*.ts（DOM）；games/<name>/ 与仓库外项目（neg init）同一条线
packages/tools         L4  neg CLI · MCP server · screenshot(Playwright) · visual-diff(pixelmatch) · dev · lint/neg-eslint.mjs（规则本体，仓库外共用）
packages/core-api      L4  loadProject(tsx) · runHeadless · replay · bots · probes · simulate · constraints · coverage
packages/platform      L3  Platform 接口 · WebPlatform · FixedStepLoop · startGame
packages/shell         L3.5 浏览器壳 @neg/shell：mountDemo / mountGame（canvas + 验收指南 + HUD + API 面板 + window.__neg + 热重载）+ style.css
packages/content       L2  YAML → zod → 数据表 · negContent vite 插件（热重载）
packages/render-pixi   L1  Renderer 接口的 PixiJS v7 实现（形状/精灵/文字；插值；屏幕空间层）
packages/engine        L0  零依赖：core · input · world · probe ·（后续 collision physics tilemap camera tween animation particles render audio assets）
```

依赖只能向下。**三道防线**（`pnpm verify:layering` 84 项反证，每一类违规都必须"失败得正确"）。**诚实边界：防顺手，不防蓄意绕过** —— 前两道认的是写法（字面拼写 + 已知的间接写法），字符串拼接出来的动态访问只能靠第 3.5 层（测试进程里的运行时陷阱）与 review：

1. **tsconfig**：L0 工程 `lib: [ES2022]`（无 dom）、`types: []`、独立 `tsconfig.test.json`（测试不能用同一个 project —— `@types/node` 会泄漏进 src，这条是反证跑出来的）。效果：`document/window/fetch/console/process/Buffer/setTimeout/performance/node:fs/@neg/platform` 在 L0 全是"不存在的名字"。
2. **eslint**：`no-restricted-properties`（`Math.random/Date.now/performance.now`，tsconfig 挡不住）+ `no-restricted-globals`（DOM/定时器；L0 另禁 `globalThis/eval/Function/Promise/Reflect/Proxy`）+ `no-restricted-syntax`（模拟层禁任何 `.random/.now/.getTime`、`new Date()`、`async/await`、动态 `import()`）+ `no-eval/no-new-func` + `no-restricted-imports`（engine 禁一切 `@neg/*`；逻辑层禁表现层**值**导入；demo / 游戏逻辑层另禁值导入 `@neg/core-api`，`allowTypeImports`）。表现层/平台层可用 DOM 但仍禁字面的非确定性 —— 合法破例必须 `eslint-disable-next-line` 并写理由。间接写法这一层是外部评审补的：此前 `globalThis.Math.random()`、`const M = Math; M.random()`、`new Date().getTime()`、`(0, Date).now()`、`eval`、`async` 在 eslint 与 tsc 双双放行，而文档写着"不依赖纪律"。
3. **反证**：`tools/verify-layering.mjs` 用 TypeScript 编译器 API 在**内存**里放虚拟探针（不往源码树写文件），只看探针文件的 diagnostics；ESLint 用 `lintText` 对字符串断言。还包含"应通过"用例，诚实记录每层的边界（类型层对间接写法一律放行，也列在里面）。
3.5. **运行时陷阱**：`tools/l0-trap.mjs` 挂在 vitest 的 l0 工程上（engine / content / core-api 的测试 + 全部 demo / 游戏的测试）—— 测试进程里 `Math.random()` / `Date.now()` / 无参 `new Date()` 只要是从模拟层源码调进来的（按调用栈归属），用例失败并指出文件。它兜住的是"真的被执行到"的写法（包括 lint 拦不住的拼接式动态访问）；没被测到的路径仍然只能靠 review。
3.6. **变异测试**（`pnpm verify:mutation`，CI 每晚）：前几道防线证明的是"违规会失败"；变异测试证明的是"测试会红"—— 对 collision / physics / rng / hash 的每个算符 / 边界 / 常数制造变异，两层测试（engine 单元 → demo probe）至少一层必须抓住，幸存者要登记理由（`docs/mutation-baseline.json`，id = 行:列:原文→变异：同一行同一个记号出现多次也唯一）。它衡量的是测试的强度，不是代码的风格。日常是增量的：每个变异的裁决缓存在 `reports/mutation/cache.json`（目标源码哈希 + 上下文哈希 + 对它跑过且全绿的测试文件哈希）—— 源码和测试都没变直接沿用；只改了测试就只对新 / 改过的文件重跑幸存者（源码没变，没改过的文件结论不会变）；源码或上下文变了才完整跑（`--full`；CI 的干净 checkout 自然是完整跑，按目标分 job）。读幸存者就是在读测试缺口：第二轮补边界测试时抓到两处扫掠的真实 bug（见 §8 T10）。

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
- 一个 demo 既是**浏览器页**（`@neg/shell` 的 `mountDemo`：WebPlatform + PixiRenderer + startGame + HUD + "API 覆盖"面板 + `window.__neg` 调试句柄 —— demos / games / 仓库外项目同一份，`neg screenshot / stress / ship` 依赖的页面契约只在这里实现），也是**无头场景**（`neg probe` / `neg run` / `neg inspect` / `neg simulate`），还有**截图基线**（`neg visual-diff`）。
- **覆盖率强制**（`@neg/core-api/coverage.ts`）：TS 编译器 API 枚举每个 barrel 的导出（展开 `export *`，区分 value/type）→ 扫描 demo 全部源码的标识符（类型位置的引用也算；属性访问只认 `import * as M from '@neg/...'`）→ 任一导出未被触及即 `ok=false`、退出码 1。同一份数据写进 `demos/<id>/api.json` 供页面面板使用，`demos/_shared/coverage.test.ts` 让它成为 vitest 闸门。
- 没被 demo 认领的模块必须出现在 `demos/coverage.ignore.json`（带 `reason` + `until`，过期即失败）。**没有 demo 的模块不允许合入。**
- probe（`@neg/engine/probe`）：`defineProbe({ id, ticks, inputs, setup, expect })`，脚本化输入（key/pointer 按 tick；方向键同时驱动轴，与平台键盘映射一致），`AssertTools`（eq/near/gt/between/hashEquals/noErrors/eventCount/collisionPairCount）。`runProbeTwice` 是确定性回归。

## 6.5 页面自证（验收指南）

每个 demo 页面右侧有「验收指南」面板：**应看到**（人对照，可勾选、记在 localStorage）、**试一试**（做什么 → 应发生什么）、**功能验收**（一键在页面里跑 `demo.probes`，与 `neg probe` 同一份 L0 代码：每个 probe 两次哈希一致 + 逐条断言）。来自 `demo.guide`（`gen-demo` 脚手架自带，`guide.test.ts` 门禁）。看页面的人不读 README 也能判断显示与功能是否正常。

## 7. 工具层

- **CLI `neg`**：list / run / inspect / replay / probe / simulate / validate / coverage / screenshot / visual-diff / assets / dev。所有输出单行 JSON；出错 stderr `{error}` 退出 1。
- **MCP `neg_*`**：Claude Code 原生调用。`neg_session_*` 维持活 World：open → input → step → inspect → snapshot → step → restore = 文本化调试器。`neg_screenshot` 直接返回 PNG；`neg_assets` 返回资产摘要 + 联系表 / 波形图。`neg_docs` 读 `docs/ENGINE_API.md` 的 `## ` 章节。
- **资产锻造（B9）**：`data/forge.yaml`（生成器 + 参数 + seed + 预算）→ `neg assets gen`（core-api `generateAssets`：runForge → 延续门禁 → 落盘 PNG / WAV / manifest.json，目检图到 `reports/assets/`）；`neg assets check`（`checkAssets`：文件 ↔ 清单 ↔ 生成器）。生成器是 L0 代码（内置 placeholder / frames / tileset 与 ege 配方音效；项目在 `forge.ts` 里扩展）。有问题一个文件都不写。
- **适合度门禁（B11）**：`neg stress`（T4，量两样互不相同的东西：**每帧成本** = `Game.work()`，主线程上固定步进 + 同步 + `gl.finish()` 等软件光栅化做完，这是引擎 / 游戏能负责的数字、门禁看它；**帧节奏** = rAF 间隔，由浏览器合成器节流，先量同一浏览器里空画布的**环境基线**再比较，只要求不超过基线的 2 倍；另有掉帧 / 卡顿计数与 soak）、`neg ship`（T5：vite 生产构建 + 首屏字节预算 + 构建产物冒烟 + 真机清单）、`games/`（用引擎做的游戏：`pnpm new` 脚手架，加游戏不改任何共享文件；每个游戏的 FRICTION.md 是引擎的真实分数）、`docs/FITNESS.md`（T1–T7 适合度记录 + 摩擦 → 修复表）。
- **人做资源的入口（B10）**：`generator: file` 的资产从 `raw/` 读源文件（`loadFile`），经抠底色 / 裁留白 / 缩放 / 减色（音频：重采样 / 掐静音 / 淡入淡出 / 归一）后走**同一条**探针 / 预算 / 清单 / 目检管线，另需 `license`（gen / check 的发布门禁）；`neg assets import` 把交付文件登记进 `raw/` + `forge.yaml`，`neg assets brief` 给人写交付合同。游戏代码只认 key：原型期生成 → 后期换人做资源，代码零改动。无头场景没有文件系统 → file 资产进 `skipped`（页面用占位符，再从 `assets/` 换入真文件）。
- **设计约束**：`defineConstraints(name, c => c('ticks_p50', {bot}).between(a,b))` → `neg validate` 逐条 pass/fail，并标记不可证伪规则（阈值超出 `maxTicks`）。**裁决是要提交的文件**：`neg validate --write-gate` 写 `design/validate.json`（每条规则当时的实际值 + 约束指纹 + 数值指纹 + 每个 bot 前 2 局的终局哈希），vitest 断言它是 pass 且与"现在"一致 —— 改区间 / 改 note / 改 yaml / 改逻辑都要重跑 simulate + validate，区间的改动连同当时的实际值一起进 git 历史（此前通过与否只写进被 gitignore 的 reports/，测试从不看）。
- **报告**：`reports/<demo>-<stamp>.simulate.{json,md}` / `.validate.md`；`latestReport` 按前缀取最新；测试必须用临时 root（硬规则 14）。
- **仓库外项目（T8）**：`neg init <dir> "<标题>"` 用 `pnpm new` 同一套模板生成一个独立 pnpm 项目：`package.json`（引擎包 `link:` 指回仓库、其余依赖钉成引擎正在用的版本、`neg` bin 来自 `@neg/tools`、`pnpm check` 一条龙）、`vite.config.ts`（单页；`server.fs.allow` 放行引擎目录 —— 链接的包真实路径在项目之外）、tsconfig ×3（与仓库同一份 base）、`vitest.config.ts`（`@neg/*` external）、`eslint.config.js`（规则本体 `@neg/tools/lint`，与仓库的 `eslint.config.js` 同一份）、闸门对账测试。CLI 侧一切项目都归一到 `ProjectRef`（`packages/tools/src/project.ts`：vite 根 / 页面 / 报告目录）—— `--project <dir>` 贯通 screenshot / visual-diff / stress / ship / dev / simulate / validate；仓库内 `demos|games/<id>` 目录按多页项目处理，其他目录按外部项目（vite 根 = 目录本身、页面 `index.html`、报告落 `<dir>/reports`）。端到端测试 `packages/tools/test/external.test.ts` 每次都在临时目录里真跑：init → install → typecheck / lint（含 DOM / 墙钟反证）→ validate / test（含放宽区间即红）→ probe / screenshot / ship（含无头哈希对账）。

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
| **B11 ✓** | 适合度门禁：`FrameTimes` / `Game.perf`（帧节奏）/ `Game.work`（每帧成本）/ `Platform.now` / `PixiRenderer.nodeCount`、`demo.stress` 负载倍率（13-render ×8 ≈ 950 精灵、06-collision ×20、12-particles ×10）、`neg stress`（成本 + 环境基线 + CDP 强制 GC 的 soak；`stressProblems` 纯函数可单测）、`neg ship`（vite build + 首屏字节 + 构建产物冒烟 + 真机清单）、`games/` 包 + `pnpm new` 脚手架 + games 闸门测试、CLI `--game/--games`、MCP `neg_stress/neg_ship`。压力测试抓到并修掉：每个圆一个 Graphics 几何体（→ 共享纹理精灵）、粒子每帧重建几何体（→ 精灵池）、瓦片层每帧重画 Graphics（→ 精灵池）、文字一变就销毁重建 PIXI.Text（→ 原地改 text）、vite 多页构建漏了 rollupOptions.input（生产产物只有 hub） |
| **T3 ✓** | 三游戏适合度测试（`docs/FITNESS.md`）：lights-out（解谜）/ swarm-arena（竞技场射击）/ climb-peak（平台跳跃）各在一个无先验上下文的会话里按工作流做出，**做游戏期间引擎源码改动 0 次**，别扭全部记进各自 FRICTION.md（14 + 19 + 14 条）。按记录修进引擎：restore 别名、快速点击丢 tap、热重载串台、精灵 w/h 被忽略、`-0` 哈希、控制器回填（`CharacterController2D.state/restore`）、`uiSystem((world) => root)`、probe `inputs` 函数、`ShellOptions.settle`、stress 看成本不看节奏 |
| **T6 ✓** | 摩擦清零（按三个游戏的 FRICTION）：输入层 `InputState.mouse`（悬停位置，L0）；`Visual.tint / alpha`（逐实体着色 / 透明度）；视图复用（切 `Visual.key` 换纹理、矩形原地重画、`PixiRenderer.rebuilds` 观测点）；`TileLayer` 贴图（`tileset.image` → 子纹理；climb-peak 从 ~670 个精灵实体换回 1 个实体）；3×5 像素字模 + `bitmapText` 视图（不依赖系统字体）；`Emitter.config` 逐字段覆盖预设；`TweenManager.snapshot / restore`；`simulate.metrics` 白名单（swarm-arena 180+ 列 → 56）；`ShellOptions.onFrame`；`negContent` 接管有 schema 的 JSON；forge 的图片 / 音效分命名空间；games 闸门的 guide 走 `loadProject` |
| **T11 ✓** | 中文字模 / 跨存档 tween / 画布适配：`BitmapFont`（像素字模 rows 或 BMFont 图集 atlas，`parseFontFile` 读 data/fonts.yaml，`@neg/content` 的 `FontFile` schema 让它进编译期校验 + 热重载）；`neg font bake`（无头 Chromium 把系统字体栅格化 → 阈值化成字模；空字形即红）与 `neg font import`（.fnt 度量 → 图集字体，页图片走 raw/ + forge.yaml 的 file 资产）；render-pixi 的 `BitmapTextView` 支持多字体（像素字模 → canvas 纹理；图集 → TextureStore 子矩形 + 笔尖偏移，图集设最近邻），`PixiRenderer({ fonts })`；tween 加纯函数轨道 `sampleTween / tweenFinished`（与 Tween 共用 traverse，节奏逐位一致）；壳 `fit`（down / both / off，ResizeObserver + resize + orientationchange 重算），Pixi autoDensity 关掉（它会把画布 CSS 尺寸写死）；截图视口改成桌面布局宽度（画布不缩放，基线不变）。取舍：字模是像素数据不是矢量（12×12 的中文只求可读）；atlas 字体没有可数的像素，`fontTextPixels` 对它抛错 |
| **T10 ✓** | CI + 变异测试：`.github/workflows/ci.yml`（pnpm check 严格门禁 + CLI 闸门；visual-diff 用 Linux 自己的基线；每晚变异测试按目标分 job）；`tools/mutate.mjs` 用 TS 编译器枚举 collision / physics / rng / hash 的变异点（算符 / 边界比较 / 等式 / 逻辑连接 / 布尔 / 数字 +1，共 887 个），逐个写入源码 → engine 单元测试（源码直跑）→ 没抓住就快速重建 dist 跑认领它的 demo / 游戏 probe → 两层都没抓住即幸存者，对照 `docs/mutation-baseline.json`（新幸存者退出 1）。默认增量：裁决按"源码哈希 + 上下文哈希 + 跑过且全绿的测试文件哈希"缓存在 `reports/mutation/cache.json`，没改源码 / 测试秒级、补了测试只对新文件重跑幸存者、改了源码才完整跑。两轮结果：73.4% → 84.2%（747 / 887），基线 140 条全部归类（等价 87 / 退化输入 24 / 查询余量 21 / 默认值 5 / 容差 3），边界比较与未归类清零。第二轮逐条读幸存者时抓到两个真实 bug：扫掠只要候选里有障碍就减 skin 并 hittingWall（没碰到就算撞）；俯视控制器向左 / 向上时半径加在错误一侧（距离大 2r，之前被前者掩盖）——都是"测试没踩到的边界" |
| **T9 ✓** | 物理四件套：单向平台（`Collider.oneWay` + `CharacterController2D.dropThrough`，`CharacterState.drop` 进哈希）、移动平台（`MovingPlatform` 组件：绝对坐标路径 + pingpong / loop + 端点停留，`platformSystem` 在 pre 阶段推进并带走乘坐者，`platformUnder` 给起跳继承速度；状态全在组件里 → 快照 / 回滚不需要回填对象）、触发区（`Collider.sensor`：只发事件，传感器之间不配对，`querySolids` 不含 / 新增 `queryColliders`）、射线（`raycast / raycastAll`，slab + 二次方程原语 `rayAabb / rayCircle`）。07-physics / 06-collision 各加 probe，引擎测试 5 个。设计取舍：乘坐者直接平移（不解析被挤进墙），俯视控制器无视单向平台，单向平台照常参与碰撞事件 |
| **T8 ✓** | 仓库外可用：壳进 `@neg/shell` 包（页面契约单实现；样式从包引）；`neg init` 外部脚手架（独立 package.json / vite / tsconfig / vitest / eslint，纪律随脚手架带出去，依赖钉版本 + `link:`）；`ProjectRef` 把浏览器侧命令（screenshot / visual-diff / stress / ship / dev）与报告路径统一到任意目录（`--project <dir>`）；eslint 规则本体抽成 `packages/tools/lint/neg-eslint.mjs`（仓库 + 外部同一份，反证 81 → 84）；端到端测试 external.test.ts。踩到的坑：pnpm 12 对被忽略的构建脚本直接报错（外部项目要 `pnpm-workspace.yaml` 的 `allowBuilds`）、两份 vite 类型（项目的与 `@neg/content` 解析到的引擎那份）在 TS 看来是两个声明（显式转一次）、离线 install 依赖 registry 元数据缓存（先离线再在线）、tsc / eslint 的报错在 stdout（反证要拼 stdout） |
| **R1 ✓ 外部评审修复** | 一次独立评审（另一个 AI）指出的问题逐条核实后修：分层防线补间接写法（eslint 13 个新反证 + L0 测试的运行时陷阱 `tools/l0-trap.mjs`，vitest 拆成 l0 / platform / web 三个 project）与 demo 层值导入 `@neg/core-api` 的禁令；平衡闭环成为闸门（`design/validate.json` + 指纹 + 前 2 局哈希对账，21 个项目的裁决已提交）；`PixiRenderer.resize()` 同步视口尺寸；PNG 解码的尺寸与 inflate 输出上限；`queryRaw` 超过 4 个组件报错；组件写入时校验 JSON 可往返；`NEG_STRICT_GATES=1` 下缺依赖的测试套件失败而不是跳过；文档漂移 |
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
| 每个 circle 视觉一个 Graphics（各自一份几何体）：200 个球在 SwiftShader 下 30 fps，而 950 个精灵 60 fps（当天的帧节奏对比 —— 后来门禁改看每帧成本，见下方 climb-peak 一行）；L0 模拟只占 0.6 ms/tick —— 瓶颈在渲染，而截图门禁只看"画没画出来" | neg B11 | 圆 / 粒子都用共享圆形纹理的精灵（tint + 缩放）进同一个批次；`neg stress` 把每帧成本变成门禁 |
| 粒子每帧 clear + drawCircle 重建几何体：CPU 工作（与 GPU 无关），30 个发射器就 30 ms/帧 | neg B11 | 精灵池只改 transform / tint；soak 的"场景树前半涨后半平"区分池填满与泄漏 |
| soak 内存：V8 的 usedJSHeapSize 不强制 GC 时波动 ±40%，把噪声当泄漏 | neg B11 | CDP `HeapProfiler.collectGarbage` 后取样取最小；预算 30% |
| `World.restore()` 用 `new Map(entries)` 重建组件存储不克隆 → 活对象就是快照里的对象，同一快照 restore 第二次拿到被污染的状态（分支调试 / MCP 会话调试器只对第一条分支正确）；所有 probe 都只 restore 一次，从没暴露 | T3 lights-out | restore 时逐条 `clonePlain`；回归测试：同一快照两次 restore 哈希一致 + 快照数据不被活对象污染 |
| `dispatchUi` 对一帧内 down+up 的快速点击只发 `ui:down` 并把已抬起的指针写进 capture，下一 tick 静默丢弃 → 永远没有 up / tap，ButtonState 卡住（真人极快点一下 = 按钮没反应） | T3 lights-out | 快速点击同 tick 连发 down → up → tap；回归测试（events 与 ButtonState） |
| 共用 dev server 的 `neg:content` 热重载没有项目标识 → 别的 demo / 游戏改 yaml 会把它的 tuning 灌进本页并崩（`neg stress` 随机红） | T3 lights-out | payload 带 `project`（相对 vite root 的第一段），壳只应用自己的 |
| `VisualSpec.sprite.w/h` 被 sync 的 `scale.set(Visual.scale)` 覆盖 → 精灵永远 = 纹理尺寸（13-render 的 orb 写着 14×14 其实画 16×16） | T3 lights-out | 视图带 baseScale = 规格 ÷ 纹理（circle 已如此）；直播回归测试断言 scale |
| 首帧必是品红占位（纹理在 ready 之后才上传）；probe inputs 静态；uiSystem root 不能来自数据；bgm 的 bpm 不整除循环就截断 | T3 lights-out | `beforeFirstRender` 钩子；inputs 可为函数；`uiSystem(root | (world) => root)`；bpm 吸附到每和弦整数拍 |
| `neg stress` 只看 rAF 节奏：页面 30 fps、主线程 75% 空闲，把渲染器当嫌疑查了半天（瓦片 / HUD 哈希 / 文字都修了一遍，节奏不变）。真相是**无头 Chromium 的软件合成路径本身 > 16.7 ms** —— 同一浏览器里一张只 `fillRect` 的 2D 画布也是 33.3 ms，同一台机器早些时候是 16.7 ms（随机器状态变）；预算 34 ms 只是把环境底噪写成了"通过" | T3 climb-peak / swarm-arena | 门禁看**每帧成本**（`Game.work()` + `gl.finish()` 含软件光栅化：p50 ≤ 8 / p95 ≤ 17 ms）；节奏先量环境基线（`measureFloor`），只要求不超过基线 2 倍；文档不再把软件渲染的帧率当成证据 |
| `stableStringify` 区分 `-0` 与 `0`，快照 / 存档却走 JSON → 组件里出现 `Math.round(-0.4)` 这种 `-0`，restore 后哈希对不上（金币浮动正是）；游戏只能到处写 `+ 0` | T3 climb-peak | 哈希域 = JSON 可往返的纯数据：`-0` 当 `0`；回归测试 snapshot / save 往返 |
| 控制器对象不在快照里，游戏按规则把状态镜像进 `CharacterState`，却没有 API 写回 → 回滚后回放不一致，只能 cast 写私有字段；`mirror()` 还把计时器四舍五入到 1e-6（回填会在窗口边缘差一个 tick） | T3 climb-peak | `CharacterController2D.state()`（逐位一致）+ `restore()`（从镜像回填）；`world.restore()` 之后调它 |
| 精灵的画法尺寸走了 rect 的回退链（spec → UiRect → **Collider** → 默认）：带 32×32 碰撞盒、没写 w/h 的 16×16 装饰星被画成 2 倍大 | T3 收尾回归 | 精灵尺寸只认 `spec.w/h` 与控件矩形（UiRect），没写 = 纹理原尺寸；Collider 只用于 rect 的调试画法；直播回归测试断言 baseScale |
| 文字一变就销毁并重建 PIXI.Text（重建键含文字内容）：HUD 的 TIME / 分数每 tick / 每秒变一次就是一次 canvas 栅格化 + 纹理上传 + GC | T3 swarm-arena / climb-peak | 重建键不含文字，内容变了原地改 `Text.text`；回归测试断言显示对象是同一实例 |
| 截图工具看到 `isReady` 就拍，而页面在 `ready.then` 里异步 fetch 文件换入纹理 —— 机器快时拍到占位符、慢时拍到美术稿（15-assets 基线一天一个样） | B11 收尾 | `ShellOptions.settle`：`isReady` 等页面的异步部分做完（截图 / 压力测试从这一刻开始观测） |
| FRICTION.md / README 留到最后写，会话因 API 用量中断 → 全丢，只能按源码注释重建；探针 / 约束里的数字停在架构变化之前（资产数 14→15、实体数 136→737）没人更新 | T3 climb-peak | `/build`：每遇到一条摩擦**立刻**追加到 FRICTION.md，README 在第一次可玩时就写；架构变化（渲染方式 / 资产数）之后重跑 probe + simulate 并更新注释里的数字 |
| vitest 报 "Timeout calling onTaskUpdate"：271/271 全绿却退出码 1。曾以为是 Chromium 太多（maxWorkers 6 → 3 → 2 都还在）；真凶是测试里的 `spawnSync` / `execFileSync`（跑一次 CLI 34–60 s）把 worker 的事件循环卡住，RPC 回执收不到 | B11 收尾 | 测试里跑子进程一律异步 `execFile`；重量级浏览器测试各起一套 vite + Chromium → `maxWorkers: 2`；两个来源都写在 vitest.config 的注释里 |
| 瓦片视图的精灵池没有登记进视图表（`this.views.set` 漏了）：每次 sync 新建一个容器 + 几百个精灵挂上去、旧的永远留着 —— 单帧截图与 visual-diff 都看不出来，08-tilemap 一直"全绿" | T6 TileLayer 贴图 | 直播回归断言 `layers = 1` 且连渲染三帧 `nodeCount` 不增长；新建视图的容器必须进表（与粒子视图 V6 的教训同一条） |
| 给 `.json` 模块在 transform 里直接返回 `export default …`：vite 内置的 vite:json 还会再 `JSON.parse` 一遍代码（报 "Unexpected token 'e'"）；改成虚拟模块后 id 里只要还带 `.json` / `.json?import` 它照样处理 | T6 content | 有 schema 的 JSON 改写成不以 .json 结尾的虚拟模块 id，在 `load` 里读文件 + 校验；单测同时断言 resolveId / load / 热重载 |
| JSDoc 里写 `data/**/*.json`：`*/` 提前结束注释，整个文件变成语法错误 | T6 content | 注释里不要出现 `*/`（glob 写成"目录下的 JSON"） |
| `TileLayer` 的重绘键不含"贴图可用"状态：纹理在首帧之后才上传时，相机不移动就永远是纯色 | T6 TileLayer 贴图 | 键里带贴图可用性；`PixiRenderer.refresh()` 同时让瓦片层重新布局 |
| "确定性不依赖纪律"是夸大：三道防线只认字面拼写，`globalThis.Math.random()`、`const M = Math; M.random()`、`new Date().getTime()`、`(0, Date).now()`、`eval`、`async` 在 eslint 与 tsc 双双放行（8 个探针实测）；demo.ts 值导入 core-api 也不拦 | 外部评审 | L0 加间接写法的规则（`globalThis` / `eval` / `Function` / `Promise` / `Reflect` 进 restricted-globals；任何 `.random/.now/.getTime`、`new Date()`、`async/await`、动态 `import()` 进 no-restricted-syntax；`no-eval/no-new-func`），每个规则进 verify-layering 反证（56 → 81 项）；l0 测试进程挂运行时陷阱（按调用栈归属）；demo / 游戏逻辑层禁值导入 core-api（design/ 除外）。措辞改成"防顺手，不防蓄意绕过" |
| 平衡闭环不是闸门：`constraints.test.ts` 与 `games.test.ts` 只断言"指标存在"，从不看 `r.ok`；裁决只写进被 gitignore 的 reports/；`unfalsifiable` 只查 `ticks_*`。"重新推导区间"与"放宽到通过"在机制上无法区分 | 外部评审 | 裁决写成可提交的 `design/validate.json`，测试对账 pass / 约束指纹 / 数值指纹 / 前 2 局终局哈希（放宽一个区间不重跑 → 实测立刻红） |
| 手写 PNG 解码没有上限：IHDR 的 w / h 是任意 32 位数（一个头就能申请 17 GB），inflate 的输出无限翻倍（解压炸弹）；文件来自外部交付，页面里也解码 | 外部评审 | 尺寸一读完头部就判（单边 4096、共 1677 万像素）；像素数据的 inflate 输出不得多于 IHDR 推出的长度；通用 `inflateZlib` 有绝对上限 |
| 组件写入不校验：clonePlain 是 JSON 往返，NaN / Infinity / 函数 / 类实例进组件后快照静默失真、restore 后哈希对不上（`-0` 是同一类问题的第一个） | 外部评审 | `spawn / add / spawnFrom` 经过的 `put()` 校验 JSON 可往返并指出位置；哈希不替原地改写圆谎（NaN → null 的差异会被发现） |
| 静默跳过：7 处 `skipIf` 让 CLI / MCP / stress / ship 在缺 Playwright / dist 的机器上"绿着不测" | 外部评审 | `gate()`：默认跳过，`NEG_STRICT_GATES=1` 下缺依赖直接失败并说明缺什么 |
| 半成品与静默丢弃：`PixiRenderer.resize()` 只改画布（剔除 / 相机 / 瓦片继续用旧尺寸，没有调用方与测试）；`queryRaw` 超过 4 个组件时丢掉第 5 个 | 外部评审 | resize 同步视口尺寸 + 浏览器回归；queryRaw 超过 4 个直接抛错 |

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

PixiJS `Text` 依赖 canvas 栅格化（微信需 weapp-adapter）；多相机需 GL viewport/scissor（SwiftShader 下可能回退 RenderTexture）；跨运行时哈希不保证；Playwright Chromium 用缓存回退 + `NEG_CHROMIUM_PATH`；tween/粒子不进哈希（流隔离，文档写明）；PNG 解码只支持 8 位 RGBA / RGB 非隔行（调色板型 / 16 位 PNG 抛错，用外部工具转），deflate 只用定长哈夫曼（压缩比低于 zlib 约 10–20%，换取 L0 零依赖）；`neg stress` 的每帧成本是 SwiftShader（软件光栅化）下的上界，帧节奏在无头软件合成下连空画布都只有 30 fps —— 真机 60 fps 只能由 `neg ship` 的真机清单人工确认；构建产物与无头的哈希在跨运行时（Node ↔ Chromium）可能差 1 ulp（17 个 demo 里 3 个不同：01-core / 06-collision / 15-assets），不算失败；forge 产物是文件，改生成器 / seed 后必须重新 gen 并提交（`neg assets check` 门禁）。

三游戏适合度测试留下的能力缺口已在 T6 清掉，外部评审指出的洞已在 R1 修，中文字模 / 跨存档 tween / 画布 CSS 适配在 T11（上表）。仍然**没有**的：中文字模是像素数据（12×12 只求可读，字号一大就糙；BMFont 只认 text 格式、多页只用第一页）；tween 的纯函数轨道（`sampleTween`）跨存档，但 `TweenManager` 实例快照仍只在同一实例内有意义；壳的 `fit` 只缩放 CSS 尺寸，渲染分辨率固定为 viewSize，横竖屏切换不会重排游戏画面（要不要重排由游戏自己按 viewSize 决定）；`unfalsifiable` 只对 `ticks_*`（对照 maxTicks）与 `*_rate`（恒在 [0, 1]）两类有机械判据，其它指标写一个永远成立的阈值仍然发现不了；分层防线是"防顺手不防蓄意"（见 §2 的诚实边界）；变异测试 84%（887 个变异抓住 747），基线 140 条都已逐条归类为等价 / 退化输入 / 查询余量 / 容差 / 没人读的默认值 —— 剩下的是不该杀的，不是缺口；CI（T10）已在 GitHub Actions 上真跑绿（check 约 3 分钟、CLI 闸门约 5 分钟、变异测试按目标分 job 2–24 分钟；visual-diff 用 Linux 自己的基线，经 actions/cache 保存，第二轮起比对）；输入没有滚轮 / 手柄 / 文本输入，渲染没有 blendMode / 多边形 / 线段 / 九宫格 / shader，音频只解 WAV，Tiled 地图只支持单 tileset；性能上的已知项：`World.hash()` 每次全量序列化（调试工具，逐 tick 哈希是主动开的）、StaticGrid 改动即全量重建、碰撞求解每步新建 SpatialHash、`querySolids` O(n) 分配（demo / 游戏规模无感，千级实体会显现）；真机与真人试玩（T7）只做过一轮（"勉强及格"）；微信 / Steam 没有任何平台适配代码。
