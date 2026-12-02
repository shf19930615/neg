import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

/** 占位符 / 帧：纹理由浏览器壳用 TextureStore.fromPixels 上传（key = Visual.key） */
export const phChecker: VisualSpec = { type: 'sprite', w: 24, h: 24 }
export const phNoise: VisualSpec = { type: 'sprite', w: 24, h: 24 }
export const phSprite: VisualSpec = { type: 'sprite', w: 24, h: 24 }
export const atlasBg: VisualSpec = { type: 'rect', color: 0x111827, stroke: 0x374151, strokeWidth: 1 } // 尺寸 = UiRect（图集实际占用）
export const label: VisualSpec = { type: 'text', font: 'monospace', anchor: 0 }

const frames = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`frame_${i}`, { type: 'sprite', w: 16, h: 16 } satisfies VisualSpec]))

export const view: VisualRegistry = { phChecker, phNoise, phSprite, atlasBg, label, ...frames }
