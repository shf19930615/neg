import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

export const ball: VisualSpec = { type: 'circle', color: 0x60a5fa, radius: 8, stroke: 0xbfdbfe, strokeWidth: 1 }
export const ghost: VisualSpec = { type: 'circle', color: 0xa78bfa, radius: 10, stroke: 0xa78bfa, strokeWidth: 1 }
export const wall: VisualSpec = { type: 'rect', color: 0x4b5563, stroke: 0x6b7280, strokeWidth: 1 }   // 尺寸跟随 Collider
export const post: VisualSpec = { type: 'circle', color: 0xfbbf24, radius: 12, stroke: 0xfde68a, strokeWidth: 1 }
export const gate: VisualSpec = { type: 'rect', color: 0x22d3ee, stroke: 0xa5f3fc, strokeWidth: 1 }  // 触发区：半透明（Visual.alpha 在模板里）
export const laserDot: VisualSpec = { type: 'circle', color: 0xf87171, radius: 2 }                  // 激光：一串红点，画到命中点为止
export const laserHit: VisualSpec = { type: 'circle', color: 0xffffff, radius: 5, stroke: 0xef4444, strokeWidth: 2 } // 命中火花

export const view: VisualRegistry = { ball, ghost, wall, post, gate, laserDot, laserHit }
