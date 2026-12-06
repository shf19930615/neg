import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

/**
 * 纹理来自 forge（key = forge.yaml 的 key，壳用 TextureStore.fromPixels 上传）。
 * 精灵的显示大小 = 纹理尺寸 × Visual.scale（16×16 的灯泡按格子边长缩放，demo.ts 的 fx 系统每 tick 写）。
 */
const bulb_on: VisualSpec = { type: 'sprite' }
const bulb_off: VisualSpec = { type: 'sprite' }
const star_on: VisualSpec = { type: 'sprite' }
const star_off: VisualSpec = { type: 'sprite' }
// 面板 / 按钮：矩形，尺寸来自 UiRect（uiSystem 按 tuning.yaml 布局）
const panel: VisualSpec = { type: 'rect', color: 0x1e2433, stroke: 0x334155, strokeWidth: 1 }
const btn: VisualSpec = { type: 'rect', color: 0x334155, stroke: 0x64748b, strokeWidth: 1 }
const btnDown: VisualSpec = { type: 'rect', color: 0x1d4ed8, stroke: 0x93c5fd, strokeWidth: 1 }
const btnCur: VisualSpec = { type: 'rect', color: 0x1e3a8a, stroke: 0x93c5fd, strokeWidth: 1 }
const btnDone: VisualSpec = { type: 'rect', color: 0x065f46, stroke: 0x34d399, strokeWidth: 1 }
// 文字：内容 / 字号 / 颜色来自 Text 组件
const label: VisualSpec = { type: 'text', font: 'monospace', anchor: 0 }
const labelC: VisualSpec = { type: 'text', font: 'monospace', anchor: 0.5 }
const banner: VisualSpec = { type: 'text', font: 'monospace', anchor: 0.5 }

export const view: VisualRegistry = { bulb_on, bulb_off, star_on, star_off, panel, btn, btnDown, btnCur, btnDone, label, labelC, banner }
