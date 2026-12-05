import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

/** 纹理由壳用 TextureStore.fromAtlas 上传（key = Visual.key = forge.yaml 的 key） */
const player_0: VisualSpec = { type: 'sprite', w: 16, h: 16 }
const player_1: VisualSpec = { type: 'sprite', w: 16, h: 16 }
const coin: VisualSpec = { type: 'sprite', w: 12, h: 12 }
const ground: VisualSpec = { type: 'rect', color: 0x1f2937, stroke: 0x374151, strokeWidth: 1 } // 尺寸 = UiRect
const star: VisualSpec = { type: 'circle', color: 0xe2e8f0, radius: 1.5 }
const starWarm: VisualSpec = { type: 'circle', color: 0xfbbf24, radius: 2 }
const label: VisualSpec = { type: 'text', font: 'monospace', anchor: 0 }

export const view: VisualRegistry = { player_0, player_1, coin, ground, star, starWarm, label }
