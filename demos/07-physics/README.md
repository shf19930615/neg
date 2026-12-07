# 07-physics — Physics：CharacterController2D

覆盖模块：`physics`。

- 浏览器：`neg dev --demo 07-physics` → 平台跳跃（←→ 移动、空格跳；短按矮跳、长按满跳；走出平台后 0.1s 内仍可跳；落地前 0.12s 内按跳会在落地时起跳）；撞右侧矮墙不会穿透；顶部的俯视圆点在两根柱子间来回（TopDownController2D）。吃 3 枚金币结束
- 无头：`neg probe --demo 07-physics` → eg 的手感四件套（满跳 ≈ 106.8 ∈ [100,115]、短按 < 80、土狼时间、跳跃缓冲）+ `no_tunneling` + `falls_to_ground` + `controller_api`
- 截图：`neg screenshot --demo 07-physics` / `neg visual-diff --demo 07-physics --update`

API 覆盖表见文末（由 `neg coverage --write` 生成，同时写入 `api.json`）。

<!-- neg:api:start -->
## API 覆盖（由 `neg coverage --write` 生成，勿手改）

| 模块 | 导出（✓ = 本 demo 触及；多 demo 共同认领的模块这里只显示本 demo 触及的部分） |
|---|---|
| `physics` | 13/13：✓ CharacterController2D、✓ CharacterControllerOptions、✓ CharacterState、✓ CharacterStateData、✓ DEFAULT_CHARACTER_OPTIONS、✓ MoveResult、✓ MovingPlatform、✓ MovingPlatformData、✓ PlatformInfo、✓ TopDownController2D、✓ advancePlatforms、✓ platformSystem、✓ platformUnder |
<!-- neg:api:end -->
