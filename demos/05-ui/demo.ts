import {
  Text, UI_CANCEL, UI_DOWN, UI_TAP, UI_UP, Position, Tag, UiBox, UiButton, UiRect, UiScroll, Velocity, Visual, bitmapTextSize, buttonApply, defineScene, defineSystem, layoutRect, pagerWindow, sliderValueAt,
  stepClamp, toggleApply, uiChanges, uiEvents, uiSystem, uiWidgetsSystem,
  type ButtonState, type SliderState, type ToggleState, type UiAlign, type UiButtonData, type UiEvent, type UiJustify, type World,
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
 * 右侧（x ≥ 345）是 UI 套件：页签（UiButton 单选组）· 步进器（stepClamp）· 滚动列表（UiBox + UiScroll 容器布局、拖动）· 九宫格按钮（nineSlice 视图）。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

/** 左侧原有控件的锚点空间（不动）；画布比它宽，右侧放套件（容器全部用 ax 0 + 偏移定位） */
export const ROOT = { x: 0, y: 0, w: 400, h: 300 }
export const VIEW = { x: 0, y: 0, w: 560, h: 300 }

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

/** 套件里的文字都是内置 3×5 字模 × 2；bitmapText 顶对齐 → Text.dy 把字压到槽位中线 */
const TEXT_SCALE = 2
function setLabel(world: World, id: number, text: string): void {
  const td = world.get(id, Text)
  if (!td) return
  td.text = text
  td.dy = (-bitmapTextSize(text).h * TEXT_SCALE) / 2
}

const TAG = { tab: 'kitTab', step: 'kitStep', pill: 'kitPill', rowBtn: 'kitRowBtn', tabBox: 'kitTabs', stepBox: 'kitStepper', scroll: 'kitScroll', row: 'kitRow', stepVal: 'kitStepVal' }

export const scene = defineScene({
  name: 'ui',
  systems: [
    uiSystem(ROOT),
    uiWidgetsSystem(),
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
          fill.oy = tr.y + fill.h / 2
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
    defineSystem('sim', 'kit', (world) => {
      // UI 套件：ui:change → 页签 / 步进值 / 行按钮 / 九宫格按钮计数；UiButton 的 pressed / selected → Visual.tint（rect / nineSlice 都吃）；滚动 offset → HUD
      const t = tuning(world)
      const k = t.kit
      for (const ch of uiChanges(world)) {
        const tag = world.get(ch.id, Tag)?.value
        if (tag === TAG.tab) world.blackboard.set('tab', ch.value)
        else if (tag === TAG.step) world.blackboard.set('stepper', stepClamp(Number(world.blackboard.get('stepper') ?? k.step.value), (ch.value as number) > 0 ? 1 : -1, k.step.min, k.step.max, k.step.step))
        else if (tag === TAG.rowBtn) world.blackboard.set('rowClicks', Number(world.blackboard.get('rowClicks') ?? 0) + 1)
        else if (tag === TAG.pill) world.blackboard.set('pillTaps', Number(world.blackboard.get('pillTaps') ?? 0) + 1)
        world.blackboard.set('changes', Number(world.blackboard.get('changes') ?? 0) + 1)
      }
      setLabel(world, findTagged(world, TAG.stepVal), String(world.blackboard.get('stepper') ?? k.step.value))
      const tintOf = (b: UiButtonData): number => (b.selected ? 0xa5b4fc : b.pressed ? 0x818cf8 : 0xffffff)
      world.query(UiButton, Visual, (id, b, v) => {
        if (world.get(id, Tag)?.value.startsWith('kit')) v.tint = tintOf(b)
      })
      const pillUi = world.get(findTagged(world, TAG.pill), UiRect)
      if (pillUi) pillUi.w = k.pill.w + Math.round(40 * Math.sin(world.tick * 0.05)) // 九宫格：每 tick 改宽，不重建视图
      const sc = world.get(findTagged(world, TAG.scroll), UiScroll)
      if (sc) world.blackboard.set('scroll', Math.round(sc.offset))
      const pg = pagerWindow(6, 4, 1) // 分页小工具：第 2 页 = 下标 4 起 2 项 / 共 2 页
      world.blackboard.set('pageWindow', `${pg.start}+${pg.count}/${pg.pages}`)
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
    buildKit(world)
  },
})

/** 右侧的 UI 套件：全部用容器排版（UiBox），坐标只写在最外层容器的锚点上 */
function buildKit(world: World): void {
  const t = tuning(world)
  const k = t.kit
  const x = 345
  // 容器：Position 由 layoutUi 写；带 Visual 做底板；interactive 只给滚动视口（拖动要从它发起）
  const box = (rect: { x: number; y: number; w: number; h: number }, o: { dir: 'row' | 'col'; gap: number; padX: number; padY: number; align: UiAlign; justify: UiJustify }, interactive = false, scroll = false): number =>
    world.spawn(
      Position({ x: 0, y: 0 }),
      Visual({ key: 'kitPanel', z: 1, space: 'screen' }),
      UiRect({ interactive, ax: 0, ay: 0, ox: rect.x + rect.w / 2, oy: rect.y + rect.h / 2, w: rect.w, h: rect.h }),
      UiBox(o),
      ...(scroll ? [UiScroll({ threshold: k.list.threshold })] : []),
    )
  const label = (parent: number, text: string, w: number, h: number, tag = 'kitLabel'): number =>
    world.spawn(Position({ x: 0, y: 0 }), Visual({ key: 'kitText', z: 4, space: 'screen' }), Text({ text, size: 2, color: 0xe2e8f0, dx: 0, dy: (-bitmapTextSize(text).h * TEXT_SCALE) / 2 }), UiRect({ interactive: false, parent, w, h }), Tag({ value: tag }))
  // 按钮 = 一个居中容器（UiBox）+ UiButton 状态 + 里面一个文字槽
  const btn = (parent: number, tag: string, w: number, h: number, text: string, value: number, group?: string): number => {
    const id = world.spawn(
      Position({ x: 0, y: 0 }),
      Visual({ key: 'kitBtn', z: 3, space: 'screen' }),
      UiRect({ parent, w, h }),
      UiBox({ dir: 'row', gap: 0, padX: 0, padY: 0, align: 'center', justify: 'center' }),
      UiButton(group === undefined ? { value } : { value, group }),
      Tag({ value: tag }),
    )
    label(id, text, w - 8, h - 8)
    return id
  }
  // 页签：单选组 tab（第一个默认选中）
  const tabs = box({ x, y: 10, w: 210, h: 36 }, { dir: 'row', gap: 6, padX: 6, padY: 3, align: 'center', justify: 'start' })
  k.tabs.forEach((name, i) => {
    const id = btn(tabs, TAG.tab, 62, 30, name, i, 'tab')
    if (i === 0) world.get(id, UiButton)!.selected = true
  })
  // 步进器：− [值] +（主轴两端对齐）
  const stepper = box({ x, y: 58, w: 210, h: 36 }, { dir: 'row', gap: 8, padX: 6, padY: 2, align: 'center', justify: 'between' })
  btn(stepper, TAG.step, 40, 32, '-', -1)
  label(stepper, String(k.step.value), 80, 32, TAG.stepVal)
  btn(stepper, TAG.step, 40, 32, '+', 1)
  // 滚动列表：视口 210×130 装 6 行（每行 40 + 间距 4 = 260 高，只能看到一部分）；每行 = 文字 + 一个按钮
  const list = box({ x, y: 106, w: 210, h: 130 }, { dir: 'col', gap: 4, padX: 10, padY: 4, align: 'stretch', justify: 'start' }, true, true)
  world.add(list, Tag({ value: TAG.scroll }))
  for (let i = 0; i < k.list.rows; i++) {
    const row = world.spawn(
      Position({ x: 0, y: 0 }),
      Visual({ key: 'kitRow', z: 2, space: 'screen' }),
      UiRect({ parent: list, w: 190, h: k.list.rowH }),
      UiBox({ dir: 'row', gap: 6, padX: 6, padY: 0, align: 'center', justify: 'between' }),
      Tag({ value: TAG.row }),
    )
    label(row, `Row ${i + 1}`, 100, 20)
    btn(row, TAG.rowBtn, 40, 30, 'x', i)
  }
  // 九宫格按钮：宽度每 tick 变（pill9 纹理由 web/main.ts 上传；改 UiRect 尺寸不重建视图）
  const pill = world.spawn(
    Position({ x: 0, y: 0 }),
    Visual({ key: 'kitPill', z: 3, space: 'screen' }),
    UiRect({ ax: 0, ay: 0, ox: x + k.pill.w / 2, oy: 246 + k.pill.h / 2, w: k.pill.w, h: k.pill.h }),
    UiBox({ dir: 'row', gap: 0, padX: 0, padY: 0, align: 'center', justify: 'center' }),
    UiButton(),
    Tag({ value: TAG.pill }),
  )
  label(pill, '9-slice', k.pill.w, k.pill.h)
  world.blackboard.set('tab', 0)
  world.blackboard.set('stepper', k.step.value)
  world.blackboard.set('scroll', 0)
  world.blackboard.set('changes', 0)
  world.blackboard.set('rowClicks', 0)
  world.blackboard.set('pillTaps', 0)
}

function bump(world: World, key: 'downs' | 'ups' | 'taps' | 'cancels'): void {
  const c = world.blackboard.get('uiEvents') as Record<string, number>
  c[key] = (c[key] ?? 0) + 1
}

export const demo: DemoDef = {
  id: '05-ui',
  title: 'UI：锚点布局 / 指针捕获与阻挡 / Button·Slider·Toggle 状态机 / 容器布局·页签·步进·滚动·九宫格',
  modules: ['ui'],
  scene,
  view,
  viewSize: VIEW,
  background: 0x0f1115,
  bots,
  probes,
  // 平衡闭环标准参数：design/constraints.ts 的区间以 runs 5 × 600 tick 的报告为依据
  // 页面验收指南（壳渲染"应看到 / 试一试"，功能验收一键跑 probes）
  guide: {
    shouldSee: ['灰色面板（阻挡指针）、蓝色按钮、滑杆（填充 + 把手）、开关', '面板外的粉点（世界空间）', 'HUD：clicks / slider / toggles / blocked / dragging', '右侧：三个页签（第一个选中偏紫）、− 3 + 步进器、6 行的滚动列表、一枚宽度在变的胶囊按钮（九宫格）', 'HUD：tab / stepper / scroll / changes / rowClicks / pillTaps'],
    try: [
      { do: '点按钮', expect: '按下变深、松开 clicks +1；按住滑出面板再松开不计' },
      { do: '拖滑杆', expect: '填充跟随，HUD slider 变' },
      { do: '点开关', expect: '变色，toggles +1' },
      { do: '在空白处按住', expect: '粉点朝指针走（未被 UI 阻挡）；面板上按住则 blocked +1、粉点不动' },
      { do: '点右侧页签 B / C', expect: '被点的那个变紫、其它变灰（单选组），HUD tab = 1 / 2，changes +1' },
      { do: '点步进器的 − / +', expect: '中间的数变化、钳在 0~10，HUD stepper 跟随' },
      { do: '在列表上按住上下拖', expect: '行跟着手指滚（视口裁剪，上下不溢出），HUD scroll 变化；在某一行的 x 上点一下 = rowClicks +1，拖它则不算点击' },
    ],
  },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 30, seed: 1, bot: 'clicker' },
}
