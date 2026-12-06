# lights-out — 引擎适合度记录

规则：做游戏**不改引擎源码**（packages/、demos/、games/_shared）。每次"不得不改"或"别扭"记一行；这就是引擎的真实分数。
本次：引擎源码改动 **0** 次；下面每一条都给了绕过方式与最小改动建议。

| # | 阶段 | 类型（bug / 别扭 / 缺能力 / 文档） | 发生了什么 | 绕过方式 | 建议 |
|---|---|---|---|---|---|
| 1 | playtest | **bug**（world） | `World.restore()` 用 `new Map(entries)` 重建组件存储，不克隆 → restore 之后活动实体的数据对象**就是快照里的对象**。同一个快照 restore 第二次（中间改过局面）拿到的是被改过的状态：snapshot_rollback 探针里第二次 restore 后 9 盏灯全是灭的（快照被第一次 restore 之后的点击污染）。demos 的 snapshot→restore 探针只 restore 一次，所以从没暴露 | 每个"分支"在刚 restore、尚未改动时再 `snapshot()` 一份新副本（快照当一次性用） | `restore()` 里 `this.stores.set(name, new Map(entries.map(([id, d]) => [id, clonePlain(d)])))`；MCP 会话调试器（neg_session_restore）同样会踩到 |
| 2 | build | **bug**（ui） | 一帧之内 down+up 的快速点击（`WebInput` 把它采样成一个 `down:false` 的 released 指针，`InputManager` 标 `pressed`）：`dispatchUi` 对它发 `ui:down` 并把**已经抬起**的指针写进 capture，下一 tick 发现指针不在了就静默删掉 —— 永远没有 `ui:up` / `ui:tap`，`ButtonState` 卡在 pressed。真人极快点一下 / 自动化点击 = 按钮没反应 | 动作在 `tap` 触发；若 `down` 事件对应的指针已经抬起就在 `down` 时触发并记下 pointerId 防重；按压视觉用 `Btn.lastDown` + flashTicks（纯函数）而不是 ButtonState | `dispatchUi` 遇到 `!ptr.down && ptr.pressed` 时不要 capture，直接连发 down → up → tap（仍在控件内）或 cancel |
| 3 | playtest / stress | **bug**（content/vite + 共享 dev server） | games/ 共用一个 vite dev server，`negContent.handleHotUpdate` 对**任何**游戏的 `data/*.yaml` 变更都 `ws.send({ event: 'neg:content', data: { key, value } })`，payload 没有游戏 / 文件标识；壳无条件 `game.reloadKey(key, value)` → 另一个会话改它自己的 tuning.yaml 时，本页的 `tuning` 被换成别人的 → `reading 'maxCell'` 崩 → `neg stress --seconds 5` 随机红（`--seconds 2` 又绿） | web/main.ts 再注册一个 `neg:content` 处理器（在壳之后运行）：payload 的结构与本游戏静态数据不同就立刻换回静态值 | payload 带 `file`（或 game id），壳只接受本游戏的；或 dev server 按目标游戏目录收窄 `server.watch.ignore` |
| 4 | build | 别扭（tween） | `TweenManager` 的状态不进快照（文档写明），所以任何由 tween 驱动、又要镜像进组件（进哈希）的动画都无法 restore；要在 L0 用引擎 tween 做过关动画，必须自己写"重建 + 寻址" | `syncTweens`：私有记忆 `builtFor` / `updatedTo` 检测不连续 → new TweenManager → 按 (tick − winTick) 逐步 `update(fixedDt)` 寻址（同一串浮点加法 → 逐 tick 哈希一致，探针已证） | `Tween.seek(elapsed)` / `TweenManager.snapshot()/restore()`，或数据化 tween（spec 进 world.data + `tweenSystem`）让 L0 tween 可回放 |
| 5 | build | 别扭（render） | `VisualSpec.sprite.w/h` 被 render-pixi 忽略：`sprite.width = size.w` 之后 `display.scale.set(Visual.scale × 1)` 又把它覆盖 → 精灵永远 = 纹理尺寸 × Visual.scale。脚手架 view.ts 写的 `{ type: 'sprite', w: 16, h: 16 }` 看着像"按 16×16 画"，其实只是碰巧等于纹理尺寸 | 格子的 `Visual.scale = 边长 / tuning.fx.texture`（每 tick 由 fx 系统写） | 像 circle 那样给 sprite 算 `baseScale = spec.w / texture.width`，或者从 spec 里删掉 w/h 并在文档写明"精灵尺寸 = 纹理 × scale" |
| 6 | build | 别扭（ui） | `uiSystem(root)` 的 root 在模块加载时就固定，不能来自 `data/tuning.yaml`（scene 定义时还没有 world）→ `ROOT` 常量与 `tuning.view` 重复一份，改 view 尺寸两处要同步 | 常量 + 注释；zod 里 view 固定 400×300 | `uiSystem(() => Rect)` 或让 ui 系统从 `world.data` 读 root（键名可配） |
| 7 | build | 缺能力 / 文档（render） | 画面内文字是 PIXI.Text + monospace：中文会走系统字体回退，无头 Chromium 不一定有中文字体 → 画布里的 UI 文案只能用 ASCII（CLEAR! / Moves / Undo），中文只能放在 DOM 的 HUD 里 | 画布内全英文，中文在 HUD / 验收指南（DOM） | 文档写明；长期：位图字体 / 资产管线出字模，或壳提供 DOM HUD 的布局能力 |
| 8 | asset | 文档 | 内置 `bgm` 配方的 `bpm` 必须让"每和弦秒数 / 拍长"是整数，否则最后一个音在循环点被截断：bpm 96 → `loopSeamJump 0.352 > 0.1`，错误只说"循环有咔哒声"，看不出原因 | 换 bpm 60（4 s 循环 → 60 / 120 / 240 都过） | `/asset` 技能与 `AUDIO_GENERATORS.bgm` 注释写明约束；或在 chiptune() 里按 loop 长度自动吸附 bpm |
| 9 | asset | 文档 | forge 的 key 只允许 `^[a-z0-9][a-z0-9_-]*$`：`bulbOn` 被 schema 拒绝，报错只有 `images.0.key — Invalid`，没说规则 | 全部小写 `bulb_on` | zod 的 regex 错误信息带上规则（`z.string().regex(KEY_RE, '小写字母 / 数字 / _ / -')`） |
| 10 | build | 别扭（probe） | `defineProbe({ inputs })` 是静态数组，在 setup 之前就要知道坐标；格子中心要由 tuning + 关卡尺寸算出来 → 没法用 ScriptedInput 点格子 | 探针里用 `world.setInput(指针) + world.step()` 手动驱动（仍是真实输入路径），按钮那一条用 `uiEvents` 对账 | 允许 `inputs: (world) => ScriptedInput[]`（setup 之后求值），或 `type: 'pointer'` 支持 `cell: [r, c]` 之类的具名目标 |
| 11 | playtest | 别扭（壳） | 壳在 `ready` 里先 `render(0)` 再轮到游戏上传纹理 → 每次加载首帧必是品红占位 + 两条 `console.warn texture missing`（截图工具不看 warn，但人看控制台会误以为资源没接上） | 接受；`refresh()` 在上传后立刻调用 | `ShellOptions` 加 `beforeFirstFrame?: (textures: TextureStore) => void`，让游戏在首帧前上传 |
| 12 | 工具 | 文档 | `corepack pnpm neg <cmd>` 会把 `$ node packages/tools/dist/cli.js …` 回显到 stdout（pnpm 的脚本回显），"所有输出单行 JSON" 的契约在 pnpm 这一层被破坏，脚本解析得先去掉第一行 | 直接 `node packages/tools/dist/cli.js --root . <cmd>` | README 命令表注明，或 `neg` 脚本加 `--silent`（pnpm `--silent` 抑制回显） |
| 13 | 工具 | 缺能力 | `neg simulate --all` / `neg validate --all` 只遍历 demos（`listDemos`），不认 `--games`；游戏的批量模拟 / 校验要逐个 `--game` 跑 | 逐个跑 | `--all` 尊重 `--games`（像 probe / screenshot / stress 那样） |
| 14 | 并发环境 | 噪声（非引擎问题） | 另两个会话同时在做 climb-peak / swarm-arena：`tsc -p games/*.json` 与 `games/_shared/games.test.ts` 会把它们的半成品错误带进我的门禁输出（swarm-arena 的 wave_spawn / stress_load 探针、climb-peak 的 score_mean 约束）；重试后 lights-out 自己的条目全绿 | 只看指向 games/lights-out 的错误 | —（编排者统一跑时它们已完成） |

