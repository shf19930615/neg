import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

export const player: VisualSpec = { type: 'rect', color: 0xfbbf24, w: 16, h: 24, stroke: 0x1a1d23, strokeWidth: 1 }
export const tile: VisualSpec = { type: 'rect', color: 0x4b5563, stroke: 0x64748b, strokeWidth: 1 }   // 尺寸跟随 Collider
export const coin: VisualSpec = { type: 'circle', color: 0x4ade80, radius: 5, stroke: 0xbbf7d0, strokeWidth: 1 }

export const view: VisualRegistry = { player, tile, coin }
