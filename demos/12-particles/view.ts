import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

export const emitter: VisualSpec = { type: 'circle', color: 0x475569, radius: 4, stroke: 0x94a3b8, strokeWidth: 1 }
export const burstBase: VisualSpec = { type: 'rect', color: 0x475569, w: 8, h: 8, stroke: 0x94a3b8, strokeWidth: 1 }
/** 发射器被拖拽时的高亮 */
export const emitterHot: VisualSpec = { type: 'circle', color: 0xfbbf24, radius: 5, stroke: 0xfde68a, strokeWidth: 1 }

export const view: VisualRegistry = { emitter, emitterHot, burstBase }
