import { describe, expect, it } from 'vitest'
import { zeroInput, type InputState, type PointerState } from '../src/input/input'
import { Position, Tag, Visual, createWorld, defineScene, type System, type World } from '../src/world'
import { UI_CANCEL, UI_CHANGE, UI_DOWN, UI_MOVE, UI_TAP, UI_UP, UiBox, UiButton, UiRect, UiScroll, hitTest, layoutChildren, layoutUi, pagerWindow, scrollBy, scrollClamp, stepClamp, uiChanges, uiClipRect, uiEvents, uiSystem, uiWidgetsSystem, type UiBoxLayout, type UiChangeEvent, type UiEvent } from '../src/ui/ui'

/**
 * UI 套件（容器布局 / 滚动 / 控件状态）的数字：
 *   - layoutChildren 是纯排版：行 / 列、gap、padding、交叉轴对齐（stretch 写回尺寸）、主轴分布、换行。
 *   - layoutUi 把带 UiBox 的 UiRect 当容器递归排版，父不在 / 非容器 / 成环都退回扁平；滚动视口记 uiClipRect。
 *   - dispatchUi 只在涉及滚动容器的手势里发 move：拖过阈值 = 子控件 cancel + 容器接管，抬起不算点击。
 *   - uiWidgetsSystem 维护 UiButton 的 pressed / selected（单选组互斥）并发 ui:change。
 */

const ROOT = { x: 0, y: 0, w: 400, h: 300 }
const B100 = { x: 0, y: 0, w: 100, h: 100 }
const ptr = (id: number, x: number, y: number, down: boolean, pressed = false, released = false): PointerState => ({ id, x, y, down, pressed, released, blockedBy: null })
const input = (pointers: PointerState[]): InputState => ({ ...zeroInput(), pointers })
const box = (o: Partial<UiBoxLayout>): UiBoxLayout => ({ dir: 'row', gap: 0, padX: 0, padY: 0, align: 'start', justify: 'start', ...o })
const center = (w: World, id: number): [number, number] => {
  const p = w.get(id, Position)!
  return [p.x, p.y]
}
const make = (setup: (w: World) => void, systems: System[] = [uiSystem(ROOT)]): World => createWorld(defineScene({ name: 'ui-kit', systems, setup }))

