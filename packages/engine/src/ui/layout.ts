import { rectContains, type Rect } from '../core/math'
import { defineBuiltin } from '../world/component'
import type { ComponentDefWithDefaults, EntityId, World } from '../world'
import { Position } from '../world/components'
import { UiScroll, scrollClamp, type UiScrollData } from './scroll'

/**
 * 布局（L0 部分）：
 *   - 每个 UI 实体一个 UiRect（锚点 ax/ay 相对 root + 偏移 ox/oy，尺寸 w/h）；没有 parent 的实体照旧按锚点铺在 root 上（扁平）。
 *   - 带 UiBox 的 UiRect 是容器：UiRect.parent 指向它的实体由容器排版（row / col、gap、padding、交叉轴对齐、主轴分布、可选换行），
 *     自身的锚点不生效，Position 由 layoutUi 写回。子项顺序 = 实体 id（spawn 顺序）。
 *   - 容器同时带 UiScroll 就是滚动视口：子项沿主轴无界排下去，整体上移 offset，uiClipRect 记下视口供命中 / 裁剪。
 *   - 父实体不存在 / 不是容器 / 成环 → 该实体退回扁平布局（不会丢、不会死循环）。
 */

export interface UiRectData {
  /** 可交互：拦截指针 */
  interactive: boolean
  /** 锚点（0..1，相对父矩形）；Position 由 layoutRect 算出后写回 */
  ax: number
  ay: number
  ox: number
  oy: number
  w: number
  h: number
  disabled: boolean
  /** 父容器（带 UiBox 的 UiRect 实体）；不给 = 根，按锚点铺在 root 上。不给时键不存在（不进哈希，旧项目零影响） */
  parent?: EntityId
}

export const UiRect: ComponentDefWithDefaults<UiRectData> = defineBuiltin<UiRectData>('UiRect', (i) => {
  const base: UiRectData = { interactive: true, ax: 0.5, ay: 0.5, ox: 0, oy: 0, w: 80, h: 24, disabled: false }
  if (!i) return base
  const out = { ...base, ...i }
  if (i.parent === undefined) delete out.parent // 显式传 undefined 也不留键
  return out
})

/** 锚点布局：父矩形内，锚点 (ax, ay) + 偏移 → 控件矩形（居中于锚点） */
export function layoutRect(parent: Rect, ui: Pick<UiRectData, 'ax' | 'ay' | 'ox' | 'oy' | 'w' | 'h'>): Rect {
  const cx = parent.x + parent.w * ui.ax + ui.ox
  const cy = parent.y + parent.h * ui.ay + ui.oy
  return { x: cx - ui.w / 2, y: cy - ui.h / 2, w: ui.w, h: ui.h }
}

export function hitTest(rect: Rect, x: number, y: number): boolean {
  return rectContains(rect, x, y)
}

/** 交叉轴对齐（row = 竖直方向，col = 水平方向）；stretch = 撑满并写回子项 UiRect 的交叉尺寸 */
export type UiAlign = 'start' | 'center' | 'end' | 'stretch'
/** 主轴分布（多行时每行各自分布） */
export type UiJustify = 'start' | 'center' | 'end' | 'between' | 'around'

export interface UiBoxLayout {
  dir: 'row' | 'col'
  gap: number
  padX: number
  padY: number
  align: UiAlign
  justify: UiJustify
  /** 换行时的行距；不给 = gap */
  lineGap?: number
  /** 主轴放不下就换行（网格）；不给 = 不换行 */
  wrap?: boolean
}

export const UiBox: ComponentDefWithDefaults<UiBoxLayout> = defineBuiltin<UiBoxLayout>('UiBox', (i) => {
  const out: UiBoxLayout = { dir: 'row', gap: 0, padX: 0, padY: 0, align: 'start', justify: 'start', ...i }
  if (out.lineGap === undefined) delete out.lineGap
  if (out.wrap === undefined) delete out.wrap
  return out
})