## 统计（由做游戏的会话填写）
- 首次可玩耗时：约 45 个工具轮次（读文档 / demo 12 → 脚手架 + 关卡数据生成 10 → demo/bots/probes/web 8 → 调试 8 → 第一次 `neg probe` 10/10 全绿 + 截图人眼确认 ≈ 第 45 轮；到全部门禁绿 ≈ 75 轮）
- 引擎源码改动次数（目标 0）：**0**
- 门禁第一次就绿：probe ☐（第一次 10 条里 5 条红：3 条是我的期望写错，2 条暴露了引擎 bug #1 / #2）· simulate ☑ · validate ☑（18/18，unfalsifiable 空）· screenshot ☑（健康 ✓）· visual-diff ☑（基线 + 0 像素）· stress ☐（第一次因 #3 随机红，加防护后 ✓）· ship（未跑，由编排者统一跑）
- 真人试玩 10 分钟发现的 bug 数（引擎导致的 / 游戏导致的）：Playwright 真鼠标直播会话（过关 / 自动进入下一关 / Undo / Reset / 快速点击 / 关卡按钮 / Sound / 刷新后进度仍在 / 页面内 10 个 probe）—— 游戏 bug 0；引擎 / 工具导致的 2（#2 的快速点击、#3 的热重载串台），都在会话里被绕过
- 对引擎的建议 Top 3：
  1. 修 `World.restore()` 的别名问题（#1）并给 tween 一个可寻址 / 可快照的 API（#4）—— 这两个决定"无头确定性"能不能覆盖动画与分支调试
  2. 修 `dispatchUi` 对一帧内 down+up 的处理（#2）；共享 dev server 的热重载要带游戏标识（#3）
  3. 让 render-pixi 尊重 `VisualSpec.sprite.w/h`（#5）并在 ShellOptions 里给一个首帧前的纹理钩子（#11）；probe 的 `inputs` 允许延迟求值（#10）

