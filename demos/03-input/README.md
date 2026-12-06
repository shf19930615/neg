# 03-input — 输入：键盘 / 指针 / 边沿 / 手势

覆盖模块：`input`（输入快照 + 手势识别）。

- 浏览器：`neg dev --demo 03-input` → 在画布上 tap（绿点）/ 长按（粉环）/ 滑动（蓝箭头）/ 双指捏合（紫方块缩放）；WASD 移动光标；空格闪白。HUD 列出轴、按住、本 tick 边沿、手势列表
- 无头：`neg probe --demo 03-input` → `gestures_scripted`（脚本化指针复现四种手势）/ `recognize_pure` / `keyboard_edges` / `pointers_and_blocking`
- 手势时间基是 tick（不是墙钟），所以 bot 可以确定性地做手势：`tapper` / `holder`
- 截图：`neg screenshot --demo 03-input` / `neg visual-diff --demo 03-input --update`

API 覆盖表见文末（由 `neg coverage --write` 生成，同时写入 `api.json`）。

<!-- neg:api:start -->
## API 覆盖（由 `neg coverage --write` 生成，勿手改）

| 模块 | 导出（✓ = 本 demo 触及；多 demo 共同认领的模块这里只显示本 demo 触及的部分） |
|---|---|
| `input` | 26/26：✓ Axes、✓ BUTTONS、✓ ButtonName、✓ DEFAULT_GESTURE_CONFIG、✓ GESTURE_EVENT、✓ Gesture、✓ GestureConfig、✓ GestureState、✓ GestureTrack、✓ GestureType、✓ HoverState、✓ InputManager、✓ InputSnapshot、✓ InputState、✓ PartialInput、✓ PointerInput、✓ PointerState、✓ clonePartial、✓ emptyGestureState、✓ gestureSystem、✓ gestureTrackOf、✓ isEmptyInput、✓ isIdleInput、✓ pointersIn、✓ recognizeGestures、✓ zeroInput |
<!-- neg:api:end -->