describe('ui 套件：layoutChildren 纯排版', () => {
  it('行：gap + padding；列：justify between / around / center / end', () => {
    const B = { x: 0, y: 0, w: 100, h: 50 }
    expect(layoutChildren(B, [{ w: 20, h: 10 }, { w: 30, h: 20 }], box({ gap: 10, padX: 5, padY: 5 }))).toEqual([
      { x: 5, y: 5, w: 20, h: 10 },
      { x: 35, y: 5, w: 30, h: 20 },
    ])
    const items = [{ w: 10, h: 10 }, { w: 10, h: 10 }, { w: 10, h: 10 }]
    expect(layoutChildren({ x: 0, y: 0, w: 100, h: 100 }, items, box({ dir: 'col', justify: 'between', align: 'center' })).map((r) => [r.x, r.y])).toEqual([
      [45, 0],
      [45, 45],
      [45, 90],
    ])
    layoutChildren({ x: 0, y: 0, w: 100, h: 100 }, items, box({ dir: 'col', justify: 'around' }))
      .map((r) => r.y)
      .forEach((y, i) => expect(y, `around #${i}：每项两侧各 70/6`).toBeCloseTo([70 / 6, 45, 45 + 10 + 70 / 3][i]!, 12))
    expect(layoutChildren({ x: 0, y: 0, w: 100, h: 100 }, items, box({ dir: 'col', justify: 'center', align: 'end' })).map((r) => [r.x, r.y])).toEqual([
      [90, 35],
      [90, 45],
      [90, 55],
    ])
    expect(layoutChildren({ x: 0, y: 0, w: 100, h: 100 }, items, box({ justify: 'end' })).map((r) => r.x)).toEqual([70, 80, 90])
    // 放不下（free < 0）：center / end 退回 start
    expect(layoutChildren(B, [{ w: 60, h: 10 }, { w: 60, h: 10 }], box({ justify: 'center' })).map((r) => r.x)).toEqual([0, 60])
  })

  it('交叉轴：单行时 stretch 撑满容器交叉尺寸；center / end 相对容器', () => {
    const B = { x: 0, y: 0, w: 100, h: 50 }
    expect(layoutChildren(B, [{ w: 20, h: 10 }, { w: 30, h: 20 }], box({ align: 'stretch' })).map((r) => r.h)).toEqual([50, 50])
    expect(layoutChildren(B, [{ w: 20, h: 10 }, { w: 30, h: 20 }], box({ align: 'center' })).map((r) => r.y)).toEqual([20, 15])
    expect(layoutChildren(B, [{ w: 20, h: 10 }, { w: 30, h: 20 }], box({ align: 'end' })).map((r) => r.y)).toEqual([40, 30])
    // 多行（网格）：每行的交叉尺寸 = 该行最高的子项
    expect(layoutChildren({ x: 0, y: 0, w: 70, h: 100 }, [{ w: 30, h: 10 }, { w: 30, h: 24 }, { w: 30, h: 8 }], box({ wrap: true, align: 'stretch' })).map((r) => [r.h, r.y])).toEqual([[24, 0], [24, 0], [8, 24]])
    // 列方向：交叉轴是宽
    expect(layoutChildren({ x: 0, y: 0, w: 100, h: 50 }, [{ w: 20, h: 10 }, { w: 30, h: 20 }], box({ dir: 'col', align: 'stretch' })).map((r) => r.w)).toEqual([100, 100])
  })

  it('换行（网格）：放不下就换行、行距 lineGap ?? gap、比一行还宽的子项独占一行；mainLimit = Infinity 时 justify 视为 start', () => {
    const items = Array.from({ length: 5 }, () => ({ w: 30, h: 10 }))
    expect(layoutChildren({ x: 0, y: 0, w: 100, h: 100 }, items, box({ gap: 10, wrap: true })).map((r) => [r.x, r.y])).toEqual([
      [0, 0],
      [40, 0],
      [0, 20],
      [40, 20],
      [0, 40],
    ])
    expect(layoutChildren({ x: 0, y: 0, w: 100, h: 100 }, items, box({ gap: 10, lineGap: 4, wrap: true })).map((r) => r.y)).toEqual([0, 0, 14, 14, 28])
    expect(layoutChildren({ x: 0, y: 0, w: 100, h: 100 }, [{ w: 120, h: 10 }, { w: 30, h: 10 }], box({ wrap: true })).map((r) => [r.x, r.y])).toEqual([
      [0, 0],
      [0, 10],
    ])
    expect(layoutChildren({ x: 0, y: 0, w: 100, h: 100 }, [{ w: 10, h: 10 }, { w: 10, h: 10 }], box({ dir: 'col', justify: 'center' }), Number.POSITIVE_INFINITY).map((r) => r.y)).toEqual([0, 10])
    expect(layoutChildren(B100, [], box({}))).toEqual([])
  })
})

describe('ui 套件：layoutUi 容器递归', () => {
  it('子项由父容器排版（gap / pad / center），stretch 写回子项 UiRect；父死亡 → 退回扁平锚点', () => {
    let a = 0
    let b1 = 0
    let b2 = 0
    const w = make((world) => {
      a = world.spawn(Position({ x: 0, y: 0 }), Visual({ key: 'a', space: 'screen' }), UiRect({ ax: 0.5, ay: 0.5, w: 200, h: 100 }), UiBox({ dir: 'row', gap: 10, padX: 5, padY: 5, align: 'stretch' }))
      b1 = world.spawn(Position({ x: 0, y: 0 }), Visual({ key: 'b', space: 'screen' }), UiRect({ parent: a, w: 50, h: 20 }))
      b2 = world.spawn(Position({ x: 0, y: 0 }), Visual({ key: 'b', space: 'screen' }), UiRect({ parent: a, w: 50, h: 20 }))
    })
    layoutUi(w, ROOT)
    expect(center(w, a)).toEqual([200, 150])
    expect([center(w, b1), center(w, b2)]).toEqual([
      [130, 150],
      [190, 150],
    ])
    expect(w.get(b1, UiRect)!.h, 'stretch 写回交叉尺寸').toBe(90)
    expect(uiClipRect(w, b1), '不在滚动容器里').toBeNull()
    w.despawn(a)
    w.step() // despawn 在 tick 末生效
    w.step()
    expect([center(w, b1), center(w, b2)], '父没了：按自己的锚点（中心）铺在 root 上').toEqual([
      [200, 150],
      [200, 150],
    ])
  })

  it('父不是容器 / 成环 → 退回扁平，不死循环；spawn 完立刻 layoutUi 就能拿到正确 Position', () => {
    let plain = 0
    let c1 = 0
    let c2 = 0
    const w = make((world) => {
      plain = world.spawn(Position({ x: 0, y: 0 }), Visual({ key: 'p', space: 'screen' }), UiRect({ ax: 0, ay: 0, w: 10, h: 10 }))
      c1 = world.spawn(Position({ x: 0, y: 0 }), Visual({ key: 'c', space: 'screen' }), UiRect({ ax: 0, ay: 1, w: 20, h: 20 }), UiBox({ dir: 'row' }))
      c2 = world.spawn(Position({ x: 0, y: 0 }), Visual({ key: 'c', space: 'screen' }), UiRect({ ax: 1, ay: 1, w: 20, h: 20 }), UiBox({ dir: 'row' }))
    })
    const child = w.spawn(Position({ x: 0, y: 0 }), Visual({ key: 'k', space: 'screen' }), UiRect({ parent: plain, ax: 0.5, ay: 0, w: 30, h: 30 }))
    w.get(c1, UiRect)!.parent = c2 // 成环
    w.get(c2, UiRect)!.parent = c1
    layoutUi(w, ROOT)
    expect(center(w, child), '父不是容器 → 自己的锚点（锚点 = 控件中心）').toEqual([200, 0])
    expect([center(w, c1), center(w, c2)], '成环 → 各自扁平（锚点 = 控件中心）').toEqual([
      [0, 300],
      [400, 300],
    ])
    expect('parent' in UiRect().data, '不给 parent 就没有这个键（不进哈希）').toBe(false)
    expect('parent' in UiRect({ parent: undefined }).data).toBe(false)
    expect('lineGap' in UiBox().data).toBe(false)
    expect(JSON.stringify(UiButton().data), '不给 group / toggle / value 就没有这些键').toBe('{"selected":false,"pressed":false}')
  })
})