/**
 * 纯排版：把 items（只要尺寸）按 opts 排进 box，返回与 items 同序的矩形（左上角 + 尺寸）。
 *   - 内容区 = box 去掉 padding；wrap 时主轴放不下就换行（比一行还宽的子项独占一行），行距 lineGap ?? gap，行从交叉轴起点堆叠。
 *   - justify 作用在每行的主轴上：center / end / between（两端贴边等分）/ around（每项两侧等分）；放不下（free < 0）按 start。
 *   - align 作用在交叉轴上：只有一行时行高 = 内容区的交叉尺寸（center / end / stretch 都相对容器）；
 *     换行后每行的交叉尺寸 = 该行最高的子项（stretch 撑到它，行内居中 / 靠末也相对它）。
 *   - mainLimit = 主轴可用长度；滚动容器传 Infinity（无界、justify 视为 start）。
 */
export function layoutChildren(box: Rect, items: ReadonlyArray<{ w: number; h: number }>, opts: UiBoxLayout, mainLimit?: number): Rect[] {
  const horizontal = opts.dir === 'row'
  const padX = Math.max(0, opts.padX)
  const padY = Math.max(0, opts.padY)
  const inner = { x: box.x + padX, y: box.y + padY, w: Math.max(0, box.w - 2 * padX), h: Math.max(0, box.h - 2 * padY) }
  const limit = mainLimit ?? (horizontal ? inner.w : inner.h)
  const mainOf = (it: { w: number; h: number }): number => (horizontal ? it.w : it.h)
  const crossOf = (it: { w: number; h: number }): number => (horizontal ? it.h : it.w)
  const gap = Math.max(0, opts.gap)
  const lineGap = Math.max(0, opts.lineGap ?? opts.gap)
  // 1) 分行
  const lines: Array<Array<{ w: number; h: number }>> = [[]]
  let used = 0
  for (const it of items) {
    const m = mainOf(it)
    const line = lines[lines.length - 1]!
    if (opts.wrap && line.length > 0 && used + gap + m > limit + 1e-9) {
      lines.push([{ w: it.w, h: it.h }])
      used = m
    } else {
      line.push({ w: it.w, h: it.h })
      used += (line.length > 1 ? gap : 0) + m
    }
  }
  // 2) 每行的交叉尺寸（align 的基准）：单行 = 内容区的交叉尺寸；多行 = 该行最高的子项
  const innerCross = horizontal ? inner.h : inner.w
  const lineCross = lines.map((line) => (lines.length === 1 ? innerCross : line.reduce((m, it) => Math.max(m, crossOf(it)), 0)))
  // 3) 逐行排：行内主轴 justify，交叉轴 align；多行从交叉轴起点堆叠（不随 justify 移动）
  const out: Rect[] = []
  let crossCursor = 0
  lines.forEach((line, li) => {
    const n = line.length
    const len = line.reduce((a, it) => a + mainOf(it), 0) + (n > 1 ? gap * (n - 1) : 0)
    const free = Number.isFinite(limit) ? inner[horizontal ? 'w' : 'h'] - len : 0
    let cursor = 0
    let extra = 0
    if (free > 0 && n > 0) {
      if (opts.justify === 'center') cursor = free / 2
      else if (opts.justify === 'end') cursor = free
      else if (opts.justify === 'between' && n > 1) extra = free / (n - 1)
      else if (opts.justify === 'around') {
        extra = free / n
        cursor = extra / 2
      }
    }
    line.forEach((it) => {
      const cross = opts.align === 'stretch' ? lineCross[li]! : crossOf(it)
      let crossStart = 0
      if (opts.align === 'center') crossStart = (lineCross[li]! - crossOf(it)) / 2
      else if (opts.align === 'end') crossStart = lineCross[li]! - crossOf(it)
      const rect = horizontal
        ? { x: inner.x + cursor, y: inner.y + crossCursor + crossStart, w: it.w, h: cross }
        : { x: inner.x + crossCursor + crossStart, y: inner.y + cursor, w: cross, h: it.h }
      out.push(rect)
      cursor += mainOf(it) + gap + extra
    })
    crossCursor += lineCross[li]! + lineGap
  })
  return out
}

