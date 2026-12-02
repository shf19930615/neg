# 09-camera — Camera：跟随 / 钳位 / 世界↔屏幕

覆盖模块：`camera`（12 个导出 + Camera 组件）。

- 浏览器：`neg dev --demo 09-camera` → 1200×600 的世界，40 个蓝点 + 两个角落标记；主相机指数平滑跟随黄色玩家并钳在世界边界内（走到角落看它停下）；WASD 移动，`X`/`Y` 缩放；右上角的小地图视口只画了外框（多相机视口合成属于表现层，render-pixi 目前只应用活动相机 —— 诚实标注）
- 无头：`neg probe --demo 09-camera` → `priority_and_follow` / `clamp_at_corner`（四角 + 缩放）/ `coordinates`（worldToScreen / screenToWorld / viewportRect）/ `follow_math_and_hash`（帧率无关、硬跟随、进哈希）
- 截图：`neg screenshot --demo 09-camera` / `neg visual-diff --demo 09-camera --update`

API 覆盖表由 `neg coverage --write` 生成到 `api.json`。