describe('ui 套件：滚动容器', () => {
  const setupList = (w: World, ids: { scroll: number; rows: number[] }): void => {
    ids.scroll = w.spawn(Position({ x: 0, y: 0 }), Visual({ key: 'list', space: 'screen', z: 1 }), UiRect({ ax: 0.5, ay: 0.5, w: 100, h: 60 }), UiBox({ dir: 'col', padY: 10 }), UiScroll({ threshold: 8 }))
    for (let i = 0; i < 3; i++) ids.rows.push(w.spawn(Position({ x: 0, y: 0 }), Visual({ key: 'row', space: 'screen', z: 2 }), UiRect({ parent: ids.scroll, w: 100, h: 50 }), Tag({ value: 'row' })))
  }
  const types = (w: World): string[] => uiEvents(w).map((e) => `${e.type}:${e.id}`)
  const listen = (w: World): string[] => {
    const log: string[] = []
    for (const ev of [UI_DOWN, UI_UP, UI_TAP, UI_CANCEL, UI_MOVE]) w.events.on<UiEvent>(ev, (e) => log.push(`${ev}:${e.payload.id}${ev === UI_MOVE ? `(${e.payload.dx},${e.payload.dy})` : ''}`))
    return log
  }

  it('内容高自动算、offset 钳位、子树整体上移；滚出视口的行不可命中', () => {
    const ids = { scroll: 0, rows: [] as number[] }
    const w = make((world) => setupList(world, ids))
    w.step()
    const sc = w.get(ids.scroll, UiScroll)!
    expect([sc.contentH, sc.offset], '3 × 50 + 上下 pad 10×2 = 170；还没滚').toEqual([170, 0])
    expect(center(w, ids.rows[0]!), '第一行：视口顶 120 + pad 10 + 25').toEqual([200, 155])
    expect(uiClipRect(w, ids.rows[0]!)).toEqual({ x: 150, y: 120, w: 100, h: 60 })
    scrollBy(sc, -500, 60)
    w.step()
    expect(sc.offset, '最多滚到 contentH − 视口高 = 110').toBe(110)
    expect(center(w, ids.rows[2]!), '第三行整体上移 110：230 + 25 − 110').toEqual([200, 145])
    expect(center(w, ids.rows[0]!), '第一行滚出视口上方').toEqual([200, 45])
    // 滚出去的第一行：按在它的矩形里（但在视口外）→ 不命中、不阻挡
    w.setInput(input([ptr(1, 200, 45, true, true)]))
    w.step()
    expect([w.input.pointers[0]!.blockedBy, types(w)]).toEqual([null, []])
    // 可见的第三行：点得到
    // 快速轻点（平台采样一次：pressed + released 同 tick）：同一 tick down + up + tap
    w.setInput(input([ptr(2, 200, 145, true)]))
    w.setInput(input([ptr(2, 200, 145, false)]))
    w.step()
    expect([w.input.pointers[0]!.pressed, w.input.pointers[0]!.released]).toEqual([true, true])
    expect(types(w)).toEqual([`down:${ids.rows[2]!}`, `up:${ids.rows[2]!}`, `tap:${ids.rows[2]!}`])
    expect([sc.offset, scrollClamp(5, 60, 60), scrollClamp(-3, 100, 60)], '内容不比视口高 → 恒 0').toEqual([110, 0, 0])
  })

  it('拖动：从行起拖超过阈值 → 行 cancel、容器接管（down + move），抬起 cancel 不算点击；阈值内抖动仍是 tap', () => {
    const ids = { scroll: 0, rows: [] as number[] }
    const w = make((world) => setupList(world, ids))
    w.step()
    const log = listen(w)
    const sc = w.get(ids.scroll, UiScroll)!
    const [row, list] = [ids.rows[0]!, ids.scroll]
    w.setInput(input([ptr(1, 200, 155, true)]))
    w.step()
    w.setInput(input([ptr(1, 200, 152, true)]))
    w.step()
    expect(log, '只动了 3 px（< 8）：没有 move').toEqual([`ui:down:${row}`])
    w.setInput(input([ptr(1, 200, 152, false)]))
    w.step()
    expect(log.slice(1), '在行里抬起且没拖 → tap').toEqual([`ui:up:${row}`, `ui:tap:${row}`])
    expect(sc.offset).toBe(0)
    log.length = 0
    w.setInput(input([ptr(2, 200, 155, true)]))
    w.step()
    w.setInput(input([ptr(2, 200, 146, true)]))
    w.step()
    w.setInput(input([ptr(2, 200, 125, true)]))
    w.step()
    expect(log, '只动 5 px 还没过阈值（无事件）；过阈值那一下相对按下点（内容跟手不跳），之后相对上一事件').toEqual([`ui:down:${row}`, `ui:cancel:${row}`, `ui:down:${list}`, `ui:move:${list}(0,-9)`, `ui:move:${list}(0,-21)`])
    expect([sc.offset, w.input.pointers[0]!.blockedBy], '向上拖 30 → offset 30；指针归容器').toEqual([30, list])
    expect(uiClipRect(w, ids.rows[2]!), '裁剪矩形 = 视口（滚动不改变它）').toEqual({ x: 150, y: 120, w: 100, h: 60 })
    log.length = 0
    w.setInput(input([ptr(2, 200, 125, false)]))
    w.step()
    expect(log, '拖过：抬起只发 up + cancel，没有 tap').toEqual([`ui:up:${list}`, `ui:cancel:${list}`])
    expect(sc.offset).toBe(30)
  })

  it('按在容器空白处直接拖；没滚动容器的世界事件序列与以前完全一致（不发 move）', () => {
    const ids = { scroll: 0, rows: [] as number[] }
    let plain = 0
    const w = make((world) => {
      setupList(world, ids)
      world.despawn(ids.rows[0]!)
      world.despawn(ids.rows[1]!)
      world.despawn(ids.rows[2]!)
      plain = world.spawn(Position({ x: 0, y: 0 }), Visual({ key: 'btn', space: 'screen', z: 5 }), UiRect({ ax: 0, ay: 0, ox: 50, oy: 50, w: 40, h: 40 }))
    })
    w.step()
    const log = listen(w)
    const sc = w.get(ids.scroll, UiScroll)!
    w.setInput(input([ptr(1, 200, 150, true)]))
    w.step()
    w.setInput(input([ptr(1, 190, 135, true)]))
    w.step()
    expect(log).toEqual([`ui:down:${ids.scroll}`, `ui:move:${ids.scroll}(-10,-15)`])
    expect(sc.offset, '内容只剩 pad（20）不比视口高 → 钳回 0').toBe(0)
    w.setInput(input([ptr(1, 190, 135, false)]))
    w.step()
    log.length = 0
    w.setInput(input([ptr(2, 50, 50, true)]))
    w.step()
    w.setInput(input([ptr(2, 70, 70, true)]))
    w.step()
    expect([log, w.input.pointers.find((p) => p.id === 2)!.blockedBy], '普通按钮在滚动视口外：按住移动不发 move，捕获不变').toEqual([[`ui:down:${plain}`], plain])
    w.setInput(input([ptr(2, 70, 70, false)]))
    w.step()
    expect(log.slice(1)).toEqual([`ui:up:${plain}`, `ui:tap:${plain}`])
  })
})

