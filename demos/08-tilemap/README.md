# 08-tilemap — Tilemap：Tiled 地图

覆盖模块：`tilemap`（16 个导出 + TileLayer 组件）。

- 数据：`data/levels/level01.json`（Tiled 导出，25×15，16px 瓦片；ground / blocks / deco 三层；一块动画瓦片）+ `tuning.blocks`（列, 行）在 setup 时写进 blocks 层 —— 数据驱动的实心格
- 浏览器：`neg dev --demo 08-tilemap` → 瓦片按相机范围绘制；玩家（←→ / 空格）在地面瓦片上走跳，被台阶挡住、跳上去、撞两格高的墙不穿透；吃 2 枚金币结束
- 无头：`neg probe --demo 08-tilemap` → `parse`（解析 / 翻转位 / gid 范围 / 源矩形）/ `colliders`（实心格 OR → 贪心合并 → 静态索引）/ `walk_and_wall`（**阻挡探针**：不跳就被台阶挡住）/ `jump_onto_step` / `range_and_anim`
- 截图：`neg screenshot --demo 08-tilemap` / `neg visual-diff --demo 08-tilemap --update`

API 覆盖表见文末（由 `neg coverage --write` 生成，同时写入 `api.json`）。

<!-- neg:api:start -->
## API 覆盖（由 `neg coverage --write` 生成，勿手改）

| 模块 | 导出（✓ = 本 demo 触及；多 demo 共同认领的模块这里只显示本 demo 触及的部分） |
|---|---|
| `tilemap` | 25/25：✓ ColliderSpec、✓ FLIP_D、✓ FLIP_H、✓ FLIP_V、✓ GID_MASK、✓ ParseOptions、✓ SolidOptions、✓ TileAnimation、✓ TileLayer、✓ TileLayerData、✓ TileRange、✓ TiledLayer、✓ TiledMap、✓ TiledTileset、✓ buildTileColliders、✓ flipsOf、✓ gidOf、✓ gidRange、✓ isSolidTile、✓ mergeSolidRects、✓ parseTiledMap、✓ solidGrid、✓ tileAnimationFrame、✓ tileRangeOf、✓ tileSourceRect |
| `@neg/render-pixi` | 5/10：✓ DEFAULT_TILE_PALETTE、· ParticleViews、· PixiRenderer、· PixiRendererOptions、· RenderStats、· TextureStore、✓ TileLayerViews、✓ TilePalette、✓ VisualRegistry、✓ VisualSpec |
| `@neg/content` | 3/10：· FontFile、· FontFileData、✓ SchemaMap、· dataKey、· formatZodError、✓ loadDataDir、✓ loadDataFile、· loadYamlFile、· parseYaml、· validateData |
<!-- neg:api:end -->
