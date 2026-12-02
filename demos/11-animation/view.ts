import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

/** 角色视图：尺寸由 Visual.scale 随帧微缩放（表现层只读 frame 镜像） */
export const hero: VisualSpec = { type: 'circle', color: 0x60a5fa, radius: 10, stroke: 0xbfdbfe, strokeWidth: 1 }
export const npc: VisualSpec = { type: 'rect', color: 0x34d399, w: 16, h: 16, stroke: 0xa7f3d0, strokeWidth: 1 }
export const dummy: VisualSpec = { type: 'rect', color: 0xf59e0b, w: 14, h: 20, stroke: 0xfde68a, strokeWidth: 1 }
export const slotOff: VisualSpec = { type: 'rect', color: 0x27303f, w: 6, h: 6 }
export const slotOn: VisualSpec = { type: 'rect', color: 0xfbbf24, w: 6, h: 6, stroke: 0xfde68a, strokeWidth: 1 }
export const label: VisualSpec = { type: 'text', font: 'monospace', color: 0xcbd5e1, size: 10 }

export const view: VisualRegistry = { hero, npc, dummy, slotOff, slotOn, label }
