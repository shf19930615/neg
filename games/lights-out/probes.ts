import {
  MemoryStorage, PrefixStorage, Tag, Text, UI_CANCEL, UI_DOWN, UI_TAP, UiRect, Visual, buttonApply, defineProbe, hashPixels, hitTest, layoutRect, particleCount, uiEvents,
  type ButtonState, type EntityId, type Probe, type World,
} from '@neg/engine'
import { applyPresses, crossCells } from './content'
import {
  ROOT, Btn, Cell, attachStorage, boardOf, buttonIdOf, buttonRect, cellCenter, cellIndexAt, forgeOf, gridLayout, levelOf, levels, pixelsOf, progressOf, starsFor, storageOf, tuning, tweenActiveOf,
  type BtnKind, type CellData,
} from './demo'

/**
 * 每个核心机制一条带数字的 probe。格子点击走真实输入路径（setInput 指针 → InputManager → 命中测试 → 系统），
 * 按钮走引擎 UI（UiRect 捕获 / 阻挡 → uiEvents → ButtonState）。
 */

interface S {
  start: number[]
  undo: EntityId
  reset: EntityId
  sound: EntityId
}

const setup = (world: World): S => ({ start: boardOf(world), undo: buttonIdOf(world, 'undo'), reset: buttonIdOf(world, 'reset'), sound: buttonIdOf(world, 'sound') })

// ── 脚本化输入（与浏览器一样：按下 → 抬起） ─────────────────────────────────────
const down = (world: World, x: number, y: number): void => {
  world.setInput({ pointers: [{ id: 1, x, y, down: true }] })
  world.step()
}
const up = (world: World, x: number, y: number): void => {
  world.setInput({ pointers: [{ id: 1, x, y, down: false }] })
  world.step()
}
const click = (world: World, x: number, y: number): void => {
  down(world, x, y)
  up(world, x, y)
}
/** 一帧之内的 down+up（快速点击）：采样只给一个已经抬起的指针 */
const quickTap = (world: World, x: number, y: number): void => {
  world.setInput({ pointers: [{ id: 1, x, y, down: false }] })
  world.step()
}
const run = (world: World, n: number): number => {
  for (let i = 0; i < n; i++) world.step()
  return world.tick
}
const runTrace = (world: World, n: number): string[] => {
  const out: string[] = []
  for (let i = 0; i < n; i++) {
    world.step()
    out.push(world.hash())
  }
  return out
}
const clickCell = (world: World, index: number): void => {
  const c = cellCenter(world, index)
  click(world, c.x, c.y)
}
const clickButton = (world: World, kind: BtnKind, level = 0): void => {
  const r = buttonRect(world, kind, level)
  click(world, r.x + r.w / 2, r.y + r.h / 2)
}
const num = (world: World, key: string): number => Number(world.blackboard.get(key))
const diffCount = (a: readonly number[], b: readonly number[]): number => a.reduce((n, v, i) => n + (v === b[i] ? 0 : 1), 0)
const popcount = (rows: readonly string[]): number => rows.join('').split('1').length - 1

const cellIdAt = (world: World, index: number): EntityId => {
  const n = levelOf(world).size
  let id: EntityId = -1
  world.query(Cell, (eid, c) => {
    if (id < 0 && world.alive(eid) && c.row * n + c.col === index) id = eid
  })
  return id
}
const cellData = (world: World, index: number): CellData | undefined => world.get(cellIdAt(world, index), Cell)
const cellKey = (world: World, index: number): string | undefined => world.get(cellIdAt(world, index), Visual)?.key
const starIds = (world: World): EntityId[] => {
  const ids: EntityId[] = []
  world.query(Tag, (id, tg) => {
    if (tg.value === 'star') ids.push(id)
  })
  return ids.sort((a, b) => a - b)
}
const bannerId = (world: World): EntityId => {
  let id: EntityId = -1
  world.query(Tag, (eid, tg) => {
    if (id < 0 && tg.value === 'banner') id = eid
  })
  return id
}
const levelButtonVisual = (world: World, level: number): string | undefined => {
  let key: string | undefined
  world.query(Btn, Visual, (id, b, v) => {
    if (key === undefined && world.alive(id) && b.kind === 'level' && b.level === level) key = v.key
  })
  return key
}
const buttonPressedOf = (world: World, id: EntityId): boolean => {
  const p = world.blackboard.get('_lo') as { buttons: Map<EntityId, ButtonState> }
  return p.buttons.get(id)?.pressed ?? false
}
const ptr1 = (world: World): { blockedBy: number | null } | undefined => world.input.pointers.find((p) => p.id === 1)

