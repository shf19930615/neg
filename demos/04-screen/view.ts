import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

export const frame: VisualSpec = { type: 'rect', color: 0x000000, w: 640, h: 480 }
export const content: VisualSpec = { type: 'rect', color: 0x1e293b, w: 400, h: 300, stroke: 0x475569, strokeWidth: 1 }
export const safe: VisualSpec = { type: 'rect', color: 0xfbbf24, w: 400, h: 32 }
export const corner: VisualSpec = { type: 'rect', color: 0x4ade80, w: 12, h: 12 }

export const view: VisualRegistry = { frame, content, safe, corner }
