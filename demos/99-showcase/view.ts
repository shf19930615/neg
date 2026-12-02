import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

/** 精灵：占位符像素由 L0 生成（makePlaceholder），壳用 TextureStore.fromPixels 上传；key = Visual.key */
export const ship: VisualSpec = { type: 'sprite', w: 16, h: 16 }
export const shipFlash: VisualSpec = { type: 'sprite', w: 16, h: 16, tint: 0xffffff }
export const grunt: VisualSpec = { type: 'sprite', w: 16, h: 16 }
export const tank: VisualSpec = { type: 'sprite', w: 22, h: 22 }
export const dart: VisualSpec = { type: 'sprite', w: 12, h: 12 }
export const bullet: VisualSpec = { type: 'rect', color: 0xfbf7c0, stroke: 0xfde68a, strokeWidth: 1 } // 尺寸来自 Collider
export const powerHeal: VisualSpec = { type: 'rect', color: 0x34d399, stroke: 0xa7f3d0, strokeWidth: 1, w: 14, h: 14 }
export const powerRapid: VisualSpec = { type: 'rect', color: 0xfbbf24, stroke: 0xfde68a, strokeWidth: 1, w: 14, h: 14 }
export const powerSpread: VisualSpec = { type: 'rect', color: 0x60a5fa, stroke: 0xbfdbfe, strokeWidth: 1, w: 14, h: 14 }
/** HUD（屏幕层） */
export const panel: VisualSpec = { type: 'rect', color: 0x111827, stroke: 0x374151, strokeWidth: 1 } // 尺寸来自 UiRect
export const button: VisualSpec = { type: 'rect', color: 0x1f2937, stroke: 0x60a5fa, strokeWidth: 1 }
export const buttonDown: VisualSpec = { type: 'rect', color: 0x1e3a8a, stroke: 0xbfdbfe, strokeWidth: 2 }
export const track: VisualSpec = { type: 'rect', color: 0x0b1020, stroke: 0x374151, strokeWidth: 1 }
export const fill: VisualSpec = { type: 'rect', color: 0x60a5fa }
export const label: VisualSpec = { type: 'text', font: 'monospace', anchor: 0 }
export const banner: VisualSpec = { type: 'text', font: 'monospace', anchor: 0.5, size: 22, color: 0xfbbf24 }

export const view: VisualRegistry = { ship, shipFlash, grunt, tank, dart, bullet, powerHeal, powerRapid, powerSpread, panel, button, buttonDown, track, fill, label, banner }
