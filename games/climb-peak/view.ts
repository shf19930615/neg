import type { VisualRegistry, VisualSpec } from '@neg/render-pixi'

/**
 * 视觉注册表（纯数据）。精灵的纹理由壳用 TextureStore.fromPixels 上传：key = `${forge key}_${帧号}`，
 * 帧数与 data/animations.yaml 的 clip 表一致（probes.ts 的 view_registry 断言每个用到的 key 都在这里）。
 */
const sheet = (key: string, frames: number, w: number, h: number): Record<string, VisualSpec> =>
  Object.fromEntries(Array.from({ length: frames }, (_, i) => [`${key}_${i}`, { type: 'sprite', w, h } satisfies VisualSpec]))

/** 远山（96×40）/ HUD 命心（8×8；丢失的命 = 同一纹理压暗） */
const mountain: VisualSpec = { type: 'sprite', w: 96, h: 40 }
const heart: VisualSpec = { type: 'sprite', w: 8, h: 8 }
const heartLost: VisualSpec = { type: 'sprite', texture: 'heart', w: 8, h: 8, tint: 0x475569 }

/** 屏幕层：HUD 面板 / 重开按钮 / 文案 / 横幅（颜色来自 Text 组件） */
const panel: VisualSpec = { type: 'rect', color: 0x0f172a, stroke: 0x334155, strokeWidth: 1 } // 尺寸 = UiRect
const button: VisualSpec = { type: 'rect', color: 0x1e3a8a, stroke: 0x93c5fd, strokeWidth: 1 }
const buttonDown: VisualSpec = { type: 'rect', color: 0x2563eb, stroke: 0xbfdbfe, strokeWidth: 2 }
const label: VisualSpec = { type: 'text', font: 'monospace', anchor: 0 }
const banner: VisualSpec = { type: 'text', font: 'monospace', anchor: 0.5, size: 20 }

export const view: VisualRegistry = {
  ...sheet('hero', 8, 16, 24), // idle 0–1 · walk 2–5 · jump 6 · fall 7
  ...sheet('enemy', 3, 16, 12), // walk 0–1 · squash 2
  ...sheet('coin', 4, 12, 12),
  ...sheet('flag', 2, 16, 32),
  ...sheet('deco', 6, 16, 16), // 云 · 灌木 · 花 · 草丛 · 石头 · 木牌
  ...sheet('terrain', 5, 16, 16), // 草顶 · 泥土 · 石头 · 雪顶 · 木板（每个实心格一个精灵 = gen-level 的 gid 1–5）
  mountain,
  heart,
  heartLost,
  panel,
  button,
  buttonDown,
  label,
  banner,
}