## 收尾备注（编排者，T6"摩擦清零"）

上面每一条是做游戏当时的记录，保留原样。之后按这张表改了引擎（每条都有回归测试）：

| # | 状态 | 现在怎么做 |
|---|---|---|
| 1 2 3 | 已修 | restore 克隆 / 快速点击补 up + tap / 热重载带 project（本文件的探针 `ui_button_hit_block` 已按修复后的行为改写） |
| 4 | 已修 | `TweenManager.snapshot()` / `restore(s)`：活动 tween 的状态是纯数据，`world.restore()` 之后直接回滚，不必"重建 + 逐步寻址"（本游戏的 syncTweens 仍能用，新游戏不必再这么写） |
| 5 | 已修 | 精灵按 `spec.w/h ÷ 纹理` 缩放；没写 w/h = 纹理原尺寸（不看 Collider） |
| 6 13 | 已修 | `uiSystem((world) => root)`；`simulate / validate --all --games` |
| 7 | 部分 | 画布内文字有了不依赖系统字体的 `bitmapText`（3×5 字模：数字 / 大写 / 标点）；中文仍需要字模资产 |
| 8 9 12 | 已修 | bpm 吸附 / key 正则进错误信息 / README 注明 `pnpm --silent` |
| 10 11 | 已修 | probe `inputs` 可为函数；`mountDemo({ beforeFirstFrame })` |
| 14 | 说明 | 多个会话并发跑门禁的噪声：已写进 /ship 技能（性能门禁串行、别人跑门禁时不重建 dist） |