const CLIP_KEY = '_uiClip'

interface Node {
  id: EntityId
  ui: UiRectData
  pos: { x: number; y: number }
  box: UiBoxLayout | null
  scroll: UiScrollData | null
}

/**
 * 把所有 UiRect 实体布局到 root（写回 Position）：根按锚点，容器递归排子项（先父后子）。
 * 同时写 '_uiClip'（私有）：滚动视口里的每个实体的可见矩形，dispatchUi 用它排除滚出去的控件，渲染层用它裁剪。
 * spawn 完立刻调一次就能拿到正确的 Position（不用等 uiSystem 的 pre 阶段）。
 */
export function layoutUi(world: World, root: Rect): void {
  const byId = new Map<EntityId, Node>()
  world.query(Position, UiRect, (id, p, ui) => {
    byId.set(id, { id, ui, pos: p, box: null, scroll: null })
  })
  world.query(UiRect, UiBox, (id, _ui, box) => {
    const n = byId.get(id)
    if (n) n.box = box
  })
  world.query(UiRect, UiScroll, (id, _ui, sc) => {
    const n = byId.get(id)
    if (n) n.scroll = sc
  })
  const clip = new Map<EntityId, Rect>()
  const done = new Set<EntityId>()
  const kidsOf = (pid: EntityId): Node[] =>
    [...byId.values()].filter((k) => k.ui.parent === pid && !done.has(k.id)).sort((a, b) => a.id - b.id)
  const place = (n: Node, rect: Rect, shiftY: number, clipRect: Rect | null, deep = true): void => {
    done.add(n.id)
    n.pos.x = rect.x + rect.w / 2
    n.pos.y = rect.y + rect.h / 2 - shiftY
    if (clipRect) clip.set(n.id, clipRect)
    const box = n.box
    if (!box || !deep) return
    const kids = kidsOf(n.id)
    const sc = n.scroll
    const padY = Math.max(0, box.padY)
    const rects = layoutChildren(rect, kids.map((k) => ({ w: k.ui.w, h: k.ui.h })), box, sc ? Number.POSITIVE_INFINITY : undefined)
    if (sc) {
      // 内容高 = 最深子项的底 + 下内边距；offset 按新内容钳位后再铺（内容变短时不会多滚一拍）
      let contentH = 2 * padY
      for (const r of rects) contentH = Math.max(contentH, r.y + r.h - rect.y + padY)
      sc.contentH = contentH
      sc.offset = scrollClamp(sc.offset, contentH, n.ui.h)
    }
    const kidShift = shiftY + (sc ? sc.offset : 0)
    const kidClip = sc ? rect : clipRect
    kids.forEach((k, i) => {
      const r = rects[i]!
      if (box.align === 'stretch') {
        if (box.dir === 'row') k.ui.h = r.h
        else k.ui.w = r.w
      }
      place(k, r, kidShift, kidClip)
    })
  }
  const roots = [...byId.values()].sort((a, b) => a.id - b.id)
  for (const n of roots) {
    if (done.has(n.id)) continue
    const p = n.ui.parent
    if (p !== undefined && !done.has(p)) {
      const parent = byId.get(p)
      if (parent?.box) continue // 由父容器排（父还没轮到自己时会带着它一起）
    }
    place(n, layoutRect(root, n.ui), 0, null)
  }
  // 成环 / 父不可达的孤儿：各自退回扁平锚点（先把全部孤儿记为已处理，谁也不再当谁的父）
  const orphans = roots.filter((n) => !done.has(n.id))
  for (const n of orphans) done.add(n.id)
  for (const n of orphans) place(n, layoutRect(root, n.ui), 0, null, false)
  world.blackboard.set(CLIP_KEY, clip)
}

/** 实体所在滚动视口的矩形（不在任何滚动容器里 = null）；表现层拿它做裁剪 */
export function uiClipRect(world: World, id: EntityId): Rect | null {
  return (world.blackboard.get(CLIP_KEY) as Map<EntityId, Rect> | undefined)?.get(id) ?? null
}
