# 09-camera — Camera：跟随 / 钳位 / 世界↔屏幕

覆盖模块：`camera`（12 个导出 + Camera 组件）。

- 浏览器：`neg dev --demo 09-camera` → 1200×600 的世界，40 个蓝点 + 两个角落标记；主相机指数平滑跟随黄色玩家并钳在世界边界内（走到角落看它停下）；WASD 移动，`C`/`V`（按钮 x / y）缩放；右上角小地图（zoom 0.12 看整张世界）和左下角画中画（跟着右下角标记，zoom 2）是真实的多相机合成：render-pixi 把主相机直接画到画布，其余相机各渲染进 RenderTexture 贴到自己的视口（不依赖 GL viewport/scissor）
- 无头：`neg probe --demo 09-camera` → `priority_and_follow` / `clamp_at_corner`（四角 + 缩放）/ `coordinates`（worldToScreen / screenToWorld / viewportRect）/ `follow_math_and_hash`（帧率无关、硬跟随、进哈希）
- 截图：`neg screenshot --demo 09-camera` / `neg visual-diff --demo 09-camera --update`

API 覆盖表见文末（由 `neg coverage --write` 生成，同时写入 `api.json`）。

<!-- neg:api:start -->
## API 覆盖（由 `neg coverage --write` 生成，勿手改）

| 模块 | 导出（✓ = 本 demo 触及；多 demo 共同认领的模块这里只显示本 demo 触及的部分） |
|---|---|
| `camera` | 14/14：✓ Camera、✓ CameraData、✓ CameraEntry、✓ CameraSet、✓ activeCamera、✓ cameraFollow、✓ cameraSet、✓ cameraSystem、✓ camerasOf、✓ clampCamera、✓ cullRect、✓ screenToWorld、✓ viewportRect、✓ worldToScreen |
<!-- neg:api:end -->
