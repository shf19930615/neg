/**
 * @neg/shell —— 浏览器壳（平台层 / 表现层之上、项目之下）：canvas + 验收指南 + HUD + "API 覆盖"面板 + window.__neg 调试句柄 + yaml 热重载。
 * 仓库内的 demos/、games/ 与仓库外的项目（neg init）用的是同一份：neg screenshot / stress / ship 依赖的页面契约
 * （<canvas id="game">、window.__neg.isReady / stepTo / stats）只在这里实现一次。
 * 样式：`import '@neg/shell/style.css'`（或 <link>）。
 */
export { mountDemo, mountGame, applyFit, type ShellOptions, type Shell } from './shell'
export { renderGuide, type GuideDef } from './guide'
export { renderApiPanel, type ApiInfo, type ApiExport } from './panel'
export { renderHud, type HudRow } from './hud'
