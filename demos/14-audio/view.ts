import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

/** 音量条：底槽 + 填充（填充宽度由 UiRect.w 每 tick 驱动；尺寸来自 UiRect） */
export const barBg: VisualSpec = { type: 'rect', color: 0x1f2937, stroke: 0x374151, strokeWidth: 1 }
export const barFill: VisualSpec = { type: 'rect', color: 0x60a5fa }
export const barMuted: VisualSpec = { type: 'rect', color: 0xef4444 }
export const metro: VisualSpec = { type: 'circle', color: 0x93c5fd, radius: 6, stroke: 0xbfdbfe, strokeWidth: 1 }
/** 触控板：尺寸来自 UiRect（tuning），颜色按 key */
export const pad_jump: VisualSpec = { type: 'rect', color: 0x60a5fa, stroke: 0xbfdbfe, strokeWidth: 1 }
export const pad_coin: VisualSpec = { type: 'rect', color: 0xfbbf24, stroke: 0xfde68a, strokeWidth: 1 }
export const pad_hit: VisualSpec = { type: 'rect', color: 0xf472b6, stroke: 0xfbcfe8, strokeWidth: 1 }
export const pad_blip: VisualSpec = { type: 'rect', color: 0x34d399, stroke: 0xa7f3d0, strokeWidth: 1 }
export const label: VisualSpec = { type: 'text', font: 'monospace', anchor: 0.5 }
/** 左对齐说明文字 */
export const caption: VisualSpec = { type: 'text', font: 'monospace', anchor: 0 }

export const view: VisualRegistry = { barBg, barFill, barMuted, metro, pad_jump, pad_coin, pad_hit, pad_blip, label, caption }