describe('ui 套件：控件状态', () => {
  it('uiWidgetsSystem：pressed 跟 down / up；单选组互斥（再点已选中的不发 change）；toggle 翻转；普通按钮不改 selected；ui:change 事件 + uiChanges', () => {
    const ids = { tabs: [] as number[], tog: 0, plain: 0 }
    const w = make((world) => {
      for (let i = 0; i < 3; i++) ids.tabs.push(world.spawn(Position({ x: 0, y: 0 }), Visual({ key: 'tab', space: 'screen' }), UiRect({ ax: 0, ay: 0, ox: 50 + i * 100, oy: 100, w: 80, h: 40 }), UiButton({ group: 'tab', value: i })))
      ids.tog = world.spawn(Position({ x: 0, y: 0 }), Visual({ key: 'tog', space: 'screen' }), UiRect({ ax: 0, ay: 0, ox: 200, oy: 200, w: 80, h: 40 }), UiButton({ toggle: true }))
      ids.plain = world.spawn(Position({ x: 0, y: 0 }), Visual({ key: 'plain', space: 'screen' }), UiRect({ ax: 0, ay: 0, ox: 50, oy: 200, w: 80, h: 40 }), UiButton())
    }, [uiSystem(ROOT), uiWidgetsSystem()])
    w.step()
    const changes: UiChangeEvent[] = []
    w.events.on<UiChangeEvent>(UI_CHANGE, (e) => changes.push(e.payload))
    const sel = (): boolean[] => ids.tabs.map((id) => w.get(id, UiButton)!.selected)
    const tap = (x: number, y: number, id: number): void => {
      w.setInput(input([ptr(id, x, y, true, true)]))
      w.step()
      w.setInput(input([ptr(id, x, y, false)]))
      w.step()
    }
    tap(150, 100, 1)
    expect([sel(), changes], '点第二个页签：只有它选中，change 带组名和值').toEqual([
      [false, true, false],
      [{ type: 'change', id: ids.tabs[1]!, pointerId: 1, group: 'tab', value: 1 }],
    ])
    expect(uiChanges(w)).toEqual(changes)
    tap(150, 100, 2)
    expect([sel(), changes.length], '再点已选中的：不变、不发').toEqual([[false, true, false], 1])
    tap(50, 100, 3)
    expect(sel(), '点第一个：第二个清掉').toEqual([true, false, false])
    tap(200, 200, 4)
    tap(200, 200, 5)
    expect([w.get(ids.tog, UiButton)!.selected, changes.length, changes.slice(-2)], 'toggle：翻转两次，各发一次（共 1 + 1 + 2 次 change）').toEqual([false, 4, [
      { type: 'change', id: ids.tog, pointerId: 4 },
      { type: 'change', id: ids.tog, pointerId: 5 },
    ]])
    tap(50, 200, 7)
    expect([w.get(ids.plain, UiButton)!.selected, changes.length], '普通动作按钮：点一下不改 selected，但发 change').toEqual([false, 5])
    w.setInput(input([ptr(6, 50, 100, true)]))
    w.step()
    expect(w.get(ids.tabs[0]!, UiButton)!.pressed, '按住').toBe(true)
    w.setInput(input([ptr(6, 50, 100, false)]))
    w.step()
    expect(w.get(ids.tabs[0]!, UiButton)!.pressed, '抬起复位').toBe(false)
  })

  it('stepClamp / pagerWindow', () => {
    expect([stepClamp(5, 1, 0, 10, 3), stepClamp(9, 1, 0, 10, 3), stepClamp(5, -1, 0, 10, 3), stepClamp(1, -1, 0, 10, 3)]).toEqual([8, 10, 2, 0])
    expect(pagerWindow(14, 12, 0)).toEqual({ page: 0, pages: 2, start: 0, count: 12 })
    expect(pagerWindow(14, 12, 1), '末页').toEqual({ page: 1, pages: 2, start: 12, count: 2 })
    expect(pagerWindow(14, 12, 7), '越界页钳到末页').toEqual({ page: 1, pages: 2, start: 12, count: 2 })
    expect(pagerWindow(0, 12, 3)).toEqual({ page: 0, pages: 1, start: 0, count: 0 })
    expect(hitTest({ x: 0, y: 0, w: 10, h: 10 }, 10, 5)).toBe(true)
  })
})