export const probes: Probe<S>[] = [
  defineProbe({
    id: 'flip_rule',
    description: '点一格翻转十字（角 3 / 边 4 / 中心 5）；局面 = 初始 ⊕ 十字；每次翻灯一次 flip 事件 + 一次播放',
    ticks: 1,
    setup,
    expect: (s, t) => {
      const w = t.world
      const lv = levelOf(w)
      const n = lv.size
      const g = gridLayout(w, n)
      t.eq([n, g.cell, g.pitch, g.ox, g.oy], [3, 60, 64, 40, 74], '第 1 关 3×3：格 60、格距 64、棋盘左上 (40, 74)')
      t.eq(s.start, [0, 0, 0, 1, 0, 0, 1, 1, 0], '初始局面 = levels.yaml 的 start（3 盏亮）')
      t.eq(num(w, 'litCount'), 3, 'litCount = 3')
      t.eq([cellIndexAt(w, g.ox + 30, g.oy + 30), cellIndexAt(w, g.ox + 2.5 * g.pitch, g.oy + 1.5 * g.pitch), cellIndexAt(w, g.ox - 1, g.oy + 10), cellIndexAt(w, 380, 150)], [0, 5, -1, -1], '命中：左上格 0、第 2 行第 3 列 5、棋盘外 / 面板 -1')
      t.eq([crossCells(3, 0, 0).length, crossCells(3, 0, 1).length, crossCells(3, 1, 1).length], [3, 4, 5], 'crossCells：角 3 格、边 4 格、中心 5 格')
      // 角 (0,0)
      clickCell(w, 0)
      let board = boardOf(w)
      t.eq(board, applyPresses(3, s.start, [[0, 0]]), '点角格 (0,0) → 初始 ⊕ 十字')
      t.eq(diffCount(s.start, board), 3, '角格翻转 3 盏')
      // 边 (0,1)
      clickCell(w, 1)
      let prev = board
      board = boardOf(w)
      t.eq(board, applyPresses(3, s.start, [[0, 0], [0, 1]]), '再点边格 (0,1)')
      t.eq(diffCount(prev, board), 4, '边格翻转 4 盏')
      // 中心 (1,1)
      clickCell(w, 4)
      prev = board
      board = boardOf(w)
      t.eq(board, applyPresses(3, s.start, [[0, 0], [0, 1], [1, 1]]), '再点中心 (1,1)')
      t.eq(diffCount(prev, board), 5, '中心格翻转 5 盏')
      t.eq([num(w, 'moves'), num(w, 'presses'), num(w, 'undos')], [3, 3, 0], 'moves = presses = 3')
      t.eq(w.blackboard.get('history'), [0, 1, 4], '撤销栈记录了下标')
      t.eq(t.eventCount('flip'), 3, 'flip 事件 = 按下次数')
      t.eq(num(w, 'audioPlayed'), 3, '每次翻灯播放一次 flip（首次指针解锁音频）')
      t.eq(t.eventCount('flip'), num(w, 'audioPlayed'), '事件对账：flip 事件数 = 播放数')
      t.eq(w.blackboard.get('won'), false, '还有亮灯：未过关')
      let mismatch = 0
      w.query(Cell, Visual, (id, c, v) => {
        if (w.alive(id) && v.key !== (c.lit ? 'bulb_on' : 'bulb_off')) mismatch++
      })
      t.eq(mismatch, 0, '视觉与灯态一致（亮 = bulb_on，灭 = bulb_off）')
      t.eq(cellData(w, 4)?.pressTick, w.tick - 2, '中心格记录了按下的 tick')
      // 弹跳 = popScale × 剩余比例：按下后第 1 tick 剩 (popTicks − 1) / popTicks
      t.near(w.get(cellIdAt(w, 4), Visual)?.scale ?? 0, (g.cell / tuning(w).fx.texture) * (1 + tuning(w).fx.popScale * ((tuning(w).fx.popTicks - 1) / tuning(w).fx.popTicks)), 1e-9, '刚按下的格子放大（弹跳：基础缩放 × (1 + popScale × 剩余比例))')
    },
  }),
  defineProbe({
    id: 'win_detection',
    description: '按解法点完 → 全灭过关：3 星、进度写盘、win 音效、粒子、tween；过关后点格子无效',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      const lv = levelOf(w)
      t.eq([lv.id, lv.par, lv.solution], [1, 1, [[2, 0]]], '第 1 关：目标 1 步，解 = 点 (2,0)')
      const winTick = w.tick // 按下那一 step 的系统看到的 tick
      clickCell(w, 6)
      t.eq(boardOf(w), [0, 0, 0, 0, 0, 0, 0, 0, 0], '全灭')
      t.eq([w.blackboard.get('won'), num(w, 'moves'), num(w, 'presses'), num(w, 'stars'), num(w, 'winTick')], [true, 1, 1, 3, winTick], '过关：1 步 = 目标 → 3 星，winTick = 按下那一 tick')
      t.eq([num(w, 'levelsSolved'), num(w, 'starsTotal'), w.blackboard.get('allClear')], [1, 3, false], '本次通关 1 关、累计 3 星、未全通')
      t.eq(t.eventCount('win'), 1, 'win 事件一次')
      t.eq(t.eventCount('win', (e) => (e.payload as { stars: number }).stars === 3), 1, 'win 事件带 stars 3')
      t.eq(progressOf(w), { 1: { best: 1, stars: 3 } }, '进度：第 1 关最佳 1 步 3 星')
      t.eq(num(w, 'saveWrites'), 1, '写了一次存档')
      t.eq(JSON.parse(storageOf(w).get('progress') ?? 'null'), { 1: { best: 1, stars: 3 } }, '存储里是同一份 JSON')
      t.eq(num(w, 'audioPlayed'), 2, 'flip + win 各播放一次')
      t.eq(t.eventCount('flip') + t.eventCount('win'), num(w, 'audioPlayed'), '事件对账：flip + win = 播放数')
      t.gt(particleCount(w), 0, '过关粒子已发射')
      t.gt(tweenActiveOf(w), 0, '过关 tween 在跑')
      t.eq(num(w, 'autoNextTick'), winTick + tuning(w).win.autoNextTicks, 'autoNextTick = winTick + 150')
      clickCell(w, 0)
      t.eq([num(w, 'moves'), num(w, 'presses'), num(w, 'litCount')], [1, 1, 0], '过关后点格子无效')
      t.eq(w.blackboard.get('won'), true, '仍是过关状态')

    },
  }),
  defineProbe({
    id: 'undo_reset',
    description: 'Undo 退回上一步（moves −1、栈弹出）；空栈无效；Reset 回到初始；过关后 Undo 无效',
    ticks: 1,
    setup,
    expect: (s, t) => {
      const w = t.world
      clickCell(w, 0)
      clickCell(w, 2)
      t.eq(num(w, 'moves'), 2, '点了两格')
      clickButton(w, 'undo')
      t.eq(boardOf(w), applyPresses(3, s.start, [[0, 0]]), 'Undo 一次 → 回到点了一步的局面')
      t.eq([num(w, 'moves'), num(w, 'presses'), num(w, 'undos')], [1, 2, 1], 'moves −1、presses 不变、undos +1')
      t.eq(w.blackboard.get('history'), [0], '撤销栈弹出 2')
      clickButton(w, 'undo')
      t.eq(boardOf(w), s.start, '再 Undo → 初始局面')
      t.eq([num(w, 'moves'), num(w, 'undos')], [0, 2], 'moves 0、undos 2')
      clickButton(w, 'undo')
      t.eq([num(w, 'moves'), num(w, 'undos'), num(w, 'audioPlayed')], [0, 2, 4], '空栈 Undo 无效（2 次翻灯 + 2 次撤销 = 4 次播放）')
      t.eq(t.eventCount('undo'), 2, 'undo 事件 = 有效撤销次数')
      clickCell(w, 4)
      clickButton(w, 'reset')
      t.eq([boardOf(w), num(w, 'moves'), num(w, 'presses'), num(w, 'resets')], [s.start, 0, 0, 1], 'Reset → 初始局面，步数清零')
      t.eq(w.blackboard.get('history'), [], '撤销栈清空')
      t.eq(t.eventCount('reset'), 1, 'reset 事件一次')
      // 过关后 Undo 无效
      clickCell(w, 6)
      t.eq(w.blackboard.get('won'), true, '过关')
      clickButton(w, 'undo')
      t.eq([num(w, 'moves'), num(w, 'undos'), num(w, 'litCount')], [1, 2, 0], '过关后 Undo 被忽略')
    },
  }),
  defineProbe({
    id: 'star_rating',
    description: 'starsFor：≤ par 3 星、≤ 2·par 2 星、否则 1 星；实战 1 星 / 3 星 / 2 星，进度取最优',
    ticks: 1,
    setup,
    expect: (s, t) => {
      const w = t.world
      t.eq([starsFor(w, 1, 1), starsFor(w, 2, 1), starsFor(w, 3, 1), starsFor(w, 4, 2), starsFor(w, 5, 2)], [3, 2, 1, 2, 1], 'starsFor 纯函数')
      // 第 1 关：同一格点两次（抵消）再点解 → 3 步 > 2·par → 1 星
      clickCell(w, 0)
      clickCell(w, 0)
      t.eq(boardOf(w), s.start, '同一格点两次 = 没点')
      clickCell(w, 6)
      t.eq([w.blackboard.get('won'), num(w, 'moves'), num(w, 'stars')], [true, 3, 1], '3 步过关 → 1 星')
      t.eq(progressOf(w)['1'], { best: 3, stars: 1 }, '进度记 1 星 / 最佳 3 步')
      clickButton(w, 'reset')
      clickCell(w, 6)
      t.eq([num(w, 'moves'), num(w, 'stars')], [1, 3], '重置后用解法 → 3 星')
      t.eq(progressOf(w)['1'], { best: 1, stars: 3 }, '进度取最优：最佳步数 1、星数 3')
      t.eq([num(w, 'levelsSolved'), num(w, 'starsTotal')], [2, 4], '本次通关 2 次、累计 1 + 3 = 4 星')
      // 第 2 关（par 2）：浪费 2 步 + 解法 2 步 = 4 = 2·par → 2 星
      clickButton(w, 'level', 1)
      t.eq(levelOf(w).id, 2, '切到第 2 关')
      clickCell(w, 0)
      clickCell(w, 0)
      clickCell(w, 6)
      clickCell(w, 1)
      t.eq([w.blackboard.get('won'), num(w, 'moves'), num(w, 'stars')], [true, 4, 2], '4 步 = 2·par → 2 星')
      t.eq(progressOf(w)['2'], { best: 4, stars: 2 }, '第 2 关进度 4 步 2 星')
    },
  }),
  defineProbe({
    id: 'ui_button_hit_block',
    description: 'UiRect 命中 / 捕获阻挡 / ButtonState / tap 触发 / 滑出取消 / disabled / 面板不阻挡 / 一帧内快速点击',
    ticks: 1,
    setup,
    expect: (s, t) => {
      const w = t.world
      const ui = w.get(s.undo, UiRect)!
      const r = buttonRect(w, 'undo')
      const rect = layoutRect(ROOT, ui)
      const cx = r.x + r.w / 2
      const cy = r.y + r.h / 2
      t.eq(rect, r, 'layoutRect(ROOT, UiRect) = tuning 里的按钮矩形 (262,170,60,24)')
      t.eq([hitTest(rect, cx, cy), hitTest(rect, r.x - 0.5, r.y + 1), hitTest(rect, r.x + r.w + 0.5, r.y + 1), hitTest(rect, r.x + 0.5, r.y + r.h - 0.5)], [true, false, false, true], 'hitTest：中心 / 右下内沿命中，左右边界外 0.5 px 不命中')
      t.eq([w.get(s.undo, Visual)?.space, ui.interactive, w.get(s.undo, Visual)?.key], ['screen', true, 'btn'], '按钮：屏幕空间、可交互、初始 btn')
      clickCell(w, 0) // 先点一格，让 Undo 有东西可撤
      const downsBefore = t.eventCount(UI_DOWN)
      // 按住：捕获 + 阻挡 + ui:down + 视觉按下；动作要等 tap
      down(w, cx, cy)
      t.eq(ptr1(w)?.blockedBy, s.undo, '按在按钮上 → 指针被按钮捕获（阻挡）')
      t.eq(uiEvents(w).map((e) => e.type), ['down'], 'uiEvents: down')
      t.eq(t.eventCount(UI_DOWN), downsBefore + 1, 'UI_DOWN 事件一次')
      t.eq([w.get(s.undo, Visual)?.key, num(w, 'undos'), num(w, 'moves')], ['btnDown', 0, 1], '按下视觉；按住不触发')
      up(w, cx, cy)
      t.eq(uiEvents(w).map((e) => e.type), ['up', 'tap'], '抬起：up + tap')
      t.eq(t.eventCount(UI_TAP), 1, 'UI_TAP 一次')
      t.eq([num(w, 'undos'), num(w, 'moves')], [1, 0], 'tap 触发 Undo')
      t.eq(w.get(s.undo, Visual)?.key, 'btnDown', '抬起后 flashTicks 内仍高亮')
      run(w, tuning(w).ui.flashTicks)
      t.eq(w.get(s.undo, Visual)?.key, 'btn', '高亮结束复位')
      t.eq(w.input.pointers.some((p) => p.blockedBy !== null), false, '抬起后无阻挡')
      // 滑出取消：按住 → 移出 → 抬起 → cancel，不触发
      down(w, cx, cy)
      w.setInput({ pointers: [{ id: 1, x: cx, y: cy, down: true }] })
      w.step()
      up(w, cx, cy - 80)
      t.eq(uiEvents(w).map((e) => e.type), ['up', 'cancel'], '滑出抬起：up + cancel')
      t.eq(t.eventCount(UI_CANCEL), 1, 'UI_CANCEL 一次')
      t.eq(num(w, 'undos'), 1, 'cancel 不触发 Undo')
      t.eq(buttonPressedOf(w, s.undo), false, 'ButtonState 复位')
      // 棋盘与面板空白处不被阻挡
      down(w, cellCenter(w, 2).x, cellCenter(w, 2).y)
      t.eq([ptr1(w)?.blockedBy, num(w, 'moves')], [null, 1], '按在格子上：不被 UI 阻挡，翻灯')
      up(w, cellCenter(w, 2).x, cellCenter(w, 2).y)
      const panelPt = { x: tuning(w).ui.panel.x + tuning(w).ui.panel.w - 6, y: tuning(w).ui.panel.y + 6 }
      t.eq(hitTest(buttonRect(w, 'undo'), panelPt.x, panelPt.y), false, '（测试点在所有按钮之外）')
      down(w, panelPt.x, panelPt.y)
      t.eq([ptr1(w)?.blockedBy, uiEvents(w).length], [null, 0], '按在面板空白处（非交互 UiRect）：不阻挡、无 UI 事件')
      up(w, panelPt.x, panelPt.y)
      // disabled：不捕获、不触发
      const su = w.get(s.sound, UiRect)!
      su.disabled = true
      const sc = { x: buttonRect(w, 'sound').x + 63, y: buttonRect(w, 'sound').y + 11 }
      down(w, sc.x, sc.y)
      t.eq([ptr1(w)?.blockedBy, uiEvents(w).length, w.blackboard.get('audioMuted')], [null, 0, { master: false, sfx: false, music: false }], 'disabled 按钮不捕获、不触发')
      up(w, sc.x, sc.y)
      su.disabled = false
      // 正常点 Sound：静音切换
      clickButton(w, 'sound')
      t.eq((w.blackboard.get('audioMuted') as { master: boolean }).master, true, 'Sound：master 静音')
      t.eq(t.eventCount('sound'), 1, 'sound 事件一次')
      clickButton(w, 'sound')
      t.eq((w.blackboard.get('audioMuted') as { master: boolean }).master, false, '再点恢复')
      // 一帧之内的快速点击：引擎曾只发 down（没有 up / tap，ButtonState 卡住 —— FRICTION #2，已修：现在同 tick 连发 down → up → tap）。
      // 游戏在 down 时已经触发过一次（旧引擎也能用），tap 到来时靠 quickFired 防重 → Undo 仍然只触发一次
      clickCell(w, 0)
      const undosBefore = num(w, 'undos')
      const tapsBefore = t.eventCount(UI_TAP)
      quickTap(w, cx, cy)
      t.eq([uiEvents(w).map((e) => e.type), num(w, 'undos'), buttonPressedOf(w, s.undo)], [['down', 'up', 'tap'], undosBefore + 1, false], '快速点击：down + up + tap 同一 tick 补齐，Undo 只触发一次且状态复位')
      t.eq(t.eventCount(UI_TAP), tapsBefore + 1, '快速点击产生一次 tap')
      // ButtonState 状态机（纯函数）
      const b: ButtonState = { pressed: false }
      t.eq([buttonApply(b, 'down'), b.pressed, buttonApply(b, 'up'), buttonApply(b, 'up'), buttonApply(b, 'down', true), buttonApply(b, 'cancel')], [false, true, true, false, false, false], 'buttonApply：down 不算点击，抬起算一次，disabled / cancel 不算')
    },
  }),
  defineProbe({
    id: 'level_select',
    description: '关卡按钮切关：5×5 的第 9 关 → 25 格、格距 48、步数清零、进度保留；当前关按钮高亮',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      t.eq(levels(w).levels.length, 12, '12 关')
      t.eq(levels(w).levels.map((l) => l.size), [3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5], '3×3 → 4×4 → 5×5')
      t.eq(levels(w).levels.map((l) => l.par), [1, 2, 3, 4, 3, 4, 5, 7, 3, 5, 7, 10], '目标步数由易到难')
      t.eq(t.eventCount('level'), 1, '初始加载发一次 level 事件')
      clickButton(w, 'level', 8)
      const lv = levelOf(w)
      t.eq([lv.id, lv.size, num(w, 'level')], [9, 5, 8], '切到第 9 关（5×5）')
      t.eq(w.count(Cell), 25, '25 盏灯（旧的 9 盏已 despawn）')
      t.eq([num(w, 'litCount'), num(w, 'moves'), num(w, 'presses'), w.blackboard.get('won')], [10, 0, 0, false], '亮 10 盏、步数清零、未过关')
      const g = gridLayout(w, 5)
      t.eq([g.cell, g.pitch, g.ox, g.oy, g.extent], [44, 48, 16, 50, 236], '5×5：格 44、格距 48、棋盘左上 (16, 50)、边长 236')
      t.eq(cellCenter(w, 24), { x: 16 + 4 * 48 + 22, y: 50 + 4 * 48 + 22 }, '右下角格心')
      t.eq(t.eventCount('level'), 2, 'level 事件：初始 + 切关')
      t.eq(levelButtonVisual(w, 8), 'btnDown', '刚按过的按钮先显示按下高亮')
      run(w, tuning(w).ui.flashTicks)
      t.eq([levelButtonVisual(w, 8), levelButtonVisual(w, 0), levelButtonVisual(w, 11)], ['btnCur', 'btn', 'btn'], '高亮结束后：当前关按钮 btnCur，其它 btn')
      clickCell(w, 24)
      t.eq([num(w, 'moves'), boardOf(w)[24]], [1, 1], '5×5 里点右下角：翻灯')
      clickButton(w, 'level', 0)
      run(w, tuning(w).ui.flashTicks)
      t.eq([levelOf(w).id, w.count(Cell), num(w, 'moves'), levelButtonVisual(w, 0), levelButtonVisual(w, 8)], [1, 9, 0, 'btnCur', 'btn'], '切回第 1 关：9 盏灯、步数清零、高亮跟随')
      t.eq(t.eventCount('level'), 3, 'level 事件 3 次')
    },
  }),
  defineProbe({
    id: 'storage_roundtrip',
    description: '进度经 PrefixStorage 往返：写盘 → 换存储重读 → 仍在；损坏 JSON / 坏条目 → 默认；别的读不到；全通 → allClear',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      const prefix = tuning(w).storage.prefix
      const storage = storageOf(w) as PrefixStorage
      t.truthy(storage instanceof PrefixStorage, '无头：PrefixStorage')
      t.eq([storage.prefix, progressOf(w), storage.keys()], [prefix, {}, []], '初始无进度、前缀下无键')
      clickCell(w, 6)
      t.eq(storage.keys(), ['progress'], '过关后前缀下只有 progress')
      const raw = storage.get('progress')!
      // "磁盘"：另一个底层存储里放着同样的内容 → 换存储 → 重读
      const disk = new MemoryStorage()
      disk.set(`${prefix}progress`, raw)
      w.blackboard.set('progress', {})
      w.blackboard.set('allClear', true)
      attachStorage(w, new PrefixStorage(disk, prefix))
      t.eq([progressOf(w), w.blackboard.get('allClear')], [{ 1: { best: 1, stars: 3 } }, false], '换存储后重读：进度回来；只有一关 → 未全通')
      t.eq(new PrefixStorage(disk, 'other:').keys(), [], '别的前缀看不到')
      t.eq(disk.size, 1, '底层只有一个键')
      // 损坏的 JSON → 空
      disk.set(`${prefix}progress`, '{not json')
      attachStorage(w, new PrefixStorage(disk, prefix))
      t.eq(progressOf(w), {}, '损坏的 JSON → 空进度')
      // 坏条目被忽略
      disk.set(`${prefix}progress`, JSON.stringify({ 1: { best: 1, stars: 3 }, 2: { nope: 1 }, 3: [1, 2], 4: { best: 'x', stars: 2 } }))
      attachStorage(w, new PrefixStorage(disk, prefix))
      t.eq(progressOf(w), { 1: { best: 1, stars: 3 } }, '坏条目被忽略，只留合法的')
      // 全通存档 → allClear
      disk.set(`${prefix}progress`, JSON.stringify(Object.fromEntries(levels(w).levels.map((l) => [l.id, { best: l.par, stars: 3 }]))))
      attachStorage(w, new PrefixStorage(disk, prefix))
      t.eq(w.blackboard.get('allClear'), true, '12 关都有星 → allClear（场景 isOver）')
      // 再过关一次：写回磁盘（best 取小、stars 取大），其它关不变
      clickButton(w, 'level', 0)
      clickCell(w, 0)
      clickCell(w, 0)
      clickCell(w, 6)
      t.eq([JSON.parse(disk.get(`${prefix}progress`)!)['1'], Object.keys(JSON.parse(disk.get(`${prefix}progress`)!)).length], [{ best: 1, stars: 3 }, 12], '过关后写回磁盘：第 1 关仍 1 步 3 星，12 关都在')
      t.eq(num(w, 'saveWrites'), 2, '两次写盘')
    },
  }),
  defineProbe({
    id: 'snapshot_rollback',
    description: 'snapshot → 过关 + 光波 + tween → restore → 同输入重放：逐 tick 哈希一致（含动画中途的快照与切关）',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      // 注意：当前引擎的 restore 不克隆组件数据（restore 后活动实体与快照共享对象），同一个快照只能 restore 一次；
      // 每个场景都在"刚 restore、尚未改动"时重新 snapshot 一份（见 FRICTION.md）
      // A) 快照在过关前 → 过关 + 80 tick 动画 → restore → 重放
      const snapA = w.snapshot()
      const hA = w.hash()
      clickCell(w, 6)
      const trace1 = runTrace(w, 80)
      t.truthy(trace1[79] !== hA, '过关动画跑了 80 tick：哈希变化')
      w.restore(snapA)
      const snapA2 = w.snapshot() // 未改动前的独立副本（给 B 用）
      t.eq([w.hash(), w.blackboard.get('won'), num(w, 'levelsSolved'), num(w, 'moves')], [hA, false, 0, 0], 'restore：哈希回到快照值，过关状态回滚')
      clickCell(w, 6)
      t.eq(runTrace(w, 80), trace1, 'A) 重放 80 tick（光波 + 横幅 / 星星 tween）：逐 tick 哈希一致')
      // B) 快照在动画中途（tween 跑了 10 tick）→ 再跑 40 → restore → 重放
      w.restore(snapA2)
      t.eq(w.hash(), hA, '回到过关前（第二个快照与第一个哈希相同）')
      clickCell(w, 6)
      run(w, 10)
      const snapB = w.snapshot()
      const hB = w.hash()
      const b1 = runTrace(w, 40)
      t.eq(tweenActiveOf(w), 2, 'W+50：横幅与第 1 颗星已完成，第 2 / 3 颗星在弹出（tween 活跃 2）')
      w.restore(snapB)
      t.eq([w.hash(), w.blackboard.get('won')], [hB, true], 'restore 到动画中途')
      t.eq(tweenActiveOf(w), 2, 'restore 不碰私有 tween（它停在 W+50）；下一 tick 由 fx 系统检测不连续 → 重建寻址')
      t.eq(runTrace(w, 40), b1, 'B) 中途 restore 后重放 40 tick：逐 tick 哈希一致（tween 重建 + 寻址）')
      // C) 切关（despawn 9 / spawn 25）→ restore → 实体与局面回到快照
      const snapC = w.snapshot()
      const hC = w.hash()
      clickButton(w, 'level', 8)
      t.eq(w.count(Cell), 25, '切到 5×5')
      w.restore(snapC)
      t.eq([w.hash(), w.count(Cell), levelOf(w).id, boardOf(w)], [hC, 9, 1, [0, 0, 0, 0, 0, 0, 0, 0, 0]], 'restore 后实体与局面回到快照（9 盏、第 1 关、全灭）')
      clickButton(w, 'level', 8)
      t.eq([w.count(Cell), levelOf(w).id, num(w, 'moves')], [25, 9, 0], '重放切关')
      run(w, 160)
      t.eq([levelOf(w).id, w.blackboard.get('won'), num(w, 'moves'), num(w, 'litCount')], [9, false, 0, 10], '第 9 关静置 160 tick：不变')
    },
  }),
  defineProbe({
    id: 'forge_budget',
    description: 'forge.yaml 的 8 个资产预算全过；页面上传的像素 = 落盘 PNG 的像素（同哈希）',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      const f = forgeOf(w)
      t.eq([num(w, 'forgeIssues'), num(w, 'forgeAssets'), f.issues], [0, 8, []], '4 张图 + 4 段音频，issues 0')
      t.eq(f.images.map((i) => i.key), ['bulb_on', 'bulb_off', 'star_on', 'star_off'], '图像 key')
      t.eq(f.audio.map((a) => a.key), ['flip', 'undo', 'win', 'theme'], '音频 key')
      for (const img of f.images) {
        t.between(img.probe.alphaRatio, 0.1, 0.9, `${img.key} alphaRatio ${img.probe.alphaRatio} ∈ [0.1, 0.9]`)
        t.lte(img.probe.paletteSize, 8, `${img.key} palette ${img.probe.paletteSize} ≤ 8`)
        const side = img.key.startsWith('bulb') ? 32 : 16
        t.eq([img.w, img.h, img.frames], [side, side, 1], `${img.key} ${side}×${side} 单帧`)
        t.eq(hashPixels(pixelsOf(w).get(img.key)!), img.hash, `${img.key}：页面将上传的像素 = 清单哈希`)
      }
      t.truthy(hashPixels(pixelsOf(w).get('bulb_on')!) !== hashPixels(pixelsOf(w).get('bulb_off')!), '亮 / 灭两张图不同')
      for (const a of f.audio) {
        t.lt(a.probe.peak, 0.98, `${a.key} peak ${a.probe.peak} < 0.98`)
        t.eq(a.probe.clipped, 0, `${a.key} 无削波`)
      }
      for (const key of ['flip', 'undo', 'win']) t.between(f.audio.find((a) => a.key === key)!.probe.rmsDb, -18, -6, `${key} rmsDb ∈ sfx 预算 [−18, −6]`)
      const theme = f.audio.find((a) => a.key === 'theme')!
      t.between(theme.probe.rmsDb, -23, -12, 'theme rmsDb ∈ bgm 预算')
      t.lt(theme.probe.loopSeamJump, 0.1, 'theme 无缝循环 seam < 0.1')
      t.lt(theme.probe.silenceRatio, 0.1, 'theme 静音占比 < 0.1')
      t.eq([f.manifest.images.length, f.manifest.audio.length, f.manifest.sampleRate], [4, 4, 22050], '清单 4 + 4，采样率 22050')
      t.eq([theme.sampleRate, theme.seconds, theme.loop], [22050, 4, true], '样本按真实采样率注册；BGM 4 秒循环')
    },
  }),
  defineProbe({
    id: 'win_animation',
    description: '过关动画：光波按曼哈顿距离逐层扫过、横幅 / 星星 tween 弹出、完成后归零；autoNext 后自动进入下一关',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      const banner = bannerId(w)
      const stars = starIds(w)
      t.eq([stars.length, w.get(banner, Visual)?.scale], [3, 0], '三颗评价星；横幅初始不显示')
      clickCell(w, 6)
      const W = num(w, 'winTick')
      const stepTo = (tick: number): void => {
        while (w.tick < tick) w.step()
      }
      stepTo(W + 1)
      t.eq([cellKey(w, 4), cellKey(w, 0), cellKey(w, 8)], ['bulb_on', 'bulb_off', 'bulb_off'], '光波第 1 tick：中心先亮，角落未到')
      t.between(w.get(banner, Visual)?.scale ?? -1, 0.01, 0.6, '横幅开始弹出（backOut 第 1 帧）')
      t.eq(stars.map((id) => w.get(id, Visual)?.scale), [0, 0, 0], '星星延迟在横幅之后：仍是 0')
      t.eq(stars.map((id) => w.get(id, Visual)?.key), ['star_on', 'star_on', 'star_on'], '3 星：全部亮星')
      stepTo(W + 10)
      t.eq([cellKey(w, 4), cellKey(w, 0)], ['bulb_on', 'bulb_on'], '第 10 tick：中心仍亮（持续 12）、角落（距离 2，第 8 tick 起）亮起')
      stepTo(W + 30)
      t.eq([cellKey(w, 4), cellKey(w, 0), w.get(banner, Text)?.text], ['bulb_off', 'bulb_off', 'CLEAR!'], '第 30 tick：光波扫完全灭，横幅 CLEAR!')
      t.near(w.get(banner, Visual)?.scale ?? -1, 1, 1e-6, '横幅弹到位（0.35 s = 21 tick）')
      t.gt(w.get(stars[0]!, Visual)?.scale ?? 0, tuning(w).fx.starScale * 0.9, '第 1 颗星已弹出')
      t.eq(w.get(stars[2]!, Visual)?.scale, 0, '第 3 颗星还没开始（延迟 0.85 s）')
      t.gt(tweenActiveOf(w), 0, 'tween 仍在跑')
      stepTo(W + 90)
      t.eq([tweenActiveOf(w), stars.map((id) => Math.round((w.get(id, Visual)?.scale ?? 0) * 1000) / 1000)], [0, [1.25, 1.25, 1.25]], `第 90 tick：tween 全部完成，三颗星 ${tuning(w).fx.starScale}`)
      t.eq([num(w, 'level'), w.blackboard.get('won')], [0, true], 'autoNext 前仍在第 1 关的过关画面')
      stepTo(W + tuning(w).win.autoNextTicks + 1)
      t.eq([num(w, 'level'), num(w, 'moves'), w.blackboard.get('won'), num(w, 'litCount')], [1, 0, false, popcount(levels(w).levels[1]!.start)], 'autoNextTick 后：自动进入第 2 关，步数清零、亮灯数 = 第 2 关 start')
      t.eq([w.get(banner, Visual)?.scale, w.get(stars[0]!, Visual)?.key, cellKey(w, 0), cellCenter(w, 4)], [0, 'star_off', 'bulb_on', { x: 40 + 64 + 30, y: 74 + 64 + 30 }], '横幅收起、星星显示第 2 关的进度（无星）、第 2 关棋盘就位')
    },
  }),
]
