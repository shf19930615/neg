import { defineBuiltin } from '../world/component'
import { defineSystem, type ComponentDefWithDefaults, type EntityId, type System, type World } from '../world'
import { uiEvents } from './events'

/**
 * 控件状态（L0 部分）：UiButton 把"按住 / 选中 / 所属单选组 / 携带的值"放进组件（进哈希，表现层按它换 tint / 图），
 * uiWidgetsSystem 吃 uiSystem 分发好的 uiEvents 维护它们并在点击时发 ui:change。
 * 游戏自己的路由（按 kind 分发动作）照旧；这里只管通用状态。
 */

export interface UiButtonData {
  /** 单选组：同组同时只有一个 selected（页签 / 工具格）；不给且 toggle 也不是 true = 普通动作按钮（不改 selected） */
  group?: string
  /** 开关：点一下翻转 selected */
  toggle?: boolean
  /** 点击时随 ui:change 带出去的值（页签下标 / 工具 id / 步进方向…） */
  value?: number | string
  selected: boolean
  pressed: boolean
}

export const UiButton: ComponentDefWithDefaults<UiButtonData> = defineBuiltin<UiButtonData>('UiButton', (i) => {
  const out: UiButtonData = { selected: false, pressed: false, ...i }
  if (out.group === undefined) delete out.group
  if (out.toggle === undefined) delete out.toggle
  if (out.value === undefined) delete out.value
  return out
})

export const UI_CHANGE = 'ui:change'

export interface UiChangeEvent {
  type: 'change'
  id: EntityId
  pointerId: number
  group?: string
  value?: number | string
}

const CHANGES_KEY = '_uiChanges'

/** 本 tick 的 ui:change（uiWidgetsSystem 在 pre 阶段写入；没有则空数组） */
export function uiChanges(world: World): UiChangeEvent[] {
  return (world.blackboard.get(CHANGES_KEY) as UiChangeEvent[] | undefined) ?? []
}

/** 放在 uiSystem 之后（同在 pre 阶段）：按下 / 抬起维护 pressed；点击维护 selected（单选组互斥 / 开关翻转 / 普通按钮不变）并发 ui:change */
export function uiWidgetsSystem(): System {
  return defineSystem('pre', 'uiWidgets', (world) => {
    const changes: UiChangeEvent[] = []
    for (const ev of uiEvents(world)) {
      const b = world.get(ev.id, UiButton)
      if (!b) continue
      if (ev.type === 'down') b.pressed = true
      else if (ev.type === 'up' || ev.type === 'cancel') b.pressed = false
      else if (ev.type === 'tap') {
        if (b.group !== undefined) {
          if (b.selected) continue // 已选中的页签再点一次：不变、不发 change
          b.selected = true
          world.query(UiButton, (id, o) => {
            if (id !== ev.id && o.group === b.group) o.selected = false
          })
        } else if (b.toggle) b.selected = !b.selected
        const change: UiChangeEvent = { type: 'change', id: ev.id, pointerId: ev.pointerId, group: b.group, value: b.value }
        if (change.group === undefined) delete change.group
        if (change.value === undefined) delete change.value
        changes.push(change)
        world.events.emit(UI_CHANGE, change)
      }
    }
    world.blackboard.set(CHANGES_KEY, changes)
  })
}

/** 步进：value ± step 后钳进 [min, max] */
export function stepClamp(value: number, dir: 1 | -1, min: number, max: number, step: number): number {
  const v = value + dir * step
  return dir > 0 ? Math.min(max, v) : Math.max(min, v)
}

/** 分页窗口：page 钳进 [0, pages − 1]；start = 本页第一项下标，count = 本页项数（total 为 0 → pages 1、count 0） */
export function pagerWindow(total: number, perPage: number, page: number): { page: number; pages: number; start: number; count: number } {
  const pages = Math.max(1, Math.ceil(total / Math.max(1, perPage)))
  const p = Math.min(pages - 1, Math.max(0, Math.floor(page)))
  const start = p * perPage
  return { page: p, pages, start, count: Math.max(0, Math.min(perPage, total - start)) }
}
