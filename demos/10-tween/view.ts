import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

export const dot: VisualSpec = { type: 'circle', color: 0x60a5fa, radius: 5, stroke: 0xbfdbfe, strokeWidth: 1 }
export const bar: VisualSpec = { type: 'rect', color: 0x1f2937, stroke: 0x374151, strokeWidth: 1 } // 尺寸 = 缓动轨道（UiRect 不用，用 Collider 指定）
export const seqDot: VisualSpec = { type: 'circle', color: 0xfbbf24, radius: 7, stroke: 0xfde68a, strokeWidth: 1 }
export const yoyoDot: VisualSpec = { type: 'circle', color: 0xf472b6, radius: 7, stroke: 0xfbcfe8, strokeWidth: 1 }

export const view: VisualRegistry = { dot, bar, seqDot, yoyoDot }
