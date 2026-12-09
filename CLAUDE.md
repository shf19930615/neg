# CLAUDE.md — 本仓库对所有 AI 会话的约束

neg 是一个 **AI-first 的 2D 游戏引擎**（无头、确定性、数据驱动）和一套 **以 demo 为验收单位的自动开发工作流**。
目标：让 AI 独立创建、运行、观测、测试、修改、打包一款游戏；商业目标：微信小游戏与 Steam（v1 只做 Web）。

开始任何工作前先读 `docs/ARCHITECTURE.md`（蓝图）。需要 API 时读 `docs/ENGINE_API.md`，或 MCP `neg_docs({ topic })`。

## 硬规则（违反即打回）

1. **Headless first**：任何功能先在 Node 无头可运行、可测试，再接渲染。
2. **L0 纯净**：`packages/engine` 零依赖，禁止 DOM / Node / 定时器 / `Math.random` / `Date.now` / `performance.now`。这由 tsconfig（lib 无 dom、types []）+ eslint（字面写法**和**间接写法：`globalThis` / 别名 / `new Date()` / `(0, Date).now()` / `eval` / `Function` / `Promise` / `async` / 动态 `import()`）+ `pnpm verify:layering` 反证 + 测试进程里的运行时陷阱（`tools/l0-trap.mjs`：模拟层源码真的调到墙钟 / 非种子随机，用例失败）强制。**诚实边界：防顺手，不防蓄意绕过**（字符串拼接出来的动态访问只能靠陷阱覆盖到的路径与 review）。
3. **demo 的逻辑层也是 L0**：`demos/<id>/demo.ts|bots.ts|probes.ts|view.ts|content.ts|test/*.ts` 没有 DOM、没有非确定性；只有 `web/*.ts` 能碰 DOM（`tsconfig.web.json`）。逻辑层只能 `import type` 表现层类型，不能 import 值。
4. **单一时钟**：逻辑只用 `world.tick`（固定 1/60 s）；渲染插值是表现层的事；帧时间来自平台 rAF 回调参数。
5. **种子随机**：逻辑随机只经 `world.rng.stream(name)`；表现层随机不得触碰逻辑流（要破例须 `eslint-disable-next-line` 并写理由）。
6. **逻辑状态进哈希**：要可回放 / 可快照的状态必须放在组件或 `blackboard` 里（纯数据，键名不以 `_` 开头 —— `_` 前缀 = 私有状态，不进哈希 / 快照 / 指标）；控制器等对象的状态请每 tick 镜像进组件，否则回放验证不到它。组件数据必须是 **JSON 可往返**的纯数据：`spawn / add / spawnFrom` 时校验，NaN / Infinity / 函数 / 类实例 / Map / Date 直接报错（原地改写绕过校验的，restore 后哈希对不上 —— 被发现，不是被掩盖）。`world.query` 最多 4 个组件（多了抛错）。
7. **组件以名字为身份**：项目内组件名唯一且稳定；内置名（`Position/Velocity/Collider/Visual/Tag`…）保留，`defineComponent` 碰到会抛错。
8. **不要在 `world.query` 回调里 spawn / despawn / 增删组件**：先收集，循环外执行；不要用 remove+add 改变组件。
9. **数据驱动**：平衡数值、实体模板放 `data/*.yaml`（zod schema 在 `content.ts`）；系统里不出现可调魔法数字，一律 `world.data.get()`。
10. **每个模块一个 demo，覆盖全部 API**：新模块必须同时有认领它的 `demos/<NN-name>`（`modules: [...]`），`neg coverage` 100% 才允许合入；同时它必须履行 `docs/api.plan.json`（计划书合同）里对该模块承诺的导出 —— 缺项直接红，刻意改名写 `renamed`、取舍写 `notes`，不允许沉默偏差。临时豁免写 `demos/coverage.ignore.json`（必须带 `reason` 与 `until`）。
11. **闭环可验证**：系统合入前须有单元测试或 probe；涉及表现的有截图基线（`neg visual-diff`），且截图必须过健康检查；**多帧才暴露的问题（累积 / 泄漏 / 真人输入）必须有真实浏览器的直播回归测试** —— 确定性截图只渲染一帧（`neg screenshot`：无 JS 错误、非空白、绘制预算）。**性能有 `neg stress`**（门禁看**每帧成本** p50 ≤ 8 / p95 ≤ 17 ms、成本 > 40 ms 的帧数、soak 内存与场景树；帧节奏只对照同一浏览器里空画布的"环境基线"—— 无头软件合成下任何画布都只有 30 fps，不是游戏的问题，也不是 60 fps 的证据）、**发布有 `neg ship`**（生产构建 + 首屏字节 + 构建产物冒烟）：新 demo / 游戏要声明 `demo.stress` 标准参数；几百个运动的圆 / 粒子 / 瓦片必须是精灵（共享纹理），不是每帧重建的 Graphics。
12. **约束不可证伪，而且是闸门**：每个有 bots 的 demo 都有 `design/constraints.ts`（`neg coverage` 强制）；区间必须来自真实 `neg simulate` 报告，标准参数写在 `demo.simulate{ticks,runs,bots}`（note 写依据）；阈值超出 `maxTicks` 的规则、`*_rate` 的阈值整个落在 [0, 1] 之外的规则，会被 `neg validate` 标记为不可证伪；AI 不得为了让 validate 通过而放宽约束 —— 调数值（yaml）是平衡工作，改区间是人的决策。**裁决是要提交的文件**：`neg validate --write-gate` 写 `design/validate.json`（每条规则当时的实际值 + 约束指纹 + 数值指纹 + 每个 bot 前 2 局的终局哈希），vitest 断言它是 pass 且与"现在"一致 —— 改区间 / 改 note / 改 yaml / 改逻辑或 bot 的行为，任何一处都会红，必须重跑 simulate + validate；区间的改动连同当时的实际值一起进 git 历史。demo.ts 不要 import 约束文件（它依赖 core-api，不能进浏览器包 —— eslint 禁止逻辑层值导入 core-api；`loadProject` 按约定路径读取）。
13. **bot 必须确定性**：随机只用 `ctx.rng`；有记忆的 bot 实现 `reset()`。PartialInput 是合并语义：省略 = 保持，**给了 false / 0 就是指令**（松开 / 归零一定要显式给；跑 bot 的循环对任何提供了字段的输入都会 setInput）。
14. **报告不污染**：测试写临时目录，不要往 `reports/` 写 fixture 产物（否则 `neg validate` 会读到错误的"最新报告"）。
15. **资产是规格不是手工文件**：像素 / 音频资产由 `data/forge.yaml`（生成器 + 参数 + seed + 预算）经 `neg assets gen` 产出，`assets/` 里的 PNG / WAV 与 `manifest.json` 一起提交；预算 / 延续门禁不过一个文件都不写（`--force` 是人的决策）；改了生成器 / seed / raw 源文件必须 `gen` 并让 `neg assets check` 绿；探针 FAIL 不看图，全 ✓ 才 Read 联系表 / 波形图（`/asset`）。**人做资源走同一条管线**：交付物用 `neg assets import` 登记成 `generator: file`（必须 `--license`），不要手改 `assets/`；游戏代码只认 key，换资源零改动。
16. **做游戏不改引擎**：`games/<name>` 是用引擎做的游戏（`pnpm new` 脚手架），仓库外也能做（`neg init <dir> "<标题>"`：同一套模板 + 自己的 package.json / vite / tsconfig / eslint，引擎包用 pnpm `link:` 指回本仓库，`pnpm check` 一条龙）；逻辑层同样是 L0（仓库外靠脚手架带出的 tsconfig + `@neg/tools/lint` 同一份规则）；做游戏时**不碰 packages/ 与 demos/**，每次"不得不改"或"别扭"**当场**记进该游戏的 FRICTION.md（不要留到最后写），README 在第一次可玩时就写 —— 引擎是否适合做游戏只由这些记录和 `docs/FITNESS.md` 的 T1–T7 证明，不由 demo 数量证明。

## 仓库地图

```
docs/ARCHITECTURE.md   蓝图：分层、强制机制、确定性契约、demo×coverage 主线、路线图（权威）
docs/ENGINE_API.md     引擎与工具 API 参考（MCP neg_docs 的数据源；每个模块一个 ## 章节）
docs/api.plan.json     计划书合同：逐模块承诺的导出 + 刻意改名 / 取舍（neg coverage 对缺项直接红）
docs/WORKFLOW.md       操作手册：design → build → playtest → balance → review → ship，每段对应的技能与命令
CLAUDE.md              本文件
packages/engine        L0 @neg/engine：src/<module>/（core input world probe … assets 含 PNG 编解码与锻造）零依赖
packages/render-pixi   L1 Renderer 接口的 PixiJS v7 实现
packages/platform      L3 Platform 接口、WebPlatform、FixedStepLoop、startGame
packages/shell         L3.5 @neg/shell 浏览器壳：mountDemo / mountGame（canvas + 验收指南 + HUD + API 面板 + window.__neg + 热重载）+ style.css；demos / games / 仓库外项目同一份
packages/content       L2 YAML → zod → 数据表；negContent vite 插件（热重载）
packages/core-api      L4 操作层：loadProject(tsx) / runHeadless / replay / bots / probes / simulate / constraints / coverage / assets（generateAssets / checkAssets）
packages/tools         L4 neg CLI、MCP server（neg_* 工具）、截图(Playwright)、visual-diff(pixelmatch)、dev server；lint/neg-eslint.mjs 分层规则本体（仓库外项目经 @neg/tools/lint 用同一份）
demos/                 @neg/demos：vite 多页；每个模块一个 demo；_shared/ 工具（壳在 @neg/shell）
games/                 @neg/games：用引擎做的游戏（pnpm new 脚手架；games/_shared 是 @neg/shell 的别名 + 闸门测试）；docs/FITNESS.md 适合度记录
tools/verify-layering.mjs   分层反证（内存虚拟探针 + ESLint lintText）
tools/gen-demo.mjs          新建 demo 脚手架
tools/gen-game.mjs          新建游戏脚手架：pnpm new（仓库内 games/<name>）与 neg init（仓库外独立项目）同一套模板
demos/*/data/fonts.yaml   位图字体（neg font bake / import 生成或手写；运行时零字体依赖）
tools/l0-trap.mjs          L0 运行时陷阱：vitest 的 l0 工程（engine / content / core-api / demo / 游戏的测试）里，模拟层源码调到墙钟 / 非种子随机即失败
tools/mutate.mjs           变异测试：对 collision / physics / rng / hash 的源码逐个制造变异（算符 / 边界 / 等式 / 布尔 / 数字），两层测试（engine 单元 → demo probe）谁能抓住；幸存者对照 docs/mutation-baseline.json。默认增量：裁决缓存在 reports/mutation/cache.json（本地）—— 源码 / 测试没变直接沿用，只改了测试就只对新文件重跑幸存者，源码变了才完整跑（--full；CI nightly）
docs/mutation-baseline.json 已登记的变异幸存者（每条带理由）：新幸存者 → pnpm verify:mutation 退出 1
.github/workflows/ci.yml  CI：pnpm check（严格门禁）+ CLI 闸门（visual-diff 用 Linux 自己的基线 reports/baseline-linux，经 actions/cache 保存；画面刻意改了用 workflow_dispatch 的 refresh_visual 重新生成）+ 每晚变异测试（按目标分 job，--full；stress 只在本地 / 发布前跑）
<project>/design/validate.json   提交的平衡裁决（neg validate --write-gate）：每条规则当时的实际值 + 约束指纹 + 数值指纹 + 前 2 局哈希，vitest 对账
demos/15-assets/assets/      锻造落盘的 PNG / WAV + manifest.json（neg assets gen 产出，提交）
demos/15-assets/raw/         人 / 生图模型交付的源文件（generator: file 只读这里；提交）
.mcp.json              注册 neg MCP server（改了 packages 必须 build，否则 MCP 跑旧代码）
.claude/skills/        design / build / playtest / balance / review / ship / asset（build 里有 neg API 的 14 条语义红线）
reports/               reports/baseline/ 提交；shots/ diff/ *.simulate.* 本地产物
```

分层依赖只能向下：engine ← content/platform ← core-api ← tools；render-pixi 依赖 engine + platform；shell 依赖 platform + render-pixi（core-api 只 import type）；demos 依赖全部（逻辑层只能 type-import 表现层 / 壳）。

## 命令

```bash
corepack pnpm install
corepack pnpm build                 # 按依赖顺序构建（tests / MCP / CLI 都依赖 dist）
corepack pnpm check                 # build + typecheck + lint + 全部测试 + 分层反证（typecheck 读各包 dist 的类型：新 clone 必须先 build）—— 提交前必须全绿（CI 上加 NEG_STRICT_GATES=1：缺 Playwright / dist 的套件不再静默跳过而是失败）
corepack pnpm neg list demos        # 有哪些 demo
corepack pnpm neg probe --all       # 每个 demo 的 probes（两次哈希一致）；脚本解析输出用 `corepack pnpm --silent neg …` 或 `node packages/tools/dist/cli.js --root . …`（pnpm 会回显命令行）
corepack pnpm neg coverage --write  # 100% + 计划合同 + 有 bots 必有 constraints；写 api.json 与 README 表
corepack pnpm neg simulate --all    # 每个 demo 按 demo.simulate 跑报告（--games：全部游戏）
corepack pnpm neg validate --all    # 每个有 constraints 的 demo 对最新报告验证；--write-gate 把通过的裁决写成可提交的 design/validate.json（闸门）
corepack pnpm neg run --demo 00-smoke --bot spinner --ticks 120 --seed 1
corepack pnpm neg inspect --demo 00-smoke --tick 60 --query "Position & Tag"
corepack pnpm neg screenshot --all  # 确定性截图（Playwright Chromium）
corepack pnpm neg visual-diff --demo 00-smoke [--update]
corepack pnpm neg assets gen --demo 15-assets --pretty   # forge.yaml → assets/*.png|wav + manifest（有问题不写）；目检图在 reports/assets/<id>/
corepack pnpm neg assets check --demo 15-assets         # 文件 ↔ 清单 ↔ 生成器
corepack pnpm neg assets brief --demo 15-assets          # 给美术 / 音效师的交付合同（reports/assets/15-assets/brief/）
corepack pnpm neg stress --all                            # T4：每帧成本 p50/p95/p99 + 帧节奏（对照环境基线）+ soak（声明了 demo.stress 的 demo）
corepack pnpm neg ship --all                               # T5：生产构建 + 首屏字节 + 构建产物冒烟 + 真机清单
corepack pnpm new my-game "我的游戏"                      # 脚手架 games/my-game（不改任何共享文件）
corepack pnpm neg probe --game my-game                     # --game <id>：单个游戏；--games 须与 --all 连用（全部游戏）。simulate / validate / screenshot / stress / ship 同
corepack pnpm neg dev --games                              # http://127.0.0.1:5174/my-game/
corepack pnpm neg font bake --font "SimSun" --size 12 --chars "中文得分" --as zh12 --demo 13-render   # 系统字体 → 像素字模（data/fonts.yaml）
corepack pnpm neg font import <file.fnt> --as <name> --license <许可> --demo 15-assets               # BMFont → 图集字体 + 页图片进资产管线
corepack pnpm neg init ../my-game "我的游戏"                 # 仓库外的独立项目（自己的 package.json / vite / tsconfig；之后在 <dir> 里 pnpm install → pnpm validate → pnpm check）
corepack pnpm neg --project <dir> probe|simulate|validate|screenshot|stress|ship|dev   # --project <dir>：任意项目目录（仓库内 demo / 游戏目录按多页项目处理；仓库外用目录自己的 vite.config.ts，报告落 <dir>/reports）
corepack pnpm neg assets import raw/hero.png --as hero --demo 15-assets --license <作者 / 来源 / 许可>   # 登记人做资源（改 forge.yaml，之后 gen）
corepack pnpm neg dev               # vite dev server（data/*.yaml 热重载）
corepack pnpm verify:layering       # 分层反证
corepack pnpm verify:mutation       # 变异测试（默认增量：没改源码 / 测试 → 秒级；补了测试 → 只对新文件重跑幸存者，几分钟；改了目标源码 → 该目标完整跑 0.5–1.5 小时；--full 忽略缓存，--file <目标> 单跑一处，--select <正则> 只跑指定 id；不在 pnpm check 里）
corepack pnpm mcp                   # 启动 MCP server（通常由 .mcp.json 自动拉起）
```

MCP：`neg_list / neg_docs / neg_run / neg_inspect / neg_replay / neg_probe / neg_simulate / neg_validate / neg_coverage / neg_screenshot / neg_visual_diff / neg_assets / neg_stress / neg_ship / neg_session_open|step|input|snapshot|restore|close`（带 demo 的工具也接受 `game`）。会话 = 文本化调试器：open → input → step → inspect → snapshot → step → restore。

## 新增东西的约定

- **加引擎模块**：`packages/engine/src/<m>/`（index.ts 只导出 demo 能触及的 API）→ `node tools/gen-demo.mjs NN-name "标题" <m>` → 写 demo / probes / tests → `neg coverage --write` → 删掉 `coverage.ignore.json` 里对应条目。
- **加组件**：`defineComponent<T>('Name', 默认值工厂)`；内置组件用 `defineBuiltin`（仅在 engine 内）。组件数据必须是 JSON 可往返的纯数据。
- **加系统**：`defineSystem(stage, 'Name', (world, dt) => ...)` 放进场景 `systems`（同 stage 内顺序即执行顺序）。
- **加 demo**：`node tools/gen-demo.mjs NN-name "标题" <m>`（脚手架含 constraints 占位 / simulate / guide）；**demo.ts 必须导出 `components = [...]`**（工具层创建 World 时显式注册）；**`guide` 必写**（页面上的「应看到 / 试一试」—— 看页面的人据此判断显示与功能是否正常；功能验收用面板上的「运行 N 个 probe」一键跑）；在 `_shared/demos.ts` 与 `_shared/schemas.ts` 各登记一行（gen-demo 已做）。
- **加 / 改数值**：只改 `data/*.yaml`；改完跑 `neg probe` + `neg simulate` + `neg validate`。大块结构化数据（关卡 JSON）也放 `data/` 下，并在 `content.ts` 的 `schemas` 里登记（如 `'levels/peak01': Level`）→ 编译期校验 + 热重载；公开键很多时在 `demo.simulate.metrics` 写报告列的白名单。 **给 schema 加字段后要重启 `neg dev`**（仓库内 demos / games 的 vite.config 只在启动时加载一次 content.ts 的 schema；旧 schema 会把新字段悄悄剥掉 —— 页面新代码 + 旧数据，进关第一步就读 undefined，而所有无头门禁都是绿的；仓库外脚手架的 vite.config 已带 schema 热重载插件，cube-hop FRICTION #15）。
- **加资产**：`data/forge.yaml` 加一条（内置生成器或 `forge.ts` 里写一个）→ `neg assets gen` → issues 全 ✓ → Read 联系表 / 波形图 → 浏览器 fetch + `decodePng / decodeWav` 接入（WAV 样本用 `WebAudio.load(key, samples, sampleRate)`）→ `assets/` 一起提交 → `neg assets check`。
- **加游戏**：`pnpm new <name> "<标题>"`（games/<name>：脚手架自带 guide / probes / bots / constraints / forge / FRICTION.md；加游戏不改任何共享文件 —— 入口 / schema / 测试 / hub 按目录自动发现）→ 按工作流做 → 门禁同 demo（probe / simulate / validate / screenshot / stress / ship）。**仓库外**：`neg init <dir> "<标题>"` 生成同样的游戏 + 独立的 package.json（依赖钉成引擎正在用的版本、`link:` 指回仓库）/ vite.config.ts（fs.allow 放行引擎目录）/ tsconfig ×3 / vitest / eslint（规则来自 `@neg/tools/lint`）/ 闸门对账测试；端到端测试 `packages/tools/test/external.test.ts` 每次 `pnpm check` 都在临时目录里真跑一遍。
- **换人做资源**：`neg assets brief` 出合同 → `neg assets import <file> --as <key> --license <许可>`（复制到 `raw/`、改 forge.yaml、保留旧 budget / keepFrames）→ `neg assets gen` → `neg assets check` → 更新 visual-diff 基线。无头场景 file 资产进 `skipped`：demo 用占位符顶上，页面从 `assets/` 换入。
- **改引擎**：必须有对应单元测试；任何会让既有哈希失效的改动要同步更新 demo 测试期望并说明原因。
- **CLI 与 MCP 共用 core-api**，不要让两边行为分叉；MCP 的 stdout 是传输通道，日志只能写 stderr。

## 不要做的事

- 不要在 L0 引入任何 npm 运行时依赖（engine 零依赖）。
- 不要把测试放进 L0 的 tsconfig（`@types/node` 会泄漏进 src，让 `process` 悄悄可用）—— 用 `tsconfig.test.json`。
- 不要为了"通用"预先加没人用的系统：引擎能力由 demo 需求拉动。
- 不要在未 build 的情况下跑测试或 MCP。
- 不要期望跨运行时（Node ↔ Chromium）哈希一致：`Math.sin/cos` 可能差 1 ulp；同一运行时内保证一致。
- 不要把 `tween` / 粒子等表现态放进哈希范围却不写明（它们的 rng 流隔离）。

## 当前状态

- **UI 控件套件 ✓（cube-hop 编辑器 / 滚动列表拉动）**：`ui` 模块第二批 —— `UiBox` 容器布局（`UiRect.parent`、`layoutChildren` 纯排版：row / col、gap、padding、交叉轴 align（stretch 写回尺寸）、主轴 justify、wrap 网格；`layoutUi` 递归、父不在 / 非容器 / 成环退回扁平）、`UiScroll` 滚动容器 + `ui:move`（只在涉及滚动容器的手势里发；拖过阈值 = 子控件 cancel + 容器接管，抬起不算点击；`uiClipRect` 给命中与裁剪）、`UiButton` 控件状态 + `uiWidgetsSystem`（单选组 / 开关 / 普通按钮，`ui:change`）、`stepClamp` / `pagerWindow`；render-pixi：`VisualSpec.nineSlice`（改尺寸不重建）、rect 吃 tint、滚动视口 mask（scissor）。05-ui 右侧是套件的活样例（页签 / 步进 / 可拖列表 / 九宫格按钮），探针 `kit_layout / kit_widgets / kit_scroll`；cube-hop 的编辑器与我的关卡建在它上面

- **T11 ✓ 中文字模 / 跨存档 tween / 画布适配**：数据驱动的位图字体（`BitmapFont`：像素字模 rows 或 BMFont 图集 atlas；`data/fonts.yaml` + `@neg/content` 的 `FontFile` schema；`neg font bake` 从系统字体烘焙、`neg font import` 导入 .fnt；`bitmapText` 视图 `font:` 选项，壳 `mountDemo({ fonts })`）→ 画布内中文不再依赖系统字体（13-render 用 zh12 画「渲染 / 精灵 N」，15-assets 走完 BMFont 导入管线）；`sampleTween(track, t)` / `tweenFinished` 纯函数轨道（10-tween：save → 继续 → load → 再走，轨道点与不存档的运行逐位一致）；壳 `fit`（默认 down：窄视口按比例缩小，`?fit=1` 放大填满，`?fit=0` 固定；Pixi autoDensity 关掉，画布 CSS 尺寸只归壳管；截图视口改成桌面布局宽度，基线不变）
- **T10 第二轮 ✓ 变异测试增量模式 + 读幸存者补边界测试**：`tools/mutate.mjs` 默认增量（裁决缓存在 `reports/mutation/cache.json`：目标源码哈希 + 上下文哈希 + 对它跑过且全绿的测试文件哈希；没改源码 / 测试 → 秒级；只改测试 → 只对新文件重跑幸存者，几分钟；源码 / 上下文变了 → 该目标完整跑；`--full`、`--select <正则>`、`--recheck-killed`；`--write-baseline` 从缓存写全部幸存者）；变异 id 改成 行:列:原文→变异 —— 首轮基线的 id 没有列，同一行同一个记号出现多次时 44 组 101 个变异分不清谁幸存（真跑一遍：19 个其实早被抓住）；逐条读幸存者 → 补了约 40 处边界测试（探地 / 扫掠带的另一轴贴边、单向平台的容差边缘、射线贴面滑行 / 擦角 / 起点在面上、raycastAll 的排序与 maxDist、乘坐判定的脚底容差、俯视控制器四个方向与 y 轴、跨空间格的配对……），**顺手抓到两个真实 bug**：① 扫掠只要候选里有障碍就减 skin 并 hittingWall（离墙 1.9 px 没碰到就把速度归零、落地提前约 1 px）② 俯视控制器向左 / 向上时半径加在错误一侧，距离大了 2r（之前被 ① 的"提前掉头"掩盖：角色会穿进方块到中心贴到迎面才停）。现在 887 个变异抓住 747（84.2%，首轮 73.4%），基线 140 条全部归类（等价 87 / 退化输入 24 / 查询余量 21 / 没人读的默认值 5 / 容差 3），边界比较与未归类清零；`pnpm verify:mutation` 本地 24 秒。CI 的变异测试按目标分 4 个 job 完整跑
- **T10 ✓ CI + 变异测试**：`.github/workflows/ci.yml`（push / PR：`NEG_STRICT_GATES=1 pnpm check` + coverage / probe / screenshot + visual-diff / simulate + validate / ship / assets check；每晚：变异测试；stress 与机器强相关，只在本地跑）；`tools/mutate.mjs` 对 collision / physics / rng / hash 的 886 个变异点逐个问"测试会红吗"—— 第一层 engine 单元测试（直接跑源码）、第二层认领它的 demo / 游戏 probe（快速重建 dist 后走 tsx 加载）、再用全部测试复核；首轮结果：抓住 650 / 886（73%），幸存者按规则登记在 `docs/mutation-baseline.json`。它抓到并已补的缺口：rng / hash 没有"算法冻结"的黄金向量（改 mulberry32 / FNV 常数测试照样绿）、窄相的四个方向 / 贴面 / 相切、射线的每个入射面与非单位方向、角色对圆形障碍的扫掠、collided 标志、乘坐判定的排除项、pingpong 完整一圈。一次完整跑约 1.5–2 小时（每个变异一次 vitest 启动 + 复核），所以只在 nightly 跑
- **T9 ✓ 物理四件套**：单向平台（`Collider.oneWay`：从下面顶穿、落回站住、`dropThrough()` ↓+跳 穿下去）、移动平台（`MovingPlatform` 组件 + `platformSystem()`：路径状态进哈希、自动带走乘坐者、`platformUnder()` 让起跳继承平台速度）、触发区（`Collider.sensor`：只发事件 `payload.sensor`，`querySolids` 不含 / `queryColliders` 含）、射线（`raycast / raycastAll / rayAabb / rayCircle`，方向不必归一化，传感器不算几何）；07-physics 加两块单向平台 + 升降台 + 矮墙顶检查点（6 个 probe），06-collision 加闸门触发区 + 激光（3 个 probe）；引擎测试 5 个（含 pingpong / loop / 乘坐 / 回滚同哈希 / 射线数值）；`CharacterState` 多了 `drop` 字段 → 07 / 08 / climb-peak 的裁决重跑
- **T8 ✓ 仓库外可用**：壳从 `demos/_shared/web` 挪进 `@neg/shell` 包（页面契约 `<canvas id="game">` + `window.__neg` 只实现一次；样式 `@neg/shell/style.css`）；`neg init <dir>` 外部脚手架 + `--project <dir>` 贯通 screenshot / visual-diff / stress / ship / dev（`ProjectRef`：vite 根 / 页面 / 报告目录三个坐标）；eslint 规则本体抽到 `packages/tools/lint/neg-eslint.mjs`（仓库与外部项目同一份）；端到端测试：init → pnpm install → typecheck / lint（含反证）→ validate / test（含闸门反证）→ probe / screenshot / ship（含无头哈希对账）
- **B11 ✓ 适合度门禁**：`neg stress`（T4：**每帧成本** `Game.work()` + 软件光栅化是门禁；帧节奏先量环境基线；GC 后 soak；demo.stress 标准参数）、`neg ship`（T5：生产构建 + 首屏字节 + 构建产物冒烟 + 真机清单）、`games/` 包 + `pnpm new` 脚手架 + games 闸门、CLI `--game/--games`；压力测试抓到并修掉 Graphics 圆 / 粒子 / 瓦片重建几何体、文字重建视图、vite 多页构建漏入口
- **T3 ✓ 三游戏适合度测试**（`docs/FITNESS.md`）：lights-out / swarm-arena / climb-peak 在无先验上下文的会话里做出，做游戏期间引擎改动 0 次、摩擦 47 条记进各自 FRICTION.md；据此修进引擎 / 工具 17 处（restore 别名、快速点击丢 tap、热重载串台、精灵 w/h、`-0` 哈希、控制器 `state/restore`、`uiSystem` 数据 root、probe `inputs` 函数、首帧前纹理钩子、壳 `settle`、瓦片 / 文字视图复用、stress 看成本…），其余 18 个排进待办（悬停鼠标、瓦片贴图、`Visual.tint/alpha`…，见 FITNESS §3）
- **第二轮 T3 ✓ 仓库外的第一个正式游戏 cube-hop《跳跳方块》**（`D:\MrSong\game-ai\cube-hop`，`neg init` 独立项目，12 关，竖屏触控）：首次可玩 2 h、引擎改动 0 次、摩擦 14 条（FITNESS §2b）；做游戏抓到一个引擎级真 bug（`despawn()` 延迟到 tick 末而 `query()` 仍遍历排队中的实体 → 系统里换关后同一拍看到新旧两套实体；游戏侧按 `alive()` 过滤，引擎侧待办 `query` 默认跳过 `!alive`）；1080×1920 的压力门禁在软件光栅化下是填充率瓶颈（基线建议改成"clear + 一张不透明全屏底图"）；脚手架 `check` 改为 `corepack pnpm run` + validate 在 test 前（cube-hop FRICTION #1 / #2）
- **T6 ✓ 摩擦清零**：待办里的引擎缺口全部补上 —— `InputState.mouse`（悬停位置）、`Visual.tint / alpha`、同类型规格间复用显示对象（`PixiRenderer.rebuilds` 是观测点）、`TileLayer` 贴图（`tileset.image`）、3×5 像素字模 + `bitmapText` 视图、`Emitter.config`、`TweenManager.snapshot / restore`、`demo.simulate.metrics` 白名单、`ShellOptions.onFrame`、`negContent` 接管有 schema 的 JSON、forge 图片 / 音效分命名空间。**表现别再凑**：受击 / 无敌 / 淡出用 tint / alpha，震屏放 `onFrame`，卷轴地形用一个 `TileLayer` 实体，报告列用白名单（/build 15–18）
- **R1 ✓ 外部评审修复**：另一个 AI 的 10 条评审逐条核实后修 —— 分层防线补间接写法（eslint + 13 个新反证，共 81 项）与 L0 测试的运行时陷阱（`tools/l0-trap.mjs`）、demo 逻辑层禁值导入 core-api；**平衡闭环成为闸门**（`neg validate --write-gate` → 提交 `design/validate.json`，vitest 对账 pass / 约束指纹 / 数值指纹 / 前 2 局哈希；21 个项目的裁决已提交）；`PixiRenderer.resize()`、PNG 解码上限、`queryRaw` 限 4 个组件、组件写入校验 JSON 可往返、`NEG_STRICT_GATES=1`。文档措辞改成"防顺手，不防蓄意绕过"
- **B10 ✓ 人做资源的入口**：`generator: file`（raw/ 源文件 → 抠底 / 裁 / 缩放 / 减色 / 重采样 / 掐静音）走同一条探针 / 预算 / 清单 / 目检管线，必须 license；`neg assets import|brief`；15-assets 的 bg 改为外部文件资产（无头跳过 → 页面从 assets/ 换入）
- **B9 ✓ 资产锻造**：L0 PNG 编解码 / 探针 / 预算 / 联系表 / 延续比对 / 波形图 / 音序合成 / WAV 解码 / ForgeSpec → runForge；CLI `neg assets gen|check`、MCP `neg_assets`、`/asset` 技能；15-assets 重做为"规格 → 文件 → 页面核对"；顺手修掉 isEmptyInput 吞松开（约束按修复后报告重导）与 WebAudio 不重采样
- **B8 ✓ 99-showcase + WORKFLOW.md + 6 个 skill**：太空射击集成全部模块；probes 含 snapshot→600→restore→600 同哈希；constraints 区间来自 20 局 simulate 报告（random 中位 59 s、dodge 154 s）；validate 全绿、无不可证伪阈值
- **B7 ✓ 14-audio / 15-assets**：audio 2/2、assets 5/5、platform WebAudio 3/3；L0 只"请求"声音，audioSystem 决定交付；WebAudio 桥在 platform；`loadProject` 用 content.ts 的 schema 校验数据（与 vite 插件同一份）
- **B6 ✓ 11-animation / 12-particles / 13-render**：animation 3/3、particles 3/3、render 2/2；render-pixi 用 buildFrame 剔除、PIXI.Text、ParticleViews；加色粒子用 BLEND_MODES.ADD（不是 2）
- **B5 ✓ 08-tilemap / 09-camera / 10-tween**：tilemap 24/24、camera 10/10、tween 6/6；render-pixi 支持相机变换与 TileLayer 瓦片
- **B4 ✓ 06-collision / 07-physics**：spatial 2/2、collision 12/12、physics 7/7；World.step 集成碰撞求解；控制器精确扫掠；eg 手感四件套全部在 demo 里复现
- **B3 ✓ 03-input / 04-screen / 05-ui**：input 23/23、screen 8/8、ui 21/21；手势时间基 = tick；UI 事件经 `uiEvents(world)` 消费
- **B2 ✓ 02-world**：world 37/37 + probe 11/11；`_` 私有键不进哈希/快照；demo 内嵌套 probe 展示 DSL
- **B1 ✓ 01-core**：core 35/35；`AssertTools.eq` 改为纯数据深度比较；demo 须导出 `components`（tsx 加载的项目与工具层可能持有不同引擎实例，显式转交）
- **B0 ✓ 脚手架 + 纪律 + 工具链 + harness**：engine 骨架（core/input/world/probe）、content、platform、render-pixi、core-api、tools（CLI + MCP + 截图 + visual-diff）；`demos/00-smoke`；分层反证 45/45；浏览器截图哈希 = 无头哈希；pixelmatch 差异 0。
- **V6 ✓ 真人试玩修复**：直播页面采样人类输入、默认不跑 bot、快速点击不丢、ParticleViews 登记修复（粒子曾永不消失）、ParticleSim 稳态修复、金币可拾取、09 小地图 / 画中画、指南改物理键、页面验收指南面板；回归测试 `human-input.test.ts`（真实 Chromium）
- **V5 ✓ 收尾对齐**：`ParticleSim.maxParticles`、`TextureStore.fromAtlas`（15-assets 走完整图集管线）、gen-demo 脚手架跟上门禁、运行时 barrel 校验、`neg simulate/validate --all`、random bot 合并语义回归修复
- **V1–V4 ✓ 计划符合性对齐**：`docs/api.plan.json` 合同门禁（21 模块计划项全部存在）；截图健康检查（抓到 2 个真实 bug）；probe `visibleAtLeast/visibleBelow`；README API 覆盖表；分层对齐（VisualSpec / AudioBridge / StorageBridge / 内置组件）；`CameraSet` + 多相机 RenderTexture 合成；17 个 demo 全部有 constraints（`demo.simulate` 标准参数）
- 路线图 B0–B11 全部完成（资产管线端到端 ✓、人做资源可平替 ✓、性能 / 发布门禁 ✓、`neg new` 模板 ✓）。后续方向见 `docs/ARCHITECTURE.md §11`（微信适配、tween 数据化、调色板型 / 隔行 PNG、ogg / mp3）；引擎"适合做游戏"的证据见 `docs/FITNESS.md`（T1–T7）；与计划书的偏差表见 §10。工作流见 `docs/WORKFLOW.md`。
