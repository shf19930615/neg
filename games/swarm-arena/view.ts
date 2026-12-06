import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

/**
 * 纹理全部来自 forge（neg assets gen → assets/），壳用 TextureStore.fromPixels 上传；texture 名 = forge.yaml 的 key。
 * 几百个敌人 / 子弹都是共享纹理的 Sprite（tint / 旋转 / 缩放在已有视图上改，不重建几何体）。
 */
const player: VisualSpec = { type: 'sprite', texture: 'player', w: 18, h: 18, tint: 0x60a5fa }
const playerFlash: VisualSpec = { type: 'sprite', texture: 'player', w: 18, h: 18, tint: 0xffffff }
const grunt: VisualSpec = { type: 'sprite', texture: 'grunt', w: 14, h: 14 }
const brute: VisualSpec = { type: 'sprite', texture: 'brute', w: 22, h: 22 }
const dart: VisualSpec = { type: 'sprite', texture: 'dart', w: 12, h: 12 }
const bullet: VisualSpec = { type: 'sprite', texture: 'bullet', w: 12, h: 6 }
const pickupHeal: VisualSpec = { type: 'sprite', texture: 'pickup-heal', w: 12, h: 12 }
const pickupSpread: VisualSpec = { type: 'sprite', texture: 'pickup-spread', w: 12, h: 12 }
const pickupRapid: VisualSpec = { type: 'sprite', texture: 'pickup-rapid', w: 12, h: 12 }
const floor: VisualSpec = { type: 'sprite', texture: 'floor', w: 120, h: 120 }
/** HUD / 结算（屏幕层） */
const label: VisualSpec = { type: 'text', font: 'monospace', anchor: 0 }
const overLabel: VisualSpec = { type: 'text', font: 'monospace', anchor: 0.5 }
const overPanel: VisualSpec = { type: 'rect', color: 0x111827, stroke: 0x374151, strokeWidth: 2 } // 尺寸来自 UiRect
const button: VisualSpec = { type: 'rect', color: 0x1f2937, stroke: 0x60a5fa, strokeWidth: 1 }
const buttonDown: VisualSpec = { type: 'rect', color: 0x1e3a8a, stroke: 0xbfdbfe, strokeWidth: 2 }
const comboBar: VisualSpec = { type: 'rect', color: 0xfbbf24, w: 100, h: 5 } // 宽度固定，剩余时间用 Visual.scale

export const view: VisualRegistry = {
  player,
  playerFlash,
  grunt,
  brute,
  dart,
  bullet,
  'pickup-heal': pickupHeal,
  'pickup-spread': pickupSpread,
  'pickup-rapid': pickupRapid,
  floor,
  label,
  overLabel,
  overPanel,
  button,
  buttonDown,
  comboBar,
}
