# 10-tween — Tween：31 种缓动 / sequence·parallel / repeat·yoyo

覆盖模块：`tween`。

- 浏览器：`neg dev --demo 10-tween` → 31 个蓝点各用一种缓动在轨道上来回（repeat+yoyo）；黄点走 sequence（右 → 下 → 左）；粉点 sineInOut 来回
- 无头：`neg probe --demo 10-tween` → `easing_endpoints`（31 种 f(0)=0, f(1)=1，过冲 / 弹跳 / 指数特征）/ `gallery_motion`（linear 点 1s 走一半）/ `sequence_order`（200 tick 后 sequence 全部完成并从管理器移除）/ `manager_api`（progress / pause / resume / done / parallel / killAll / gate）
- TweenManager 放 blackboard `_` 私有键（闭包不进哈希），被插值对象每 tick 镜像进 Position（进哈希）
- 截图：`neg screenshot --demo 10-tween` / `neg visual-diff --demo 10-tween --update`

API 覆盖表见文末（由 `neg coverage --write` 生成，同时写入 `api.json`）。

<!-- neg:api:start -->
## API 覆盖（由 `neg coverage --write` 生成，勿手改）

| 模块 | 导出（✓ = 本 demo 触及；多 demo 共同认领的模块这里只显示本 demo 触及的部分） |
|---|---|
| `tween` | 11/11：✓ EASE_NAMES、✓ Tween、✓ TweenManager、✓ TweenSnapshot、✓ TweenSpec、✓ TweenState、✓ TweenTrack、✓ easings、✓ linear、✓ sampleTween、✓ tweenFinished |
<!-- neg:api:end -->
