import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

export const player: VisualSpec = { type: 'rect', color: 0xfbbf24, w: 20, h: 30, stroke: 0x1a1d23, strokeWidth: 1 }
export const platform: VisualSpec = { type: 'rect', color: 0x475569, stroke: 0x94a3b8, strokeWidth: 1 }
export const coin: VisualSpec = { type: 'circle', color: 0x4ade80, radius: 6, stroke: 0xbbf7d0, strokeWidth: 1 }
export const topdown: VisualSpec = { type: 'circle', color: 0xf472b6, radius: 10, stroke: 0xffffff, strokeWidth: 1 }

export const view: VisualRegistry = { player, platform, coin, topdown }
