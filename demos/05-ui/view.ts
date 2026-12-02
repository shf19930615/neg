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

export const view: VisualRegistry = { panel, button, buttonDown, track, fill, thumb, toggle, toggleOn, dot }
