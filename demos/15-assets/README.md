# 15-assets — Assets：清单校验 / 占位符 / 图集 / 合成音效 / 存储

覆盖模块：`assets`、`@neg/render-pixi`。

- 浏览器：`neg dev --demo 15-assets` → 三个占位符（checker / noise / sprite，同 seed 同像素）、4×4 精灵表切出的 16 帧（逐帧放大轮播）、货架打包的图集（底框 = 实际占用尺寸）、每帧合成音效的峰值、WAV 头信息；按空格（按钮 a）记一次点击写进 `localStorage`（带前缀），刷新页面 visits +1 仍在
- 无头：`neg probe --demo 15-assets` → `manifest_three_issues`（assets.json 预置 bad-key / duplicate-key / missing-file；修好的清单 0 问题；空对象 / 非对象 / bytes / 扩展名）/ `placeholder_determinism`（同 seed 同哈希、逐像素相等、不同 seed 不同、checker / sprite 像素与透明、像素工具）/ `sheet_and_atlas`（16 帧哈希互异、重切一致、图集无重叠且在范围内、打包确定性、overflow、帧轮播）/ `synth_wav`（每个音效 peak ≤ 音量上限、0 削波、时长；WAV 44 字节头 + 16 位；wavInfo）/ `storage_roundtrip`（MemoryStorage / PrefixStorage 往返、损坏 JSON 回默认、前缀隔离、按键写回）
- 表现层：`TextureStore.fromAtlas` 把合成的图集 `PixelBuffer` 一次上传并切出子纹理（打包 → 上传 → 子矩形的终点）；壳把 `_storage` 换成 `WebStorage` 的前缀包装
- 截图：`neg screenshot --demo 15-assets` / `neg visual-diff --demo 15-assets --update`

API 覆盖表见文末（由 `neg coverage --write` 生成，同时写入 `api.json`）。

<!-- neg:api:start -->
## API 覆盖（由 `neg coverage --write` 生成，勿手改）

| 模块 | 导出（✓ = 本 demo 触及；多 demo 共同认领的模块这里只显示本 demo 触及的部分） |
|---|---|
| `assets` | 33/33：✓ AssetEntry、✓ AssetManifest、✓ Atlas、✓ AtlasItem、✓ AtlasRect、✓ AudioAnalysis、✓ ManifestIssue、✓ ManifestIssueKind、✓ MemoryStorage、✓ PixelBuffer、✓ PlaceholderKind、✓ PlaceholderSpec、✓ PrefixStorage、✓ StorageBridge、✓ SynthKind、✓ SynthOptions、✓ WavInfo、✓ analyzeAudio、✓ atlasOverlaps、✓ createPixels、✓ encodeWav、✓ fillPixels、✓ getAlpha、✓ getPixel、✓ hashPixels、✓ makePlaceholder、✓ packAtlas、✓ pixelsEqual、✓ setPixel、✓ sliceSheet、✓ synthAudio、✓ validateManifest、✓ wavInfo |
| `@neg/render-pixi` | 2/10：· DEFAULT_TILE_PALETTE、· ParticleViews、· PixiRenderer、· PixiRendererOptions、· RenderStats、· TextureStore、· TileLayerViews、· TilePalette、✓ VisualRegistry、✓ VisualSpec |
<!-- neg:api:end -->
