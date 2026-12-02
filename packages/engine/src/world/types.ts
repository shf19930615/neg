import type { World } from './world'

export type EntityId = number

/** 系统阶段：pre → sim → post →（碰撞求解）→ 事件派发 → cleanup → 延迟销毁 → tick++ */
export const STAGES = ['pre', 'sim', 'post', 'cleanup'] as const
export type Stage = (typeof STAGES)[number]

export interface System {
  readonly name: string
  readonly stage: Stage
  readonly fn: (world: World, dt: number) => void
}

export interface SceneDef {
  readonly name: string
  readonly systems: readonly System[]
  readonly setup?: (world: World) => void
  /** "一局结束"判定：运行器据此提前停止并统计存活 tick；不影响 step() */
  readonly isOver?: (world: World) => boolean
}
