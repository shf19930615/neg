import {
  UI_CANCEL, UI_DOWN, UI_TAP, UI_UP, Position, Tag, UiRect, Velocity, Visual, buttonApply, defineScene, defineSystem, layoutRect, sliderValueAt,
  toggleApply, uiSystem, uiEvents,
  type ButtonState, type SliderState, type ToggleState, type UiEvent, type World,
} from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { findTagged, round3 } from '../_shared/kit'
import { bots } from './bots'
import { probes } from './probes'
import { view } from './view'
import type { TuningData } from './content'

/**
 * 05-ui —— 面板 / 按钮 / 滑杆 / 开关（屏幕空间 UiRect），加一个世界空间的粉点：未被 UI 阻挡的指针才驱动它。
 * 控件状态机（buttonApply / sliderValueAt / toggleApply）在 L0；视觉只是按状态换 Visual.key。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

export const ROOT = { x: 0, y: 0, w: 400, h: 300 }

export interface WidgetState {
  button: ButtonState
  slider: SliderState
  toggle: ToggleState
}

const STATE = '_widgets'

export function widgets(world: World, t: TuningData): WidgetState {
  let ws = world.blackboard.get(STATE) as WidgetState | undefined
  if (!ws) {
    ws = { button: { pressed: false }, slider: { min: t.slider.min, max: t.slider.max, value: t.slider.value, dragging: false }, toggle: { checked: false } }
    world.blackboard.set(STATE, ws)
  }
  return ws
}

export const scene = defineScene({
  name: 'ui',
  systems: [
    uiSystem(ROOT),
    defineSystem('sim', 'widgets', (world) => {
      const t = tuning(world)
      const ws = widgets(world, t)
      const tagOf = (id: number): string => world.get(id, Tag)?.value ?? ''
      const sliderId = findTagged(world, 'slider')
      // 1) 本 tick 的 UI 事件（uiSystem 在 pre 阶段已分发并记录）→ 状态机
      for (const ev of uiEvents(world)) {
        const tag = tagOf(ev.id)
        if (tag === 'button') {
          const ui = world.get(ev.id, UiRect)!
          // pressed 视觉跟 down / up；点击只在 tap（抬起时仍在控件内）计数 —— cancel 不算
          buttonApply(ws.button, ev.type === 'down' ? 'down' : 'up', ui.disabled)
          if (ev.type === 'tap') world.blackboard.set('clicks', ((world.blackboard.get('clicks') as number | undefined) ?? 0) + 1)
        } else if (tag === 'slider' && ev.type !== 'tap') {
          ws.slider.value = round3(sliderValueAt(ws.slider, layoutRect(ROOT, world.get(ev.id, UiRect)!), ev.x))
        } else if (tag === 'toggle' && ev.type === 'tap') {
          toggleApply(ws.toggle)
          world.blackboard.set('toggles', ((world.blackboard.get('toggles') as number | undefined) ?? 0) + 1)
        }
      }
      // 2) 捕获中且移动的指针持续驱动滑杆
      const track = world.get(sliderId, UiRect)
      const captured = world.input.pointers.find((p) => p.down && p.blockedBy === sliderId)
      ws.slider.dragging = captured !== undefined
      if (captured && track) ws.slider.value = round3(sliderValueAt(ws.slider, layoutRect(ROOT, track), captured.x))
      // 3) 视觉状态
      const btnVis = world.get(findTagged(world, 'button'), Visual)
      if (btnVis) btnVis.key = ws.button.pressed ? 'buttonDown' : 'button'
      const togVis = world.get(findTagged(world, 'toggle'), Visual)
      if (togVis) togVis.key = ws.toggle.checked ? 'toggleOn' : 'toggle'
      if (track) {
        const tr = layoutRect(ROOT, track)
        const k = (ws.slider.value - ws.slider.min) / Math.max(1e-9, ws.slider.max - ws.slider.min)
        const fill = world.get(findTagged(world, 'fill'), UiRect)
        if (fill) {
          fill.w = Math.max(1, tr.w * k)
          fill.ax = 0
          fill.ox = tr.x + fill.w / 2
          fill.ay = 0
          fill.oy = tr.y + tr.h / 2
        }
        const thumb = world.get(findTagged(world, 'thumb'), UiRect)
        if (thumb) {
          thumb.ax = 0
          thumb.ox = tr.x + tr.w * k
          thumb.ay = 0
          thumb.oy = tr.y + tr.h / 2
        }
      }
      world.blackboard.set('slider', ws.slider.value)
      world.blackboard.set('dragging', ws.slider.dragging)
      world.blackboard.set('checked', ws.toggle.checked)
      world.blackboard.set('pressed', ws.button.pressed)
    }),
    defineSystem('sim', 'dot', (world, dt) => {
      const t = tuning(world)
      const id = findTagged(world, 'dot')
      const p = world.get(id, Position)
      const v = world.get(id, Velocity)
      if (!p || !v) return
      // 未被 UI 阻挡的按住指针：粉点朝它移动（世界坐标 == 设计坐标）
      const free = world.input.pointers.find((ptr) => ptr.down && ptr.blockedBy === null)
      const tx = free ? free.x : p.x
      const ty = free ? free.y : p.y
      const dx = tx - p.x
      const dy = ty - p.y
      const d = Math.sqrt(dx * dx + dy * dy)
      const sp = d > 1 ? Math.min(t.dot.speed, d / dt) : 0
      v.vx = d > 1 ? (dx / d) * sp : 0
      v.vy = d > 1 ? (dy / d) * sp : 0
      p.x += v.vx * dt
      p.y += v.vy * dt
      world.blackboard.set('dotDist', round3(d))
      world.blackboard.set('blocked', world.input.pointers.filter((ptr) => ptr.blockedBy !== null).length)
    }),
  ],
  setup(world) {
    world.spawnFrom('panel')
    world.spawnFrom('button')
    world.spawnFrom('sliderTrack')
    world.spawnFrom('sliderFill')
    world.spawnFrom('sliderThumb')
    world.spawnFrom('toggle')
    world.spawnFrom('dot', { Position: { x: 200, y: 200 } })
    world.blackboard.set('uiEvents', { downs: 0, ups: 0, taps: 0, cancels: 0 })
    world.events.on<UiEvent>(UI_DOWN, () => bump(world, 'downs'))
    world.events.on<UiEvent>(UI_UP, () => bump(world, 'ups'))
    world.events.on<UiEvent>(UI_TAP, () => bump(world, 'taps'))
    world.events.on<UiEvent>(UI_CANCEL, () => bump(world, 'cancels'))
  },
})

function bump(world: World, key: 'downs' | 'ups' | 'taps' | 'cancels'): void {
  const c = world.blackboard.get('uiEvents') as Record<string, number>
  c[key] = (c[key] ?? 0) + 1
}

export const demo: DemoDef = {
  id: '05-ui',
  title: 'UI：锚点布局 / 指针捕获与阻挡 / Button·Slider·Toggle 状态机',
  modules: ['ui'],
  scene,
  view,
  viewSize: ROOT,
  background: 0x0f1115,
  bots,
  probes,
  // 平衡闭环标准参数：design/constraints.ts 的区间以 runs 5 × 600 tick 的报告为依据
  // 页面验收指南（壳渲染"应看到 / 试一试"，功能验收一键跑 probes）
  guide: {
    shouldSee: ['灰色面板（阻挡指针）、蓝色按钮、滑杆（填充 + 把手）、开关', '面板外的粉点（世界空间）', 'HUD：clicks / slider / toggles / blocked / dragging'],
    try: [
      {
        do: '点按钮',
        expect: '按下变深、松开 clicks +1；按住滑出面板再松开不计',
      },
      {
        do: '拖滑杆',
        expect: '填充跟随，HUD slider 变',
      },
      {
        do: '点开关',
        expect: '变色，toggles +1',
      },
      {
        do: '在空白处按住',
        expect: '粉点朝指针走（未被 UI 阻挡）；面板上按住则 blocked +1、粉点不动',
      },
    ],
  },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 30, seed: 1, bot: 'clicker' },
}
