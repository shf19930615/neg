import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

export const blob: VisualSpec = { type: 'circle', color: 0x60a5fa, radius: 6, stroke: 0x1e3a8a, strokeWidth: 1 }
export const wall: VisualSpec = { type: 'rect', color: 0x4b5563, w: 40, h: 180 }
export const probe: VisualSpec = { type: 'rect', color: 0xf472b6, w: 12, h: 12, stroke: 0xffffff, strokeWidth: 1 }

/** 探测器检测到静态体时的样子（白底粉边） */
export const probeHot: VisualSpec = { type: 'rect', color: 0xffffff, w: 12, h: 12, stroke: 0xf472b6, strokeWidth: 2 }

/** 传感器光束（宽度来自 UiRect = sensor.range）：暗粉 = 未检测，亮粉 = 检测到静态体 */
export const beam: VisualSpec = { type: 'rect', color: 0x7c3a66 }
export const beamHot: VisualSpec = { type: 'rect', color: 0xfbcfe8, stroke: 0xf472b6, strokeWidth: 1 }

export const view: VisualRegistry = { blob, wall, probe, probeHot, beam, beamHot }
