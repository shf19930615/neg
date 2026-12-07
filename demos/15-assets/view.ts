import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

/** 占位符 / 帧 / 瓦片集 / 背景：纹理由浏览器壳用 TextureStore.fromPixels / fromAtlas 上传（key = Visual.key） */
export const phChecker: VisualSpec = { type: 'sprite', w: 24, h: 24 }
export const phNoise: VisualSpec = { type: 'sprite', w: 24, h: 24 }
export const phSprite: VisualSpec = { type: 'sprite', w: 24, h: 24 }
export const atlasBg: VisualSpec = { type: 'rect', color: 0x111827, stroke: 0x374151, strokeWidth: 1 } // 尺寸 = UiRect（图集实际占用）
export const label: VisualSpec = { type: 'text', font: 'monospace', anchor: 0 }
/** BMFont 图集字体（neg font import 的 tiny12）：字形纹理 = assets/tiny12.png 的子矩形，一个字模像素 = 3 设计像素 */
export const bmText: VisualSpec = { type: 'bitmapText', font: 'tiny12', scale: 3, align: 'left' }
export const tiles: VisualSpec = { type: 'sprite', w: 96, h: 32 } // tiles.png：6×2 格
export const bg: VisualSpec = { type: 'sprite', w: 32, h: 32 } // bg.png：棋盘

const hero = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`hero_${i}`, { type: 'sprite', w: 16, h: 16 } satisfies VisualSpec]))

export const view: VisualRegistry = { phChecker, phNoise, phSprite, atlasBg, label, tiles, bg, bmText, ...hero }
