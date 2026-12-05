import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

export const player: VisualSpec = { type: 'rect', color: 0xfbbf24, w: 20, h: 30, stroke: 0x1a1d23, strokeWidth: 1 }
export const platform: VisualSpec = { type: 'rect', color: 0x475569, stroke: 0x94a3b8, strokeWidth: 1 }
export const coin: VisualSpec = { type: 'circle', color: 0xfbbf24, radius: 7, stroke: 0xfde68a, strokeWidth: 2 } // 金币：金色 + 上下浮动（coinBob）
export const topdown: VisualSpec = { type: 'circle', color: 0xf472b6, radius: 10, stroke: 0xffffff, strokeWidth: 1 }
/** 俯视圆点撞墙的那 10 tick */
export const topdownHit: VisualSpec = { type: 'circle', color: 0xffffff, radius: 10, stroke: 0xf472b6, strokeWidth: 3 }

export const view: VisualRegistry = { player, platform, coin, topdown, topdownHit }
