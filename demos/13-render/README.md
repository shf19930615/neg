# 13-render — Render：buildFrame 剔除 / 排序 / 文字 / 120 精灵

覆盖模块：`render`、`@neg/render-pixi`。

- 浏览器：`neg dev --demo 13-render` → 120 个精灵铺满 800×600（棋盘交错两层 z）+ 10 个文字标签 + 3 行屏幕层 HUD + 带火焰尾迹的 hero；方向键移动，相机跟随，HUD 实时显示 buildFrame 的 visible / culled / texts 与渲染器的 visible / batches；按 C 关闭 / 开启剔除（`renderer.cullMargin`）对比画面
- 无头：`neg probe --demo 13-render` → `frame_accounting`（visible + culled = total 135、与 cullRect ± 64 手算一致、z/id 排序与 sortKey 单调、HUD 文字样式来自 Text 组件）/ `culling_follows_camera`（相机到角落与 zoom 2 时与手算一致、margin 1e9 零剔除）/ `interpolation_and_text`（alpha 0 / 0.5 / 1 插值、Text.dx/dy、compareItems / sortKey）
- 表现层（`@neg/render-pixi`）：`PixiRenderer.sync` 用 `buildFrame` 剔除 + 排序，`Text` 组件 → PIXI.Text，`ParticleViews` 画粒子；`RenderStats` 含 culled / texts
- 截图：`neg screenshot --demo 13-render` / `neg visual-diff --demo 13-render --update`

API 覆盖表见文末（由 `neg coverage --write` 生成，同时写入 `api.json`）。

<!-- neg:api:start -->
## API 覆盖（由 `neg coverage --write` 生成，勿手改）

| 模块 | 导出（✓ = 本 demo 触及；多 demo 共同认领的模块这里只显示本 demo 触及的部分） |
|---|---|
| `render` | 42/42：✓ AtlasGlyph、✓ BUILTIN_FONT、✓ BUILTIN_FONT_NAME、✓ BitmapFont、✓ BitmapTextAlign、✓ BitmapTextSize、✓ BmFontFile、✓ FONT_3X5、✓ FONT_GAP、✓ FONT_HEIGHT、✓ FONT_LINE_GAP、✓ FONT_WIDTH、✓ FontFileData、✓ FrameItem、✓ FrameStats、✓ ItemSpace、✓ MISSING_GLYPH、✓ PIXEL_ON、✓ Text、✓ TextData、✓ VisualRegistry、✓ VisualSpec、✓ bitmapTextPixels、✓ bitmapTextSize、✓ bmFontToFont、✓ buildFrame、✓ compareItems、✓ fontAtlasRects、✓ fontGlyph、✓ fontGlyphRows、✓ fontHasGlyph、✓ fontLineHeight、✓ fontTextPixels、✓ fontTextSize、✓ glyphAdvance、✓ glyphRows、✓ glyphTextureKey、✓ hasGlyph、✓ missingRows、✓ parseBmFont、✓ parseFontFile、✓ sortKey |
| `@neg/render-pixi` | 5/10：· DEFAULT_TILE_PALETTE、✓ ParticleViews、✓ PixiRenderer、· PixiRendererOptions、· RenderStats、✓ TextureStore、· TileLayerViews、· TilePalette、✓ VisualRegistry、✓ VisualSpec |
<!-- neg:api:end -->
