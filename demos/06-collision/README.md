# 06-collision — Collision：检测 / 层掩码 / 流形 / 事件

覆盖模块：`collision`（12 个导出）、`spatial`（2 个导出）。

- 浏览器：`neg dev --demo 06-collision` → 10 个球在四面墙 + 两根柱子间弹跳（弹性交换法向速度）；紫色的 ghost（mask 0）谁都不碰。HUD 列出本 tick 配对数、begin/stay/end、球×球 / 墙 / 柱 计数、平均速度（能量守恒的可观测指标）
- 无头：`neg probe --demo 06-collision` → `narrowphase`（三种配对的法线与深度）/ `spatial_structures`（SpatialHash / StaticGrid / 手动 solveCollisions）/ `events_and_masks`（ghost 与静态-静态被过滤、法线单位长度）/ `ball_bounce_energy`（240 tick 后速度有上下界 —— 曾抓到反射符号错误导致的能量爆炸）/ `elastic_response`
- 引擎只检测、发事件；响应在 demo 的 `respond()` 里
- 截图：`neg screenshot --demo 06-collision` / `neg visual-diff --demo 06-collision --update`

API 覆盖表见文末（由 `neg coverage --write` 生成，同时写入 `api.json`）。

<!-- neg:api:start -->
## API 覆盖（由 `neg coverage --write` 生成，勿手改）

| 模块 | 导出（✓ = 本 demo 触及；多 demo 共同认领的模块这里只显示本 demo 触及的部分） |
|---|---|
| `collision` | 18/18：✓ COLLISION_EVENT、✓ CollisionPayload、✓ CollisionPhase、✓ Manifold、✓ PairMap、✓ PlacedShape、✓ Ray、✓ RayHit、✓ Shape、✓ collisionPairs、✓ overlap、✓ pairKey、✓ rayAabb、✓ rayCircle、✓ raycast、✓ raycastAll、✓ shapeContainsPoint、✓ solveCollisions |
| `spatial` | 2/2：✓ SpatialHash、✓ StaticGrid |
<!-- neg:api:end -->
