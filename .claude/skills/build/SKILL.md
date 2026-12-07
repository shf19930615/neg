---
name: build
description: 按设计实现系统 / 场景 / 视图：L0 逻辑进 demo.ts 的 defineSystem，表现只进 web/main.ts 与 view.ts。含 neg API 的语义红线（坐标、时序、快照范围、UI 布局、纹理时序）。用于写代码时。
---

# build —— 先无头，再表现

## 顺序（Headless first）

1. `demo.ts`：`defineScene({ systems: [...], setup(world), isOver })`。逻辑只碰 L0：组件 / blackboard / `world.data` / `world.rng` / `world.events`。
2. `neg probe --demo <id>`：每个系统至少一条带数字的断言（见 `/playtest`）。
3. `view.ts`（VisualRegistry 纯数据）+ `web/main.ts`（壳：纹理 / 音频 sink / fx）。只有 `web/*.ts` 能碰 DOM。
4. 写 `demo.guide`（应看到 ≥ 2 条 / 试一试 ≥ 1 步）：页面右侧的「验收指南」面板由它渲染；「运行 N 个 probe」按钮在页面里跑同一份 probes。`neg screenshot` + 人眼看一次图。

## 加引擎模块时

`packages/engine/src/<m>/index.ts`（只导出 demo 能触及的 API）→ 在 `docs/api.plan.json` 登记该模块承诺的导出 → `node tools/gen-demo.mjs NN-name "标题" <m>` → 写 demo / probes / tests / `design/constraints.ts` → `neg coverage --write`（红 = 计划缺项 / 有 bots 无 constraints / 某导出没被 demo 触及）。引擎零依赖、`lib: [ES2022]`、`types: []`；测试放 `test/`（独立 tsconfig，可用 node 类型）。

## 语义红线（文档没写、不写就会咬）

