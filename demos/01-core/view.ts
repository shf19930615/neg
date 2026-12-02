import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

export const orbiter: VisualSpec = { type: 'circle', color: 0x4ade80, radius: 4, stroke: 0xffffff, strokeWidth: 1 }
export const follower: VisualSpec = { type: 'rect', color: 0xfbbf24, w: 10, h: 10, stroke: 0x1a1d23, strokeWidth: 1 }

export const view: VisualRegistry = { orbiter, follower }
