import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

export const cursor: VisualSpec = { type: 'rect', color: 0xfbbf24, w: 14, h: 14, stroke: 0x1a1d23, strokeWidth: 1 }
export const pointer: VisualSpec = { type: 'circle', color: 0x60a5fa, radius: 8, stroke: 0xffffff, strokeWidth: 1 }
/** 长按已识别、仍在按住 */
export const pointerLong: VisualSpec = { type: 'circle', color: 0xf472b6, radius: 8, stroke: 0xffffff, strokeWidth: 1 }
export const fxTap: VisualSpec = { type: 'circle', color: 0x4ade80, radius: 6 }
export const fxLong: VisualSpec = { type: 'circle', color: 0xf472b6, radius: 24, stroke: 0xf472b6, strokeWidth: 2 }
export const fxSwipe: VisualSpec = { type: 'rect', color: 0x38bdf8, w: 40, h: 6 }
export const fxPinch: VisualSpec = { type: 'rect', color: 0xa78bfa, w: 30, h: 30, stroke: 0xffffff, strokeWidth: 1 }
export const fxFlash: VisualSpec = { type: 'rect', color: 0xffffff, w: 400, h: 300 }

export const view: VisualRegistry = { cursor, pointer, pointerLong, fxTap, fxLong, fxSwipe, fxPinch, fxFlash }
