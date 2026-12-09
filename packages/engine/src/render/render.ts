import { rectContains, type Rect } from '../core/math'
import { defineBuiltin } from '../world/component'
import type { EntityId, World } from '../world'
import { Position, Visual, type VisualData } from '../world/components'
import { cullRect, type CameraData } from '../camera/camera'

/**
 * 渲染帧（L0 纯逻辑）：从 Position + Visual（+ Text）构建本帧要画的条目：剔除、排序、统计。
 * 表现层只需按 FrameItem 画 —— 剔除与排序可无头断言（教训：弱断言放过了不可见的画面）。
 */

export interface TextData {
  text: string
  size: number
  color: number
  /** 相对 Position 的偏移 */
  dx: number
  dy: number
}

export const Text = defineBuiltin<TextData>('Text', (i) => ({ text: '', size: 12, color: 0xffffff, dx: 0, dy: 0, ...i }))

/**
 * 视觉规格（纯数据；表现层按它建视图）。尺寸优先级 —— rect：spec.w/h → UiRect（控件按布局画）→ Collider（调试画碰撞盒）→ 默认；
 * sprite：spec.w/h → UiRect → **纹理原尺寸**（不看 Collider：碰撞盒常常比美术大 / 小）；没写 w/h 的精灵 = 纹理尺寸 × Visual.scale；
 * nineSlice：spec.w/h → UiRect + 2×margin → 纹理原尺寸（改 UiRect 尺寸原地改 width/height，不重建视图）
 */
export type VisualSpec =
  | { type: 'circle'; color: number; radius?: number; stroke?: number; strokeWidth?: number }
  | { type: 'rect'; color: number; w?: number; h?: number; stroke?: number; strokeWidth?: number }
  | { type: 'sprite'; texture?: string; w?: number; h?: number; tint?: number }
  /**
   * 九宫格：四角固定、中间拉伸的一张图（按钮 / 面板用任何尺寸）。left/top/right/bottom = 四边不拉伸的像素数（纹理像素）；
   * margin = 图里逻辑矩形四周的留白（投影 / 描边），画法尺寸 = UiRect + 2×margin。
   */
  | { type: 'nineSlice'; texture?: string; w?: number; h?: number; left: number; top: number; right: number; bottom: number; margin?: number; tint?: number }
  /** 文本视图：内容 / 字号 / 颜色来自 Text 组件；anchor 0.5 = 居中（默认），0 = 左上对齐（HUD） */
  | { type: 'text'; font?: string; color?: number; size?: number; w?: number; h?: number; anchor?: number }
  /**
   * 位图文字视图：内容来自 Text 组件，字形来自 L0 的 3×5 像素字模（FONT_3X5）—— 不依赖系统字体、改内容不重新栅格化。
   * scale = 一个字模像素占几个设计像素（整数最清晰）；align 相对实体 Position：left（默认）/ center / right
   */
  /** 位图文字：font = BitmapFont 的名字（壳交给渲染器的字体表；不写 = 内置 3×5）—— 中文用 data/fonts.yaml 烘焙 / 导入的字体 */
  | { type: 'bitmapText'; color?: number; scale?: number; align?: BitmapTextAlign; font?: string }

export type BitmapTextAlign = 'left' | 'center' | 'right'

export type VisualRegistry = Record<string, VisualSpec>

export type ItemSpace = 'world' | 'screen'

export interface FrameItem {
  id: EntityId
  /** 视觉键（Visual.key） */
  key: string
  z: number
  /** 插值后的位置（含 Visual 偏移与 Text 偏移） */
  x: number
  y: number
  rotation: number
  scaleX: number
  scaleY: number
  space: ItemSpace
  /** Text 组件存在时有值 */
  text?: string
  textSize: number
  textColor: number
  /** 逐实体着色 / 透明度（Visual.tint / Visual.alpha；没写 = undefined → 表现层用规格的默认） */
  tint?: number
  alpha?: number
}

export interface FrameStats {
  /** 候选条目（有 Visual 的实体） */
  total: number
  /** 通过剔除 */
  visible: number
  culled: number
  world: number
  screen: number
  texts: number
}

/** 稳定排序键：z 为主、id 为辅（可用于外部按单键排序） */
export function sortKey(z: number, id: EntityId): number {
  return (z + 32768) * 1048576 + (id & 0xfffff)
}

/** 帧内排序：z 升序，同 z 按 id 升序（确定性） */
export function compareItems(a: FrameItem, b: FrameItem): number {
  return a.z !== b.z ? a.z - b.z : a.id - b.id
}

/**
 * 构建一帧。
 * - 世界层条目：只看位置点是否落在相机剔除矩形（±margin）内 → 不在则 culled
 * - 屏幕层条目：全部保留
 * - 位置 = px/py 按 alpha 插值 + Visual 偏移 + Text 偏移
 */
export function buildFrame(world: World, cam: CameraData | null, viewW: number, viewH: number, alpha = 1, margin = 64): { items: FrameItem[]; stats: FrameStats } {
  const items: FrameItem[] = []
  const stats: FrameStats = { total: 0, visible: 0, culled: 0, world: 0, screen: 0, texts: 0 }
  const cull: Rect | null = cam ? cullRect(cam, viewW, viewH) : { x: 0, y: 0, w: viewW, h: viewH }
  const wide: Rect | null = cull ? { x: cull.x - margin, y: cull.y - margin, w: cull.w + margin * 2, h: cull.h + margin * 2 } : null
  world.query(Position, Visual, (id, p, v: VisualData) => {
    stats.total++
    const space: ItemSpace = v.space === 'screen' ? 'screen' : 'world'
    const t = world.get(id, Text)
    const x = p.px + (p.x - p.px) * alpha + v.ox + (t?.dx ?? 0)
    const y = p.py + (p.y - p.py) * alpha + v.oy + (t?.dy ?? 0)
    if (space === 'world' && wide && !rectContains(wide, x, y)) {
      stats.culled++
      return
    }
    stats.visible++
    if (space === 'world') stats.world++
    else stats.screen++
    if (t) stats.texts++
    items.push({
      id,
      key: v.key,
      z: v.z,
      x,
      y,
      rotation: v.rotation,
      scaleX: v.scale * (v.flipX ? -1 : 1),
      scaleY: v.scale,
      space,
      text: t?.text,
      textSize: t?.size ?? 12,
      textColor: t?.color ?? 0xffffff,
      tint: v.tint,
      alpha: v.alpha,
    })
  })
  items.sort(compareItems)
  return { items, stats }
}
