import {
  UI_CANCEL, UI_CHANGE, UI_DOWN, UI_EVENTS_KEY, UI_MOVE, UI_TAP, UI_UP, Position, Tag, Text, UiButton, UiRect, UiScroll, Visual, buttonApply, defineProbe, dispatchUi, hitTest, layoutChildren, layoutRect, layoutUi,
  pagerWindow, scrollBy, scrollClamp, stepClamp, sliderValueAt, toggleApply, uiChanges, uiClipRect, uiEvents, type UiBoxLayout,
  type ButtonState, type Probe, type SliderState, type ToggleState, type UiAlign, type UiChangeEvent, type UiEvent, type UiEventType, type UiJustify, type UiScrollData, type UiRectData, type World,
} from '@neg/engine'
import { findTagged } from '../_shared/kit'
import { ROOT, tuning } from './demo'

interface S {
  panel: number
  button: number
  slider: number
  toggle: number
  dot: number
  /** 右侧 UI 套件的实体（kit_* 探针用） */
  kit?: K
}

/** 右侧 UI 套件的实体 */
interface K {
  tabs: number[]
  stepMinus: number
  stepVal: number
  stepPlus: number
  scroll: number
  rows: number[]
  rowBtns: number[]
}
/** 某个 Tag 的全部实体（spawn 顺序 = id 升序） */
const tagged = (world: World, tag: string): number[] => {
  const ids: number[] = []
  world.query(Tag, (id, tg) => {
    if (tg.value === tag) ids.push(id)
  })
  return ids.sort((a, b) => a - b)
}
const kitSetup = (world: World): S => {
  const steps = tagged(world, 'kitStep')
  const rows = tagged(world, 'kitRow')
  return { ...setup(world), kit: { tabs: tagged(world, 'kitTab'), stepMinus: steps[0]!, stepVal: tagged(world, 'kitStepVal')[0]!, stepPlus: steps[1]!, scroll: tagged(world, 'kitScroll')[0]!, rows, rowBtns: tagged(world, 'kitRowBtn') } }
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
  defineProbe({
    id: 'kit_layout',
    ticks: 1,
    setup: kitSetup,
    expect: (state, t) => {
      const s = state.kit!
      const w = t.world
      const P = (id: number): [number, number] => {
        const p = w.get(id, Position)!
        return [p.x, p.y]
      }
      // 纯排版：行 + gap + padding + 交叉轴 center + 主轴 end
      const o: UiBoxLayout = { dir: 'row', gap: 10, padX: 5, padY: 5, align: 'center', justify: 'end' }
      t.eq(layoutChildren({ x: 0, y: 0, w: 100, h: 50 }, [{ w: 20, h: 10 }, { w: 30, h: 20 }], o), [
        { x: 35, y: 20, w: 20, h: 10 },
        { x: 65, y: 15, w: 30, h: 20 },
      ], 'layoutChildren：内容区 90×40，剩余 30 靠末；交叉轴居中')
      const aligns: UiAlign[] = ['start', 'center', 'end', 'stretch']
      const justs: UiJustify[] = ['start', 'center', 'end', 'between', 'around']
      t.eq([aligns.length, justs.length, layoutChildren({ x: 0, y: 0, w: 10, h: 10 }, [], o, Number.POSITIVE_INFINITY)], [4, 5, []], 'UiAlign / UiJustify 取值；空子项 / 无界主轴')
      // 容器排版（坐标只写在最外层容器的锚点上）：页签容器 {345,10,210,36} pad 6/3 gap 6，三个 62×30
      t.eq(s.tabs.map(P), [
        [382, 28],
        [450, 28],
        [518, 28],
      ], '页签：row + gap 6，交叉轴 center')
      t.eq([P(s.stepMinus)[0], P(s.stepVal)[0], P(s.stepPlus)[0]], [371, 450, 529], '步进器：justify between 把 − / 值 / + 两端对齐')
      t.eq([w.get(s.rows[0]!, UiRect)!.w, P(s.rows[0]!)[1], P(s.rows[1]!)[1], P(s.rows[5]!)[1]], [190, 130, 174, 350], '滚动列表：行撑满视口宽（stretch 写回 UiRect.w），沿主轴向下排到视口外')
      const sc = w.get(s.scroll, UiScroll)!
      t.eq([sc.contentH, sc.offset, sc.threshold], [268, 0, 8], '内容高 = 6 行 × 40 + 5 × 4 + 上下 pad 4×2；初始 offset 0')
      t.eq(uiClipRect(w, s.rows[5]!), { x: 345, y: 106, w: 210, h: 130 }, 'uiClipRect：行所在滚动视口的矩形')
      t.eq(uiClipRect(w, state.panel), null, '不在滚动容器里的实体没有裁剪矩形')
      t.eq([scrollClamp(30, 268, 130), scrollClamp(500, 268, 130), scrollClamp(7, 60, 60)], [30, 138, 0], 'scrollClamp：钳进 [0, 内容 − 视口]；内容不比视口高 = 0')
      const sd: UiScrollData = { contentH: 268, offset: 0, threshold: 8 }
      t.eq([scrollBy(sd, -40, 130), scrollBy(sd, -500, 130), scrollBy(sd, 30, 130)], [40, 138, 108], 'scrollBy：手指向上拖 40 → offset 40；钳位；向下拖回 30')
      t.eq([stepClamp(3, 1, 0, 10, 1), stepClamp(10, 1, 0, 10, 1), stepClamp(0, -1, 0, 10, 1)], [4, 10, 0], 'stepClamp：步进钳位')
      t.eq(pagerWindow(6, 4, 1), { page: 1, pages: 2, start: 4, count: 2 }, 'pagerWindow：第 2 页 = 下标 4 起 2 项')
      t.eq([w.blackboard.get('pageWindow'), w.blackboard.get('tab'), w.blackboard.get('stepper'), w.blackboard.get('scroll')], ['4+2/2', 0, 3, 0], 'HUD 镜像')
      t.eq([w.get(s.tabs[0]!, UiButton)!.selected, w.get(s.tabs[1]!, UiButton)!.selected, w.get(s.tabs[0]!, Visual)!.tint, w.get(s.tabs[1]!, Visual)!.tint], [true, false, 0xa5b4fc, 0xffffff], '默认选中第一个页签：选中 = 偏紫，其它 = 白（rect 吃 Visual.tint）')
      t.eq(w.get(s.stepVal, Text)!.text, '3', '步进值标签')
    },
  }),
  defineProbe({
    id: 'kit_widgets',
    ticks: 12,
    inputs: [ptr(1, 'down', 450, 28), ptr(2, 'up', 450, 28), ptr(4, 'down', 518, 28), ptr(5, 'up', 518, 28), ptr(7, 'down', 529, 76), ptr(8, 'up', 529, 76), ptr(10, 'down', 371, 76), ptr(10, 'up', 371, 76)],
    setup: kitSetup,
    expect: (state, t) => {
      const s = state.kit!
      const w = t.world
      const sel = (): boolean[] => s.tabs.map((id) => w.get(id, UiButton)!.selected)
      t.eq(sel(), [false, false, true], '点 B 再点 C：单选组只剩 C')
      t.eq([w.blackboard.get('tab'), w.blackboard.get('changes')], [2, 4], 'ui:change：页签 B、C + 步进 + − → tab 2、changes 4')
      t.eq([w.get(s.tabs[2]!, Visual)!.tint, w.get(s.tabs[1]!, Visual)!.tint], [0xa5b4fc, 0xffffff], '选中的页签着色，其余恢复')
      t.eq([w.blackboard.get('stepper'), w.get(s.stepVal, Text)!.text], [3, '3'], '步进：+ 后 −（同一 tick 按下并抬起 = 快速点击）→ 回到 3')
      t.eq([w.get(s.stepMinus, UiButton)!.pressed, w.get(s.stepPlus, UiButton)!.pressed, w.get(s.stepMinus, UiButton)!.selected, w.get(s.stepMinus, Visual)!.tint], [false, false, false, 0xffffff], '抬起后 pressed 复位；步进是普通动作按钮（不改 selected）、着色恢复')
      t.eq(uiChanges(w), [], '最后一拍之后没有新的 change')
      t.eq([UI_CHANGE, UI_MOVE], ['ui:change', 'ui:move'], '事件名')
      const ch: UiChangeEvent = { type: 'change', id: s.tabs[1]!, pointerId: 1, group: 'tab', value: 1 }
      t.eq([ch.type, ch.group, ch.value], ['change', 'tab', 1], 'UiChangeEvent 形状')
    },
  }),
  defineProbe({
    id: 'kit_scroll',
    ticks: 24,
    inputs: [ptr(1, 'down', 400, 130), ptr(3, 'move', 400, 100), ptr(5, 'move', 400, 15), ptr(7, 'up', 400, 15), ptr(9, 'down', 519, 191), ptr(10, 'up', 519, 191), ptr(12, 'down', 519, 191), ptr(13, 'move', 519, 188), ptr(14, 'up', 519, 188), ptr(16, 'down', 519, 100), ptr(17, 'up', 519, 100)],
    setup: kitSetup,
    expect: (state, t) => {
      const s = state.kit!
      const w = t.world
      const sc = w.get(s.scroll, UiScroll)!
      t.eq([sc.offset, w.blackboard.get('scroll'), w.get(s.rows[0]!, Position)!.y, w.get(s.rows[5]!, Position)!.y], [115, 115, 15, 235], '从第 1 行起拖 115 px → 容器接管、offset 115、行整体上移（下面的行进了视口）')
      t.eq([w.blackboard.get('rowClicks'), w.blackboard.get('changes')], [2, 2], '点第 5 行的 x + 阈值内抖动 3 px 再抬起 = 两次点击；拖动本身不算')
      t.eq([w.get(s.rowBtns[2]!, Position)!.y, uiClipRect(w, s.rowBtns[5]!)], [103, { x: 345, y: 106, w: 210, h: 130 }], '第 3 行的按钮中心在 103：矩形伸进视口但中心在视口上方；裁剪矩形仍是视口')
      t.eq(w.blackboard.get('uiEvents'), { downs: 4, ups: 3, taps: 2, cancels: 2 }, '事件：行 down → 行 cancel + 容器 down + 容器 up/cancel（拖）+ 两次点击；按在 (519,100) = 第 3 行按钮的矩形里但已滚出视口 → 不命中（没有 down）')
      t.eq(w.input.pointers.find((p) => p.id === 1)?.blockedBy ?? null, null, '抬起后指针释放')
    },
  }),
]
