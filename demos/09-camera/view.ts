import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

export const player: VisualSpec = { type: 'rect', color: 0xfbbf24, w: 16, h: 16, stroke: 0x1a1d23, strokeWidth: 1 }
export const dot: VisualSpec = { type: 'circle', color: 0x60a5fa, radius: 6, stroke: 0xbfdbfe, strokeWidth: 1 }
export const marker: VisualSpec = { type: 'circle', color: 0xf472b6, radius: 4 }
/** 小地图视口外框（屏幕空间，尺寸由 HUD 侧按 viewportRect 设置 scale 不方便 → 固定 92×90 与 tuning 一致） */
export const frame: VisualSpec = { type: 'rect', color: 0x000000, w: 92, h: 90, stroke: 0x94a3b8, strokeWidth: 1 }

export const view: VisualRegistry = { player, dot, marker, frame }
