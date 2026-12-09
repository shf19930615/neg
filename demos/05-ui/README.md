# 05-ui — UI：锚点布局 / 指针捕获与阻挡 / 控件状态机

覆盖模块：`ui`。

- 浏览器：`neg dev --demo 05-ui` → 面板（灰）阻挡指针；按钮（蓝，按下变深）计 clicks；滑杆可拖（填充 + 把手跟随）；开关切换颜色；面板外的空白处按住，粉点会朝指针走（世界空间不被 UI 阻挡）
- 无头：`neg probe --demo 05-ui` → `layout` / `button_click` / `button_cancel` / `slider_drag` / `toggle_tap` / `blocking` / `state_machines`
- 截图：`neg screenshot --demo 05-ui` / `neg visual-diff --demo 05-ui --update`

API 覆盖表见文末（由 `neg coverage --write` 生成，同时写入 `api.json`）。

<!-- neg:api:start -->
## API 覆盖（由 `neg coverage --write` 生成，勿手改）

| 模块 | 导出（✓ = 本 demo 触及；多 demo 共同认领的模块这里只显示本 demo 触及的部分） |
|---|---|
| `ui` | 40/40：✓ ButtonState、✓ SliderState、✓ ToggleState、✓ UI_CANCEL、✓ UI_CHANGE、✓ UI_DOWN、✓ UI_EVENTS_KEY、✓ UI_MOVE、✓ UI_TAP、✓ UI_UP、✓ UiAlign、✓ UiBox、✓ UiBoxLayout、✓ UiButton、✓ UiButtonData、✓ UiChangeEvent、✓ UiEvent、✓ UiEventType、✓ UiJustify、✓ UiRect、✓ UiRectData、✓ UiScroll、✓ UiScrollData、✓ buttonApply、✓ dispatchUi、✓ hitTest、✓ layoutChildren、✓ layoutRect、✓ layoutUi、✓ pagerWindow、✓ scrollBy、✓ scrollClamp、✓ sliderValueAt、✓ stepClamp、✓ toggleApply、✓ uiChanges、✓ uiClipRect、✓ uiEvents、✓ uiSystem、✓ uiWidgetsSystem |
<!-- neg:api:end -->
