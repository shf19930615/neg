# 04-screen — Screen：四种适配模式 + 安全区

覆盖模块：`screen`。

- 浏览器：`neg dev --demo 04-screen` → 画布 640×480、设计 400×300；黑框 = 画布、深蓝 = 内容矩形、黄条 = 安全区、绿角 = 视图四角。按 空格 / X / C / V（按钮 `a/b/x/y`）切 contain / fitWidth / fitHeight / fixed，`→`/`↓` 循环。HUD 列出 scale / offset / view / 内容矩形 / 安全区
- 无头：`neg probe --demo 04-screen` → `modes_via_keys` / `fit_numbers`（含 800×400 非等比画布）/ `coordinate_roundtrip_and_rects` / `safe_area`
- 截图：`neg screenshot --demo 04-screen` / `neg visual-diff --demo 04-screen --update`

API 覆盖表见文末（由 `neg coverage --write` 生成，同时写入 `api.json`）。

<!-- neg:api:start -->
## API 覆盖（由 `neg coverage --write` 生成，勿手改）

| 模块 | 导出（✓ = 本 demo 触及；多 demo 共同认领的模块这里只显示本 demo 触及的部分） |
|---|---|
| `screen` | 8/8：✓ SCREEN_MODES、✓ ScreenFit、✓ ScreenMode、✓ canvasToDesign、✓ computeScreen、✓ contentRect、✓ designToCanvas、✓ safeAreaToDesign |
<!-- neg:api:end -->