1. **probe 的 `f` 是 1 起的步序号**：`f: 1` 的输入在第一步之前注入，系统在第一步看到 `world.tick === 0`。切换 clip / 状态发生在系统里 → 第一次"推进"在下一步。
2. **`pressed` / `released` 是单 tick 边沿**；`buttons` 是按住态。连发用 `buttons`，触发动作用 `pressed`。同一 `f` 先 down 再 up 等于没按。**`PartialInput` 是合并语义**：`set` 只覆盖给出的字段，省略 axes / 某个按钮 = 保持上一次的值（不是归零）—— bot 要松开就显式给 0 / false（99-showcase 的 random bot 曾因省略 axes 把 1 tick 的随机方向变成了持续 12 tick，random 中位寿命从 59 s 掉到 28 s，validate 抓到）。**给了 false / 0 就一定会被应用**：`isEmptyInput` 只判断有没有提供字段（曾把"没按住"当空输入吞掉 bot 的松开 → 按钮一直按住、只有一次 pressed；`isIdleInput` 才是"没有按住"）。
3. **Rect 的 x/y 是左上角，实体的 Position 是中心**；`buildTileColliders` 给的是左上角矩形 → spawn 在 `(x + w/2, y + h/2)`。
4. **Visual 尺寸优先级**：rect / circle = `spec → UiRect → Collider → 默认`；**sprite = `spec.w/h → UiRect → 纹理原尺寸`（不看 Collider）**，最终 × `Visual.scale`。动态宽度的条（血条 / 音量条）用 `UiRect.w`，并把 Position 挪到 `left + w/2`（渲染以中心画）。文字内容变化只改 `Text.text`（不重建视图）。
5. **UiRect 布局 = root 的 (ax, ay) 锚点 + (ox, oy) 偏移**，与 Position 无关：`ox = 控件中心 x - root.w·ax`。UI 事件经 `uiEvents(world)` 消费（`uiSystem` 已分发，不要再 dispatch）。
6. **`world.query` 回调里不 spawn / despawn / 增删组件**：先收集，循环外执行。碰撞在 post 之后求解，处理伤害放在下一 tick 的 `pre` 系统，队列用**公开键**（进哈希 / 快照）。
7. **进哈希的必须可还原**：逻辑状态放组件或公开 blackboard 键；`_` 前缀 = 私有（不进哈希 / 快照）。凡是会**消耗 rng 的相位**（如粒子发射累计器）必须是公开键，否则 restore 后随机流分叉。表现态总数（如粒子数）放私有键。
8. **restore 不含闭包**：TweenManager / 控制器放 `_` 私有键并把状态镜像进组件；`world.restore()` 之后调 **`ctrl.restore()`**（从 `CharacterState` 回填土狼 / 缓冲 / grounded；`queueJump` / `tryJump` 放在 `move()` 之前）。由 tween 驱动的**哈希状态**无法精确还原 → 哈希相关的视觉用 tick 的纯函数（`flashUntil` / `zoomUntil`），tween 只驱动不进哈希的表现（壳里的震屏）。哈希域 = JSON 可往返的纯数据：`-0` 当 `0`（不用写 `+ 0`），`NaN` / `undefined` 字段不要进组件。
9. **随机只经 `world.rng.stream(name)`**；表现层随机必须 `eslint-disable-next-line` 并写理由（截图 / deterministic 模式下 fx 关闭）。
10. **浏览器包不能含 core-api**：demo 逻辑层只 `import type` `DemoDef`；`design/constraints.ts` 由 `loadProject` 按约定读取，不要在 demo.ts import。
11. **首帧之后才就位的纹理要 `renderer.refresh()`**（`fromPixels` 在 `game.ready` 后上传 → 已缓存的视图永远不换）。加色粒子用 `BLEND_MODES.ADD`（Pixi v7 里是 1，不是 2）。页面里**异步**才就位的东西（fetch `assets/` 换入文件纹理）放进 `mountDemo({ settle })`：`isReady` 等它做完，截图 / 压力测试才不会拍到半成品（曾是竞速：同一张基线一天是占位符、一天是美术稿）。
11d. **同一个快照可以 restore 多次**（组件数据已克隆）；**一帧内的快速点击**会得到 down → up → tap（同 tick）；**热重载只应用本项目的数据**；**精灵按 `VisualSpec.w/h` 缩放**（规格 ÷ 纹理）—— 这四条是三游戏适合度测试抓到的，不要再用"快照一次性"、"tap 触发"之类的方式绕。纹理上传放 `mountDemo({ beforeFirstFrame })`（首帧前），不要等 `ready`。
11c. **几百个会动的东西必须是精灵，不是 Graphics**：circle 视觉与粒子都走共享圆形纹理的 Sprite（tint + 缩放）；每个 Graphics 自带一份几何体，200 个球在压力测试里掉到 30 fps、粒子每帧 clear + drawCircle 重建几何体是 CPU 工作。新 demo / 游戏：写 `demo.stress`（负载倍率，预算通常用默认），用 `neg stress` 看**每帧成本**（p50 ≤ 8 / p95 ≤ 17 ms）—— 帧节奏（rAF）在无头软件合成下连空画布都只有 30 fps，先对照输出里的"环境基线"，不要把 33 ms 当成自己游戏的 bug 去查渲染器（climb-peak 为此查了半天）；`neg ship` 看生产构建与首屏字节。
11e. **做游戏（`pnpm new`；仓库外用 `neg init <dir> "<标题>"`，之后在 <dir> 里 `pnpm install` → `pnpm validate` → `pnpm check`，任何命令 `pnpm neg …`；壳是 `@neg/shell` 的 `mountGame`）**：不改 `packages/` 与 `demos/`；每次"不得不改 / 别扭"**当场**追加到该游戏的 FRICTION.md（留到最后写 = 会话一断全丢），README 在第一次可玩时就写；渲染方式 / 资产数这类架构变化之后重跑 probe + simulate，把探针和约束注释里的数字更新（资产数 14→15、实体数 136→737 这种过期数字会一直红）。平台跳跃：角色控制器 + `CharacterState` 镜像 + 回滚后 `ctrl.restore()`；地形碰撞用 `buildTileColliders`（Position = 左上角 + 半宽高），地形画面一个 `TileLayer` 实体（tileset.image 指向 forge 的地形精灵表，见 17）。
11b. **`WebAudio.load(key, samples, sampleRate)` 必须给样本的真实采样率**（L0 合成 / WAV 默认 22050，AudioContext 通常 48000；不传就快 2.18 倍）。WAV 文件用 `decodeWav(bytes).info.sampleRate`。
12. **组件以名字为身份**：demo.ts 导出 `components = [...]`（内置的 Position/Velocity/Collider/Visual/Tag/Text/UiRect/TileLayer 不用导出）；内置名不可重复定义。
13. **计划书是合同**：新导出先写进 `docs/api.plan.json`；改名写 `renamed`、取舍写 `notes`。沉默偏差 = 门禁红。
14. **约束文件不进浏览器包**：`design/constraints.ts` 只被 `loadProject` 读取；区间以 `demo.simulate{ticks,runs,bots}` 的报告为依据，note 写数字。
15. **表现别再"凑"**（都是 T6 加的 L0 能力，可选键不写不进哈希）：受击闪白 / 无敌变色 / 淡出用 `Visual.tint` / `Visual.alpha`（不要换 key 或缩放）；鼠标瞄准 / 悬停读 `world.input.mouse`（`{x,y} | null`，WebInput 没按下也采样，离开画布 = null）；别的粒子配置用 `Emitter.config`（逐字段覆盖预设，**复用同一个对象** —— configOf 按对象身份记忆化）；震屏 / tween 表现放 `mountDemo({ onFrame: ({ world, renderer, dt }) => … })`（不要自己开第三个 rAF 循环）；tween 要能回滚：`manager.restore(snapshot)`（同一个 TweenManager 实例内，快照是纯数据，可与 `world.snapshot()` 存在一起）。
16. **画布内文字**：默认 `text`（PIXI.Text，依赖系统字体，无头环境只有 ASCII 可靠）；要不依赖字体、每帧变也不重新栅格化 → `{ type: 'bitmapText', scale: 2, align: 'left' }`（内置 3×5 字模：数字 / 大写 / 常用标点，小写自动转大写）；**中文**：`neg font bake --font "SimSun" --size 12 --chars "…" --as zh12` 把用到的字烘焙进 `data/fonts.yaml`（content.ts 登记 `fonts: FontFile`，`mountDemo({ fonts: parseFontFile(fontsJson) })`，视图写 `font: 'zh12'`）；有 BMFont（.fnt + png）就 `neg font import`（图集字体，页图片走资产管线）。字模是提交的数据，运行时零字体依赖。
17. **瓦片贴图**：关卡 tileset 写 `image: <forge key>.png`（如 terrain.png → 键 terrain：整张精灵表按 tileSourceRect 切，或 sliceSheet 的帧 terrain_<id>）→ `TileLayer` 实体一个就画整层；没有贴图才退回调色板纯色。带贴图的卷轴游戏不要再每格一个精灵实体（climb-peak 曾因此 710 个实体）。
18. **平衡报告与大数据文件**：`demo.simulate.metrics: ['score', 'wave', …]` 是报告列的白名单（约束用到的指标必须在里面，否则 validate 报 actual null；不写 = 全部公开键，180+ 列不可读）；关卡这类 JSON 放 `data/` 下并在 `content.ts` 的 `schemas` 里登记（如 `'levels/peak01': Level`）→ 浏览器侧编译期校验 + 热重载，页面不用手动 safeParse。
19. **间接写法同样被禁**（外部评审补的洞）：`globalThis.Math.random()`、`const M = Math; M.random()`、`new Date().getTime()`、`(0, Date).now()`、`eval` / `Function`、`Promise` / `async` / `await`、动态 `import()`、`Reflect` / `Proxy` 在模拟层（engine、demo / 游戏逻辑）eslint 直接红 —— 别在 lint 报错之后换一种写法绕，那是同一种东西。字符串拼接出来的动态访问 eslint 拦不住，但 l0 测试进程里有运行时陷阱（`tools/l0-trap.mjs`）：模拟层源码真的调到墙钟 / 非种子随机，用例失败并指出文件。demo / 游戏逻辑层值导入 `@neg/core-api` 也红（只能 `import type { DemoDef }`；`design/constraints.ts` 是 Node 侧文件，不受此限）。
20. **平台游戏四件套别自己造**（T9）：单向平台 = `Collider.oneWay: true`（从下面顶穿、落回站住；↓+跳 `ctrl.dropThrough()`）；移动平台 = `MovingPlatform` 组件（模板里要有默认值 —— `spawnFrom` 只合并模板里有的组件）+ `platformSystem()` 放场景第一个系统（pre 阶段），路径写绝对坐标，起跳时 `platformUnder(world, id)` 拿速度继承；触发区 = `Collider.sensor: true`（只发事件，`payload.sensor` 时别做碰撞响应）；视线 / 激光 / 落点 = `raycast / raycastAll(world, { x, y, dx, dy, maxDist }, mask)`（方向不必归一化，dist 按方向长度计）。
21. **组件数据是 JSON 可往返的纯数据，写入时就校验**：`spawn / add / spawnFrom` 里出现 NaN / Infinity / 函数 / 类实例 / Map / Date / 循环引用 → 抛错并指出位置（曾静默进快照，restore 后失真）。可选键不写就不进哈希（写 `undefined` 也行：JSON 往返会去掉它）；`world.query` 最多 4 个组件（多了抛错，曾静默丢弃第 5 个）。

