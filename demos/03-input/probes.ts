import {
  BUTTONS, GESTURE_EVENT, DEFAULT_GESTURE_CONFIG, Position, clonePartial, defineProbe, emptyGestureState, gestureSystem, gestureTrackOf, isEmptyInput, isIdleInput, pointersIn,
  recognizeGestures, zeroInput, InputManager,
  type Axes, type ButtonName, type Gesture, type GestureConfig, type GestureState, type GestureTrack, type GestureType, type InputSnapshot, type InputState, type PartialInput,
  type PointerInput, type PointerState, type Probe, type ScriptedInput, type World,
} from '@neg/engine'
import { findTagged } from '../_shared/kit'
import { PointerTag } from './demo'

interface S {
  cursor: number
}

const setup = (world: World): S => ({ cursor: findTagged(world, 'cursor') })

const pointer = (f: number, id: number, phase: 'down' | 'move' | 'up', x: number, y: number): ScriptedInput => ({ f, type: 'pointer', id, phase, x, y })

/** 脚本化指针与键盘：手势、边沿、输入管理器 */
export const probes: Probe<S>[] = [
  defineProbe({
    id: 'gestures_scripted',
    ticks: 120,
    inputs: [
      // tap：f1 按下，f4 抬起
      pointer(1, 1, 'down', 50, 50), pointer(4, 1, 'up', 52, 51),
      // longPress：f10 按住 40 tick
      pointer(10, 2, 'down', 300, 200), pointer(50, 2, 'up', 301, 200),
      // swipe：f60 → f70 位移 80
      pointer(60, 3, 'down', 20, 150), pointer(65, 3, 'move', 60, 150), pointer(70, 3, 'up', 100, 150),
      // pinch：f90 两指起，f95 拉开
      pointer(90, 4, 'down', 180, 150), pointer(90, 5, 'down', 220, 150), pointer(95, 4, 'move', 160, 150), pointer(95, 5, 'move', 240, 150), pointer(100, 4, 'up', 160, 150), pointer(100, 5, 'up', 240, 150),
    ],
    setup,
    expect: (_s, t) => {
      const gestures: Gesture[] = t.events.filter((e) => e.type === GESTURE_EVENT).map((e) => e.payload as Gesture)
      const types = gestures.map((g) => g.type)
      t.eq(types.filter((x) => x === 'tap').length, 1, 'tap 一次')
      t.eq(types.filter((x) => x === 'longPress').length, 1, 'longPress 一次（只触发一次）')
      t.eq(gestures.find((g) => g.type === 'longPress')?.tick, 39, 'longPress 在按下后第 30 tick 触发（f=10 → tick 9 → 39）')
      const swipe = gestures.find((g) => g.type === 'swipe')
      t.truthy(swipe && swipe.dx === 80 && swipe.dy === 0, 'swipe 带 dx=80 dy=0')
      const pinches = gestures.filter((g) => g.type === 'pinch')
      t.eq(pinches.length, 10, 'pinch：两指按住的 10 个 tick 每帧一次（tick 89..98）')
      t.near(pinches[pinches.length - 1]?.scale ?? 0, 80 / 40, 1e-9, 'pinch 末帧 scale = 80/40')
      t.eq(t.world.blackboard.get('count_tap'), 1, 'fx 计数：tap')
      t.eq(t.world.blackboard.get('count_pinch'), 10, 'fx 计数：pinch 每帧一个特效')
      t.eq(t.world.blackboard.get('gestures'), [], '无手势的 tick gestures 为空数组')
      t.noErrors()
    },
  }),
  defineProbe({
    id: 'recognize_pure',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const cfg: GestureConfig = { ...DEFAULT_GESTURE_CONFIG }
      const st: GestureState = emptyGestureState()
      const mk = (ps: PointerState[]): InputState => ({ ...zeroInput(), pointers: ps })
      const p = (id: number, x: number, y: number, down: boolean, released = false): PointerState => ({ id, x, y, down, pressed: down, released, blockedBy: null })
      recognizeGestures(st, mk([p(1, 0, 0, true)]), 0, cfg)
      const track: GestureTrack | undefined = st.tracks[0]
      t.eq(track?.downTick, 0, 'GestureTrack.downTick')
      const g = recognizeGestures(st, mk([p(1, 2, 1, false, true)]), 5, cfg)
      t.eq(g[0]?.type, 'tap', '纯函数 tap')
      const gt: GestureType = g[0]!.type
      t.eq(gt, 'tap', 'GestureType')
      t.eq(st.tracks.length, 0, '抬起后 track 清除')
    },
  }),
  defineProbe({
    id: 'keyboard_edges',
    ticks: 10,
    inputs: [
      { f: 1, type: 'key', button: 'right', phase: 'down' },
      { f: 1, type: 'key', button: 'a', phase: 'down' },
      { f: 2, type: 'key', button: 'a', phase: 'up' },
      { f: 5, type: 'key', button: 'up', phase: 'down' },
    ],
    setup,
    expect: (_s, t) => {
      const w = t.world
      t.eq(w.blackboard.get('cursorX'), 220, '按住 right：10 tick 每步 2px → 220')
      t.eq(w.blackboard.get('held'), ['up', 'right'], 'held = 仍在按住的按钮（按 BUTTONS 顺序）')
      t.eq(w.blackboard.get('flashes'), 1, '按下 a 触发一次闪白特效')
      const snap = new InputManager()
      snap.set({ buttons: { a: true }, axes: { x: -1 }, pointers: [{ id: 1, x: 2, y: 3, down: true }] })
      snap.beginTick()
      const saved: InputSnapshot = snap.snapshot()
      t.truthy(saved.current.buttons.a && saved.current.pointers[0]?.id === 1, 'InputSnapshot')
      snap.set({ buttons: { a: false }, pointers: [] })
      snap.beginTick()
      snap.restore(saved)
      snap.beginTick()
      t.truthy(snap.state.buttons.a && snap.state.axes.x === -1, 'InputManager restore')
      const pi: PointerInput = { id: 1, x: 1, y: 2, down: true }
      const partial: PartialInput = { axes: { x: 1, y: 0 }, buttons: { b: true }, pointers: [pi] }
      const axes: Axes = partial.axes as Axes
      const bn: ButtonName = 'b'
      t.eq([axes.x, partial.buttons?.[bn], clonePartial(partial).pointers?.[0]?.x, isEmptyInput({}), isEmptyInput(partial)], [1, true, 1, true, false], 'PartialInput / clonePartial / isEmptyInput / Axes / ButtonName')
      t.eq([isEmptyInput({ buttons: { a: false } }), isEmptyInput({ axes: { x: 0, y: 0 } }), isIdleInput({ buttons: { a: false } }), isIdleInput({ axes: { x: 0, y: 0 } }), isIdleInput({ axes: { x: 0.5 } })], [false, false, true, true, false], 'isEmptyInput = 没提供字段；isIdleInput = 没有按住（bot 的松开 / 归零是指令，必须应用）')
      t.eq(BUTTONS.length, 9, 'BUTTONS')
    },
  }),
  defineProbe({
    id: 'pointers_and_blocking',
    ticks: 3,
    inputs: [pointer(1, 1, 'down', 200, 150), pointer(1, 2, 'down', 30, 30)],
    setup,
    expect: (_s, t) => {
      const w = t.world
      t.eq(w.blackboard.get('pointersDown'), 2, '两个指针按下')
      t.eq(w.blackboard.get('inCenter'), 1, 'pointersIn 中心区域（未被 UI 阻挡）')
      t.eq(w.count(Position), 1 + 2 + 3, 'cursor + 2 指针视图 + 3 个 pinch 特效（两指按住的每帧一个）')
      const blocked: PointerState = { id: 9, x: 200, y: 150, down: true, pressed: true, released: false, blockedBy: 1 }
      t.eq(pointersIn({ x: 150, y: 100, w: 100, h: 100 }, { ...zeroInput(), pointers: [blocked] }).length, 0, '被 UI 阻挡的指针不算')
      t.eq(typeof gestureSystem, 'function', 'gestureSystem 工厂')
    },
  }),

  // 按住 40 tick：长按在第 30 tick 识别 → 期间指针点保持粉色（gestureTrackOf.longPressFired）；松开后轨道与指针点都消失
  defineProbe({
    id: 'pointer_long_state',
    ticks: 45,
    setup,
    inputs: [
      { f: 1, type: 'pointer', id: 1, phase: 'down', x: 100, y: 80 },
      { f: 41, type: 'pointer', id: 1, phase: 'up', x: 100, y: 80 },
    ],
    expect: (_s, t) => {
      const w = t.world
      t.eq(t.events.filter((e) => e.type === GESTURE_EVENT && (e.payload as Gesture).type === 'longPress').length, 1, 'longPress 一次')
      t.eq(w.blackboard.get('longHeldTicks'), 10, '长按识别后到松开前（tick 30..39）指针点一直是粉色态：10 tick')
      t.falsy(gestureTrackOf(w, 1), '松开后轨道消失')
      t.eq(w.count(PointerTag), 0, '松开后指针点消失')
    },
  }),
  // 悬停位置（L0）：没有按下的鼠标位置进 InputState.mouse —— 鼠标瞄准 / 悬停提示的输入源（曾只能靠壳往私有键里写）
  defineProbe({
    id: 'hover_mouse',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      t.eq(w.input.mouse, null, '初始：没有悬停')
      w.setInput({ mouse: { x: 120, y: 80 } })
      w.step()
      t.eq(w.input.mouse, { x: 120, y: 80 }, 'setInput({ mouse }) → 下一 tick 系统能读到（设计坐标）')
      w.step()
      t.eq(w.input.mouse, { x: 120, y: 80 }, '省略 = 保持上一 tick')
      t.eq([w.input.pressed.a, w.input.released.a, w.input.pointers.length], [false, false, 0], '悬停不产生任何边沿，也不算指针')
      w.setInput({ mouse: null })
      w.step()
      t.eq(w.input.mouse, null, 'null = 离开画布')
    },
  }),
]
