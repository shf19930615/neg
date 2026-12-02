import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

export const ball: VisualSpec = { type: 'circle', color: 0x60a5fa, radius: 8, stroke: 0xbfdbfe, strokeWidth: 1 }
export const ghost: VisualSpec = { type: 'circle', color: 0xa78bfa, radius: 10, stroke: 0xa78bfa, strokeWidth: 1 }
export const wall: VisualSpec = { type: 'rect', color: 0x4b5563, stroke: 0x6b7280, strokeWidth: 1 }   // 尺寸跟随 Collider
export const post: VisualSpec = { type: 'circle', color: 0xfbbf24, radius: 12, stroke: 0xfde68a, strokeWidth: 1 }

export const view: VisualRegistry = { ball, ghost, wall, post }
