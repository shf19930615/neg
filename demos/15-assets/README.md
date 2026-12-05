# 15-assets — Assets：资产锻造（forge.yaml → PNG / WAV）/ 清单 / 图集 / 预算 / 存储

覆盖模块：`assets`、`@neg/render-pixi`。

- 锻造：`data/forge.yaml` 声明 7 个资产（hero 精灵表 / tiles 瓦片集 / bg 背景 / jump·pickup·explosion 音效 / theme BGM）的 生成器 + 参数 + seed + 预算；`neg assets gen --demo 15-assets` 落盘到 `assets/`（PNG / WAV + 带哈希的 `manifest.json`，提交进仓库），联系表 / 波形图写到 `reports/assets/15-assets/` 供 AI Read 目检；`neg assets check` 读回文件对清单、重跑生成器对文件。有问题（规格 / 预算 / 延续门禁 keepFrames）一个文件都不写
- 浏览器：`neg dev --demo 15-assets` → 三个占位符、`forge.ts` 字符画生成的紫斗篷角色 6 帧轮播（当前帧放大）、瓦片集 + 背景、右侧合成图集；HUD `files 7/7 match` = 壳把 `assets/` 里的文件 fetch 回来解码后与生成结果逐哈希核对；空格 a / X b / C x 播放锻造出的音效，V y 开关 BGM；按空格同时记一次点击写进 `localStorage`（带前缀），刷新页面 visits +1 仍在
- 无头：`neg probe --demo 15-assets` → `manifest_three_issues` / `placeholder_determinism` / `forge_hero_png`（探针 alphaRatio·paletteSize·frameDiffs·bbox、预算、PNG 往返与 CRC、zlib round-trip、sheetDiff 延续、联系表）/ `tiles_atlas_compose`（内置生成器 + forgeRng 复现、composeAtlas）/ `audio_forge_budgets`（ege 阈值表 peak·rmsDb·silenceRatio·loopSeamJump、配方复现、频率吸附、混音 / 归一 / 低通 / 重采样、WAV 解码、波形图）/ `forge_manifest_continuity`（runForge 确定性、清单 diff、checkForgeManifest、坏规格 / 未知生成器 / 预算失败）/ `sfx_playthrough` / `storage_roundtrip`
- 表现层：`TextureStore.fromAtlas` 把合成的图集一次上传并切出子纹理；WAV 样本按真实采样率（22050）经 `WebAudio.load(key, samples, sampleRate)` 重采样进 AudioContext

API 覆盖表见文末（由 `neg coverage --write` 生成，同时写入 `api.json`）。

<!-- neg:api:start -->
## API 覆盖（由 `neg coverage --write` 生成，勿手改）

| 模块 | 导出（✓ = 本 demo 触及；多 demo 共同认领的模块这里只显示本 demo 触及的部分） |
|---|---|
| `assets` | 82/82：✓ AUDIO_BUDGETS、✓ AUDIO_GENERATORS、✓ AssetEntry、✓ AssetManifest、✓ Atlas、✓ AtlasItem、✓ AtlasRect、✓ AudioAnalysis、✓ AudioAssetSpec、✓ AudioBudget、✓ AudioGen、✓ AudioGenContext、✓ DecodedWav、✓ FORGE_GENERATORS、✓ ForgeManifest、✓ ForgeManifestEntry、✓ ForgeOptions、✓ ForgeResult、✓ ForgeSpec、✓ GeneratedAudio、✓ GeneratedImage、✓ ImageAssetSpec、✓ ImageBudget、✓ ImageGen、✓ ImageGenContext、✓ ImageProbe、✓ ManifestDiff、✓ ManifestIssue、✓ ManifestIssueKind、✓ MelodyOptions、✓ MemoryStorage、✓ NoteSpec、✓ PixelBuffer、✓ PlaceholderKind、✓ PlaceholderSpec、✓ PrefixStorage、✓ StorageBridge、✓ SynthKind、✓ SynthOptions、✓ WavInfo、✓ analyzeAudio、✓ atlasOverlaps、✓ checkAudioBudget、✓ checkForgeManifest、✓ checkImageBudget、✓ composeAtlas、✓ contactSheet、✓ crc32、✓ createPixels、✓ decodePng、✓ decodeWav、✓ deflateZlib、✓ diffManifests、✓ encodePng、✓ encodeWav、✓ fillPixels、✓ filterLowpass、✓ forgeRng、✓ getAlpha、✓ getPixel、✓ hashBytes、✓ hashPixels、✓ inflateZlib、✓ makePlaceholder、✓ makeSheet、✓ mergeAudioBudget、✓ mixAudio、✓ normalizeAudio、✓ packAtlas、✓ pixelsEqual、✓ probeImage、✓ resampleAudio、✓ runForge、✓ setPixel、✓ sheetDiff、✓ sliceSheet、✓ synthAudio、✓ synthMelody、✓ validateForgeSpec、✓ validateManifest、✓ wavInfo、✓ waveformImage |
| `@neg/render-pixi` | 2/10：· DEFAULT_TILE_PALETTE、· ParticleViews、· PixiRenderer、· PixiRendererOptions、· RenderStats、· TextureStore、· TileLayerViews、· TilePalette、✓ VisualRegistry、✓ VisualSpec |
<!-- neg:api:end -->