## 常见错误

| 错误 | 症状 | 正确 |
|---|---|---|
| 在 demo.ts 里 import `@neg/core-api` 的值 | 浏览器 "Invalid or unexpected token" | 只 `import type` |
| `configOf` 式派生配置每次新对象 | 系统误判"配置变了"每 tick 重建 | 按参数记忆化 |
| 帧推进不容浮点误差 | 换帧晚 1 tick，probe 数字对不上 | `1e-9` 容差（animation 已处理） |
| 把 sink 名 / 粒子数放公开键 | 浏览器与无头哈希不一致 | 放 `_` 私有键 |
| `world.query(Position, Foe, (id, p) => { best = p })` 之后用 `best` | TS 的控制流看不见回调赋值 → `best` 收窄成 `never`（TS2339 ×5） | 先收集到数组再取 `found[0]`（或 `findTagged` 这类辅助函数） |
| 波次 / 生成类游戏的压力负载没有封顶 | soak 把"负载在涨"当成场景树泄漏（红） | `demo.stress` 的负载要能到**稳态**（封顶在场数量），soak 才查得出泄漏 |
| 页面要震屏 / 每帧做表现 | 自己再开一个 FixedStepLoop（第三个 rAF 循环） | `mountDemo({ onFrame: ({ world, renderer, dt }) => … })` |
