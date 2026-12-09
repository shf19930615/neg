import type { World } from '../world'
import type { UiEvent } from './ui'

/**
 * 本 tick 的 UI 事件所在的黑板键（私有；游戏系统用它消费 down/up/tap/cancel/move）。
 * 单独一个模块：ui.ts（分发）与 widgets.ts（控件状态）都依赖它，两边互不引用。
 */
export const UI_EVENTS_KEY = '_uiEvents'

/** 本 tick 的 UI 事件（uiSystem 在 pre 阶段写入；没有则空数组） */
export function uiEvents(world: World): UiEvent[] {
  return (world.blackboard.get(UI_EVENTS_KEY) as UiEvent[] | undefined) ?? []
}
