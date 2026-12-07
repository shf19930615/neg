# 00-smoke — harness 冒烟

覆盖模块：`@neg/platform`、`@neg/render-pixi`、`@neg/content`、`@neg/content/vite`。

- 浏览器：`neg dev --demo 00-smoke` → 自转方块 + 静态圆 + 棋盘格精灵；HUD 右侧列出平台/渲染状态；"API 覆盖"面板来自 `api.json`
- 无头：`neg probe --demo 00-smoke`（自转累计、位移速度、方向键→轴映射）
- 截图：`neg screenshot --demo 00-smoke` / `neg visual-diff --demo 00-smoke [--update]`

| 文件 | 作用 |
|---|---|
| `demo.ts` | `DemoDef`：场景 + 视觉 + bots + probes + 截图参数 |
| `bots.ts` | 确定性 bot（spinner / drifter） |
| `probes.ts` | 无头验收 |
| `view.ts` | VisualRegistry（纯数据） |
| `content.ts` | zod schema（yaml 校验，Node 与 vite 同一套） |
| `web/main.ts` | 浏览器入口：mountDemo + 平台层/渲染层 API 使用 |
| `web/platform.ts` | `@neg/platform` 全部接口的适配器速查 |
| `test/` | probes + 内容层 Node API |

API 覆盖表见文末（由 `neg coverage --write` 生成，同时写入 `api.json`）。

<!-- neg:api:start -->
## API 覆盖（由 `neg coverage --write` 生成，勿手改）

| 模块 | 导出（✓ = 本 demo 触及；多 demo 共同认领的模块这里只显示本 demo 触及的部分） |
|---|---|
| `@neg/platform` | 29/38：✓ AnalyticsBridge、✓ AudioBridge、· AudioBufferLike、· AudioBufferSourceLike、· AudioContextFactory、· AudioContextLike、· AudioNodeLike、✓ BotLike、✓ CanvasLike、✓ FixedStepLoop、✓ FrameTimes、· GainLike、✓ Game、✓ GameOptions、✓ InputBridge、✓ KEY_AXES、✓ KEY_BUTTONS、✓ KeyLike、✓ LifecycleBridge、✓ ListenerTarget、✓ PerfStats、✓ PerfStatsLike、✓ Platform、✓ PlatformEnv、✓ PointerLike、✓ Renderer、✓ StorageBridge、✓ StorageLike、· WebAudio、· WebAudioOptions、✓ WebInput、✓ WebPlatform、✓ WebPlatformOptions、✓ WebStorage、✓ WindowLike、· browserAudioContext、✓ silentAudio、✓ startGame |
| `@neg/render-pixi` | 7/10：· DEFAULT_TILE_PALETTE、· ParticleViews、✓ PixiRenderer、✓ PixiRendererOptions、✓ RenderStats、✓ TextureStore、· TileLayerViews、✓ TilePalette、✓ VisualRegistry、✓ VisualSpec |
| `@neg/content` | 9/10：✓ FontFile、✓ FontFileData、✓ SchemaMap、✓ dataKey、✓ formatZodError、✓ loadDataDir、· loadDataFile、✓ loadYamlFile、✓ parseYaml、✓ validateData |
| `@neg/content/vite` | 2/2：✓ NegContentOptions、✓ negContent |
<!-- neg:api:end -->
