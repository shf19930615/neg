import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'
export const panel: VisualSpec = { type: 'rect', color: 0x334155, stroke: 0x64748b, strokeWidth: 1 }
export const button: VisualSpec = { type: 'rect', color: 0x3b82f6, stroke: 0x93c5fd, strokeWidth: 1 }
export const buttonDown: VisualSpec = { type: 'rect', color: 0x1d4ed8, stroke: 0xbfdbfe, strokeWidth: 1 }
export const track: VisualSpec = { type: 'rect', color: 0x1f2937, stroke: 0x64748b, strokeWidth: 1 }
export const fill: VisualSpec = { type: 'rect', color: 0x22c55e }
export const thumb: VisualSpec = { type: 'rect', color: 0xf8fafc, stroke: 0x0f172a, strokeWidth: 1 }
export const toggle: VisualSpec = { type: 'rect', color: 0x475569, stroke: 0x94a3b8, strokeWidth: 1 }
export const toggleOn: VisualSpec = { type: 'rect', color: 0x22c55e, stroke: 0xbbf7d0, strokeWidth: 1 }
export const dot: VisualSpec = { type: 'circle', color: 0xf472b6, radius: 10, stroke: 0xffffff, strokeWidth: 1 }
// UI 套件：容器底板 / 行底卡 / 按钮（rect 吃 Visual.tint：选中偏紫、按住更深的紫）/ 文字 / 九宫格胶囊（24×24 的 pill9 四边各留 10 px 不拉伸）
export const kitPanel: VisualSpec = { type: 'rect', color: 0x1e293b, stroke: 0x475569, strokeWidth: 1 }
export const kitRow: VisualSpec = { type: 'rect', color: 0x334155, stroke: 0x64748b, strokeWidth: 1 }
export const kitBtn: VisualSpec = { type: 'rect', color: 0x475569, stroke: 0x94a3b8, strokeWidth: 1 }
export const kitText: VisualSpec = { type: 'bitmapText', scale: 2, align: 'center', color: 0xe2e8f0 }
export const kitPill: VisualSpec = { type: 'nineSlice', texture: 'pill9', left: 10, top: 10, right: 10, bottom: 10 }
export const view: VisualRegistry = { panel, button, buttonDown, track, fill, thumb, toggle, toggleOn, dot, kitPanel, kitRow, kitBtn, kitText, kitPill }
