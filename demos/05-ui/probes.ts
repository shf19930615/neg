import {
  UI_CANCEL, UI_DOWN, UI_EVENTS_KEY, UI_TAP, UI_UP, Position, UiRect, Visual, buttonApply, defineProbe, dispatchUi, hitTest, layoutRect, layoutUi, sliderValueAt, toggleApply, uiEvents,
  type ButtonState, type Probe, type SliderState, type ToggleState, type UiEvent, type UiEventType, type UiRectData, type World,
} from '@neg/engine'
import { findTagged } from '../_shared/kit'
import { ROOT, tuning } from './demo'

interface S {
  panel: number
  button: number
  slider: number
  toggle: number
  dot: number
}

const setup = (world: World): S => ({ panel: findTagged(world, 'panel'), button: findTagged(world, 'button'), slider: findTagged(world, 'slider'), toggle: findTagged(world, 'toggle'), dot: findTagged(world, 'dot') })
const ptr = (f: number, phase: 'down' | 'move' | 'up', x: number, y: number, id = 1) => ({ f, type: 'pointer' as const, id, phase, x, y })

/** 锚点布局 / 捕获与阻挡 / 三个状态机 */
export const probes: Probe<S>[] = [
  defineProbe({
    id: 'layout',
    ticks: 2,
    setup,
    expect: (s, t) => {
      const w = t.world
      t.eq([w.get(s.panel, Position)?.x, w.get(s.panel, Position)?.y], [200, 60], 'panel：ax 0.5 + oy 60')
      t.eq([w.get(s.button, Position)?.x, w.get(s.button, Position)?.y], [100, 60], 'button：ax 0.25')
      t.eq([w.get(s.slider, Position)?.x, w.get(s.slider, Position)?.y], [280, 50], 'slider：ax 0.7')
      t.eq([w.get(s.toggle, Position)?.x, w.get(s.toggle, Position)?.y], [100, 90], 'toggle')
      t.eq(layoutRect(ROOT, w.get(s.slider, UiRect)!), { x: 220, y: 46, w: 120, h: 8 }, 'layoutRect：滑杆轨道')
      t.eq(w.get(findTagged(w, 'thumb'), Position)?.x, 220 + 120 * 0.4, '把手按初始值 40 落位')
      t.eq(w.get(findTagged(w, 'fill'), UiRect)?.w, 48, '填充宽度 = 轨道 × 40%')
      t.eq(w.blackboard.get('slider'), 40, '初始滑杆值')
      t.eq(w.blackboard.get('blocked'), 0, '无指针时无阻挡')
    },
  }),
  defineProbe({
    id: 'button_click',
    ticks: 6,
    inputs: [ptr(1, 'down', 100, 60), ptr(3, 'up', 101, 61)],
    setup,
    expect: (s, t) => {
      const w = t.world
      t.eq(w.blackboard.get('uiEvents'), { downs: 1, ups: 1, taps: 1, cancels: 0 }, 'down → up → tap 各一次')
      t.eq(w.blackboard.get('clicks'), 1, 'clicks = 1')
      t.eq(w.blackboard.get('pressed'), false, '抬起后 pressed 复位')
      t.eq(w.get(s.button, Visual)?.key, 'button', '抬起后视觉回到 button')
      t.eq(w.blackboard.get('blocked'), 0, '抬起后无阻挡')
    },
  }),
  defineProbe({
    id: 'button_cancel',
    ticks: 6,
    inputs: [ptr(1, 'down', 100, 60), ptr(3, 'up', 200, 250)],
    setup,
    expect: (_s, t) => {
      const w = t.world
      t.eq(w.blackboard.get('uiEvents'), { downs: 1, ups: 1, taps: 0, cancels: 1 }, '滑出后抬起 → cancel')
      t.eq(w.blackboard.get('clicks'), undefined, '没有点击')
    },
  }),
  defineProbe({
    id: 'slider_drag',
    ticks: 8,
    inputs: [ptr(1, 'down', 250, 50), ptr(3, 'move', 310, 50), ptr(5, 'up', 310, 50), ptr(7, 'down', 400, 50)],
    setup,
    expect: (_s, t) => {
      const w = t.world
      t.eq(w.blackboard.get('slider'), 75, '拖到 310 → (310-220)/120 = 75%')
      t.eq(w.blackboard.get('dragging'), false, '抬起后 dragging=false')
      t.eq(w.get(findTagged(w, 'thumb'), Position)?.x, 220 + 120 * 0.75, '把手跟随到 75%')
      t.eq(w.get(findTagged(w, 'fill'), UiRect)?.w, 90, '填充宽度跟随')
      // 按在轨道右侧之外（400,50）：落在 panel 上而非滑杆 → 值不变
      t.eq(w.blackboard.get('slider'), 75, '按在面板空白处不改变滑杆')
    },
  }),
  defineProbe({
    id: 'toggle_tap',
    ticks: 6,
    inputs: [ptr(1, 'down', 100, 90), ptr(2, 'up', 100, 90), ptr(4, 'down', 100, 90), ptr(5, 'up', 100, 90)],
    setup,
    expect: (_s, t) => {
      t.eq(t.world.blackboard.get('checked'), false, '两次切换后回到 false')
      t.eq(t.world.blackboard.get('toggles'), 2, 'toggles = 2')
    },
  }),
  defineProbe({
    id: 'blocking',
    ticks: 4,
    inputs: [ptr(1, 'down', 200, 80), ptr(2, 'down', 300, 250, 2)],
    setup,
    expect: (s, t) => {
      const w = t.world
      const blocked = w.input.pointers.find((p) => p.id === 1)
      t.eq(blocked?.blockedBy, s.panel, '按在面板空白处 → 被面板捕获')
      const free = w.input.pointers.find((p) => p.id === 2)
      t.eq(free?.blockedBy, null, '世界空间指针不被阻挡')
      t.eq(w.blackboard.get('blocked'), 1, 'HUD blocked = 1')
      t.lt(Number(w.blackboard.get('dotDist')), Math.sqrt(100 * 100 + 50 * 50), '粉点朝自由指针移动了')
      t.eq(w.blackboard.get('uiEvents'), { downs: 1, ups: 0, taps: 0, cancels: 0 }, '面板也是 UiRect：产生 down')
    },
  }),
  defineProbe({
    id: 'state_machines',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const b: ButtonState = { pressed: false }
      t.eq([buttonApply(b, 'down'), b.pressed, buttonApply(b, 'up'), buttonApply(b, 'up')], [false, true, true, false], 'buttonApply：down 不算点击，抬起那一下算')
      t.eq(buttonApply(b, 'down', true), false, 'disabled 按钮不响应')
      const s: SliderState = { min: 0, max: 10, value: 0, dragging: false }
      t.eq([sliderValueAt(s, { x: 0, y: 0, w: 100, h: 8 }, 25), sliderValueAt(s, { x: 0, y: 0, w: 100, h: 8 }, 200), sliderValueAt({ ...s, min: 3, max: 3 }, { x: 0, y: 0, w: 100, h: 8 }, 50)], [2.5, 10, 3], 'sliderValueAt：比例 / 钳位 / min==max')
      const tg: ToggleState = { checked: false }
      t.eq([toggleApply(tg), tg.checked, toggleApply(tg)], [true, true, false], 'toggleApply')
      t.truthy(hitTest({ x: 0, y: 0, w: 10, h: 10 }, 10, 10) && !hitTest({ x: 0, y: 0, w: 10, h: 10 }, 10.5, 10), 'hitTest')
      const ui: UiRectData = UiRect().data
      t.eq([ui.interactive, ui.w, ui.h, ui.disabled], [true, 80, 24, false], 'UiRect 默认值')
      const types: UiEventType[] = ['down', 'up', 'tap', 'cancel']
      t.eq([UI_DOWN, UI_UP, UI_TAP, UI_CANCEL], types.map((k) => `ui:${k}`), 'UI_* 事件名')
      const ev: UiEvent = { type: 'tap', id: 1, pointerId: 1, x: 0, y: 0 }
      t.eq(ev.type, 'tap', 'UiEvent.type')
      t.eq(UI_EVENTS_KEY, '_uiEvents', 'UI_EVENTS_KEY 是私有键（不进哈希）')
      t.eq(uiEvents(t.world), [], 'uiEvents(world)：本 tick 无事件为空数组')
      layoutUi(t.world, ROOT)
      t.eq(dispatchUi(t.world), [], 'dispatchUi：无新按下 → 无事件（uiSystem 已处理过）')
      void tuning
    },
  }),
]
