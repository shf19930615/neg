import { ALL_LAYERS } from '../core/layers'
import { defineBuiltin } from './component'

/**
 * 引擎内置组件。逻辑状态要进哈希 / 快照，就必须放在组件或 blackboard 里 —— 这是回放与确定性验证的前提。
 */

export interface PositionData {
  x: number
  y: number
  /** 上一 tick 的位置，引擎每 tick 自动快照，供渲染插值 */
  px: number
  py: number
}
export const Position = defineBuiltin<PositionData>('Position', (i) => {
  const x = i?.x ?? 0
  const y = i?.y ?? 0
  return { x, y, px: i?.px ?? x, py: i?.py ?? y }
})

export interface VelocityData {
  vx: number
  vy: number
}
export const Velocity = defineBuiltin<VelocityData>('Velocity', (i) => ({ vx: 0, vy: 0, ...i }))

export type ColliderShape = 'aabb' | 'circle'

export interface ColliderData {
  shape: ColliderShape
  /** aabb 全宽 / 全高 */
  w: number
  h: number
  /** circle 半径 */
  r: number
  /** 所在层（位） */
  layer: number
  /** 会与哪些层碰撞（位） */
  mask: number
  /** 静态体：不被响应推动；进静态索引 */
  static: boolean
  /**
   * 单向平台：只从上方阻挡角色控制器（下落时能站上去），从下方顶 / 横向穿过，按 ↓+跳可下去（CharacterController2D.dropThrough）。
   * 碰撞事件照常。可选键：不写就不进哈希 / 快照
   */
  oneWay?: boolean
  /**
   * 传感器 / 触发区：不阻挡任何控制器（querySolids 不返回它），只产生 Collision 事件（begin / stay / end，payload.sensor = true）。
   * 传感器之间不配对。可选键，语义同 oneWay
   */
  sensor?: boolean
}
export const Collider = defineBuiltin<ColliderData>('Collider', (i) => ({
  shape: 'circle',
  w: 0,
  h: 0,
  r: 0,
  layer: 1,
  mask: ALL_LAYERS,
  static: false,
  ...i,
}))

export type VisualSpace = 'world' | 'screen'

export interface VisualData {
  /** VisualRegistry 的键 */
  key: string
  z: number
  ox: number
  oy: number
  scale: number
  /** 弧度 */
  rotation: number
  flipX: boolean
  /** screen：不随相机移动（HUD）；world：世界坐标 */
  space: VisualSpace
  /**
   * 逐实体着色：精灵 / 圆有值时覆盖规格的 tint / color（受击闪白、无敌变色）。
   * 可选键：不写就不进哈希 / 快照（给了就是状态，restore 后能还原）。表现层只读，不改回 L0
   */
  tint?: number
  /** 逐实体透明度 0–1（淡入 / 淡出 / 幽灵）：可选键，语义同 tint */
  alpha?: number
}
export const Visual = defineBuiltin<VisualData>('Visual', (i) => ({
  key: '',
  z: 0,
  ox: 0,
  oy: 0,
  scale: 1,
  rotation: 0,
  flipX: false,
  space: 'world',
  ...i,
}))

export interface TagData {
  value: string
}
export const Tag = defineBuiltin<TagData>('Tag', (i) => ({ value: '', ...i }))
