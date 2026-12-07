import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

/** 视觉注册表：Visual.key → VisualSpec（纯数据；PixiRenderer 据此创建显示对象）。 */
export const circle: VisualSpec = { type: 'circle', color: 0x4f8ef7, stroke: 0xffffff, strokeWidth: 2 }
export const rect: VisualSpec = { type: 'rect', color: 0xff5c7a, stroke: 0x1a1d23, strokeWidth: 1 }

export const view: VisualRegistry = {
  circle,
  rect,
  /** sprite：纹理由 web/main.ts 的 TextureStore.checker('checker') 注册 */
  checker: { type: 'sprite', texture: 'checker', w: 24, h: 24 },
  /** 位图文字：字形来自 data/fonts.yaml 的 mini（4×5 手写字模），一个字模像素 = 3 设计像素 */
  mini: { type: 'bitmapText', font: 'mini', scale: 3, align: 'left', color: 0x4ade80 },
}
