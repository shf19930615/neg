# 11-animation — Animation：帧索引 / clip 切换 / speedScale / 非循环

覆盖模块：`animation`。

- 浏览器：`neg dev --demo 11-animation` → 四个角色各播一个 clip，下方一排"帧槽"高亮当前帧；hero 可按 C / V / P（按钮 x / y / start）切 walk / spin / idle，X（按钮 b）切 speedScale（0.5 → 1 → 2），空格（按钮 a）让木桩播非循环的 hit（播完 1 s 自动重播）
- 无头：`neg probe --demo 11-animation` → `frame_sequence_exact`（walk fps 12：每 5 tick 换帧、60 tick 换 11 次、循环回 0、累加误差不漂移）/ `nonloop_once`（hit 在第 30 tick 播完停末帧，anim:end 只发 1 次）/ `auto_replay`（播完 60 tick 自动重播）/ `speed_scale`（×2 时 10 tick 走 4 帧）/ `animator_api`（Animator 工厂 / advanceAnimator / playAnimator / clipDuration）
- clip 表在 `data/animations.yaml`（`animationSystem` 读 `world.data.get('animations')`）；结束计数用边沿检测镜像进 blackboard 公开键（进哈希）
- 截图：`neg screenshot --demo 11-animation` / `neg visual-diff --demo 11-animation --update`

API 覆盖表见文末（由 `neg coverage --write` 生成，同时写入 `api.json`）。

<!-- neg:api:start -->
## API 覆盖（由 `neg coverage --write` 生成，勿手改）

| 模块 | 导出（✓ = 本 demo 触及；多 demo 共同认领的模块这里只显示本 demo 触及的部分） |
|---|---|
| `animation` | 8/8：✓ ANIM_END_EVENT、✓ Animator、✓ AnimatorData、✓ Clip、✓ advanceAnimator、✓ animationSystem、✓ clipDuration、✓ playAnimator |
<!-- neg:api:end -->
