import type { VisualRegistry, VisualSpec } from '@neg/engine'

/** 精灵：纹理来自 TextureStore（web/main.ts 里程序化棋盘格 / 纯色） */
export const orb: VisualSpec = { type: 'sprite', texture: 'orb', w: 14, h: 14 }
export const hero: VisualSpec = { type: 'sprite', texture: 'hero', w: 16, h: 16, tint: 0xfbbf24 }
/** 文字：内容 / 字号 / 颜色来自引擎 Text 组件 */
export const label: VisualSpec = { type: 'text', font: 'monospace' }
/** HUD 文字：左上对齐（anchor 0），Position 就是文本左上角 */
export const hudText: VisualSpec = { type: 'text', font: 'monospace', anchor: 0 }
/** 位图文字：L0 的 3×5 像素字模（不依赖系统字体、改内容不重新栅格化）；一个字模像素 = 2 设计像素，颜色来自 Text 组件 */
export const bitmap: VisualSpec = { type: 'bitmapText', scale: 2, align: 'left' }
/** 中文位图文字：字形来自 data/fonts.yaml 的 zh12（neg font bake 烘焙的 12×12 字模），运行时不依赖系统字体 */
export const zhTitle: VisualSpec = { type: 'bitmapText', font: 'zh12', scale: 2, align: 'center' }
export const zhLabel: VisualSpec = { type: 'bitmapText', font: 'zh12', scale: 1, align: 'left' }

export const view: VisualRegistry = { orb, hero, label, hudText, bitmap, zhTitle, zhLabel }
