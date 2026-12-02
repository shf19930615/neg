import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

/** 视觉注册表：Visual.key → VisualSpec（纯数据；PixiRenderer 据此创建显示对象）。 */
export const circle: VisualSpec = { type: 'circle', color: 0x4f8ef7, stroke: 0xffffff, strokeWidth: 2 }
export const rect: VisualSpec = { type: 'rect', color: 0xff5c7a, stroke: 0x1a1d23, strokeWidth: 1 }

export const view: VisualRegistry = {
  circle,
  rect,
  /** sprite：纹理由 web/main.ts 的 TextureStore.checker('checker') 注册 */
  checker: { type: 'sprite', texture: 'checker', w: 24, h: 24 },
}
