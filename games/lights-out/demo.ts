import {
  Emitter, MemoryStorage, PrefixStorage, SilentAudio, Text, TweenManager, UiRect, Visual, audioSettings, audioSystem, attachAudio, buttonApply, defineComponent, defineScene, defineSystem,
  hitTest, particleSystem, particlesOf, requestBgm, requestSfx, runForge, setMuted, uiEvents, uiSystem,
  type ButtonState, type EntityId, type ForgeResult, type ForgeSpec, type PixelBuffer, type Rect, type StorageBridge, type World,
} from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { bots } from './bots'
import { type LevelData, type LevelsData, type TuningData } from './content'
import { audioGenerators, generators } from './forge'
import { probes } from './probes'
import { view } from './view'

/**
 * lights-out —— Lights Out：N×N 网格，点一格翻转它和上下左右（十字）的五盏灯，全灭过关。
 * 12 关（3×3 → 4×4 → 5×5）由易到难；步数 ≤ 目标 = 3 星；撤销 / 重置；过关光波 + 横幅 / 星星弹出（TweenManager）+ 粒子；
 * 进度（每关最佳步数与星数）走 StorageBridge（无头 = MemoryStorage + 前缀；浏览器壳换成 localStorage）。
 *
 * 规则层全部是 L0：灯的状态在 Cell 组件、撤销栈 / 计数 / 进度在公开 blackboard 键（进哈希 / 快照）；
 * 过关动画里会进哈希的视觉（格子光波、按格弹跳、按钮高亮）是 tick 的纯函数；tween 驱动的横幅 / 星星缩放
 * 按"重建 + 逐 tick 寻址"在 restore 后精确复现（见 syncTweens）。
 */

export const ROOT: Rect = { x: 0, y: 0, w: 400, h: 300 } // = tuning.view（uiSystem 的 root 在模块加载时就要确定）

/** "从来没有"的 tick 哨兵（pressTick / lastDown 的初值） */
export const NEVER = -1000

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

export function levels(world: World): LevelsData {
  return world.data.get<LevelsData>('levels')
}

export function levelOf(world: World): LevelData {
  return levels(world).levels[Number(world.blackboard.get('level'))]!
}

// ── 组件 ───────────────────────────────────────────────────────────────────────

/** 一盏灯：行列、亮灭、最后一次被按下的 tick（弹跳动画的相位；-1000 = 很久以前） */
export interface CellData {
  row: number
  col: number
  lit: boolean
  pressTick: number
}
export const Cell = defineComponent<CellData>('Cell', (i) => ({ row: 0, col: 0, lit: false, pressTick: NEVER, ...i }))

export type BtnKind = 'level' | 'undo' | 'reset' | 'sound'
export interface BtnData {
  kind: BtnKind
  /** kind = level 时的关卡下标 */
  level: number
  /** 最近一次 ui:down 的 tick（高亮；一帧内的快速点击收不到 up，靠它复位） */
  lastDown: number
}
export const Btn = defineComponent<BtnData>('Btn', (i) => ({ kind: 'level', level: 0, lastDown: NEVER, ...i }))

// ── 私有状态（不进哈希 / 快照） ─────────────────────────────────────────────────

/** 过关 tween 的插值目标（横幅 / 三颗星的弹出进度 0 → 1；类型别名而非 interface：要能当 Record<string, number> 交给 TweenManager） */
type WinFx = { banner: number; s0: number; s1: number; s2: number }

interface Priv {
  tween: TweenManager | null
  /** tween 是为哪一次过关建的；-1 = 没有 */
  builtFor: number
  /** 上一次 fx 系统 update 时的 tick：restore 后不连续 → 重建 tween 并寻址 */
  updatedTo: number
  fx: WinFx
  buttons: Map<EntityId, ButtonState>
  /** 快速点击（一帧内 down+up）已经在 down 时触发的 pointerId → tick */
  quickFired: Map<number, number>
  ids: { stars: EntityId[]; banner: EntityId; burst: EntityId; texts: Record<string, EntityId>; deco: EntityId[]; decoScale: number[] }
}

function priv(world: World): Priv {
  let p = world.blackboard.get('_lo') as Priv | undefined
  if (!p) {
    world.blackboard.set('_lo', (p = { tween: null, builtFor: -1, updatedTo: -1, fx: { banner: 0, s0: 0, s1: 0, s2: 0 }, buttons: new Map(), quickFired: new Map(), ids: { stars: [], banner: -1, burst: -1, texts: {}, deco: [], decoScale: [] } }))
  }
  return p
}

/** 过关 tween 的活动数（probe / HUD 读） */
export function tweenActiveOf(world: World): number {
  return priv(world).tween?.active ?? 0
}

const KEY_PROGRESS = 'progress'
const KEY_HISTORY = 'history'

type Progress = Record<string, { best: number; stars: number }>

// ── 存档 ─────────────────────────────────────────────────────────────────────

export function storageOf(world: World): StorageBridge {
  return world.blackboard.get('_storage') as StorageBridge
}

export function progressOf(world: World): Progress {
  return world.blackboard.get(KEY_PROGRESS) as Progress
}

/** 从存储读进度（损坏的 JSON → 空）；allClear = 每一关都至少拿过一颗星 */
export function loadProgress(world: World): void {
  const raw = storageOf(world).get(KEY_PROGRESS)
  const out: Progress = {}
  if (raw) {
    try {
      const v = JSON.parse(raw) as unknown
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        for (const [k, e] of Object.entries(v as Record<string, unknown>)) {
          const best = (e as { best?: unknown } | null)?.best
          const stars = (e as { stars?: unknown } | null)?.stars
          if (typeof best === 'number' && typeof stars === 'number') out[k] = { best, stars }
        }
      }
    } catch {
      /* 损坏的存档 → 回到默认（空进度） */
    }
  }
  world.blackboard.set(KEY_PROGRESS, out)
  world.blackboard.set('allClear', levels(world).levels.every((lv) => (out[String(lv.id)]?.stars ?? 0) >= 1))
}

/** 浏览器壳：换成 localStorage 包装并重读进度（无头 setup 里已经是 MemoryStorage） */
export function attachStorage(world: World, storage: StorageBridge): void {
  world.blackboard.set('_storage', storage)
  loadProgress(world)
}

function saveProgress(world: World): void {
  storageOf(world).set(KEY_PROGRESS, JSON.stringify(progressOf(world)))
  world.blackboard.set('saveWrites', Number(world.blackboard.get('saveWrites')) + 1)
}

// ── 几何 / 规则（纯函数；bot 与 probe 也用） ─────────────────────────────────────

export interface GridLayout {
  /** 棋盘左上角（屏幕坐标） */
  ox: number
  oy: number
  /** 格距 = 边长 + 缝 */
  pitch: number
  cell: number
  extent: number
}

export function gridLayout(world: World, size: number): GridLayout {
  const g = tuning(world).grid
  const cell = Math.min(g.maxCell, Math.floor((Math.min(g.w, g.h) + g.gap) / size) - g.gap)
  const pitch = cell + g.gap
  const extent = size * pitch - g.gap
  return { ox: g.x + (g.w - extent) / 2, oy: g.y + (g.h - extent) / 2, pitch, cell, extent }
}

/** 当前关卡第 index 格（row-major）的中心 */
export function cellCenter(world: World, index: number): { x: number; y: number } {
  const n = levelOf(world).size
  const g = gridLayout(world, n)
  return { x: g.ox + (index % n) * g.pitch + g.cell / 2, y: g.oy + Math.floor(index / n) * g.pitch + g.cell / 2 }
}

/** 屏幕坐标 → 当前关卡的格子下标；不在棋盘里 → -1（整格可点，缝也算，手指好点） */
export function cellIndexAt(world: World, x: number, y: number): number {
  const lv = levelOf(world)
  const g = gridLayout(world, lv.size)
  if (!hitTest({ x: g.ox, y: g.oy, w: g.extent, h: g.extent }, x, y)) return -1
  const col = Math.floor((x - g.ox) / g.pitch)
  const row = Math.floor((y - g.oy) / g.pitch)
  return row >= 0 && col >= 0 && row < lv.size && col < lv.size ? row * lv.size + col : -1
}

/** 按钮矩形（屏幕坐标） */
export function buttonRect(world: World, kind: BtnKind, level = 0): Rect {
  const ui = tuning(world).ui
  if (kind === 'level') {
    const L = ui.levels
    return { x: L.x + (level % L.cols) * (L.w + L.gapX), y: L.y + Math.floor(level / L.cols) * (L.h + L.gapY), w: L.w, h: L.h }
  }
  const r = kind === 'undo' ? ui.undo : kind === 'reset' ? ui.reset : ui.sound
  return { x: r.x, y: r.y, w: r.w, h: r.h }
}

/** 星级：步数 ≤ par → 3；≤ par × twoMult → 2；否则 1 */
export function starsFor(world: World, moves: number, par: number): number {
  if (moves <= par) return 3
  return moves <= par * tuning(world).stars.twoMult ? 2 : 1
}

/** 当前局面（row-major 的 0/1） */
export function boardOf(world: World): number[] {
  const n = levelOf(world).size
  const out: number[] = new Array<number>(n * n).fill(0)
  world.query(Cell, (id, c) => {
    if (world.alive(id)) out[c.row * n + c.col] = c.lit ? 1 : 0
  })
  return out
}

export function litCountOf(world: World): number {
  let n = 0
  world.query(Cell, (id, c) => {
    if (world.alive(id) && c.lit) n++
  })
  return n
}

function bump(world: World, key: string, by = 1): void {
  world.blackboard.set(key, Number(world.blackboard.get(key) ?? 0) + by)
}

export function stressLevelOf(world: World): number {
  const v = world.data.has('stress') ? Number(world.data.get('stress')) : 1
  return Math.max(1, Math.floor(Number.isFinite(v) ? v : 1))
}

// ── 动作 ─────────────────────────────────────────────────────────────────────

function cellIds(world: World): EntityId[] {
  const n = levelOf(world).size
  const ids: EntityId[] = new Array<EntityId>(n * n).fill(-1)
  world.query(Cell, (id, c) => {
    if (world.alive(id)) ids[c.row * n + c.col] = id
  })
  return ids
}

/** 翻转 index 及其十字邻居 */
function toggleCross(world: World, index: number): void {
  const n = levelOf(world).size
  const ids = cellIds(world)
  const r = Math.floor(index / n)
  const c = index % n
  const cells: Array<[number, number]> = [[r, c]]
  if (r > 0) cells.push([r - 1, c])
  if (r < n - 1) cells.push([r + 1, c])
  if (c > 0) cells.push([r, c - 1])
  if (c < n - 1) cells.push([r, c + 1])
  for (const [rr, cc] of cells) {
    const id = ids[rr * n + cc] ?? -1
    const cell = id >= 0 ? world.get(id, Cell) : undefined
    if (cell) cell.lit = !cell.lit
  }
}

function pressCell(world: World, index: number): void {
  if (world.blackboard.get('won') === true) return
  toggleCross(world, index)
  bump(world, 'moves')
  bump(world, 'presses')
  world.blackboard.set(KEY_HISTORY, [...(world.blackboard.get(KEY_HISTORY) as number[]), index])
  const id = cellIds(world)[index] ?? -1
  const cell = id >= 0 ? world.get(id, Cell) : undefined
  if (cell) cell.pressTick = world.tick
  world.events.emit('flip', { index })
  requestSfx(world, tuning(world).audio.flip)
  if (litCountOf(world) === 0) onWin(world)
}

function onWin(world: World): void {
  const t = tuning(world)
  const lv = levelOf(world)
  const moves = Number(world.blackboard.get('moves'))
  const stars = starsFor(world, moves, lv.par)
  world.blackboard.set('won', true)
  world.blackboard.set('winTick', world.tick)
  world.blackboard.set('stars', stars)
  world.blackboard.set('autoNextTick', world.tick + t.win.autoNextTicks)
  bump(world, 'levelsSolved')
  bump(world, 'starsTotal', stars)
  const progress = { ...progressOf(world) }
  const key = String(lv.id)
  const prev = progress[key] ?? { best: 0, stars: 0 }
  progress[key] = { best: prev.best > 0 ? Math.min(prev.best, moves) : moves, stars: Math.max(prev.stars, stars) }
  world.blackboard.set(KEY_PROGRESS, progress)
  world.blackboard.set('allClear', levels(world).levels.every((l) => (progress[String(l.id)]?.stars ?? 0) >= 1))
  saveProgress(world)
  world.events.emit('win', { level: lv.id, moves, stars })
  requestSfx(world, t.audio.win)
  // 过关粒子：每个格子喷 burst × 压力倍率（粒子是表现态；rng 流 'particles' 进哈希 → 回放一致）
  const sim = particlesOf(world).find((e) => e.id === priv(world).ids.burst)?.sim
  if (sim) {
    const rng = world.rng.stream('particles')
    const n = t.win.burst * stressLevelOf(world)
    for (let i = 0; i < cellIds(world).length; i++) {
      const c = cellCenter(world, i)
      sim.emit(c.x, c.y, n, rng)
    }
  }
}

function undoAction(world: World): void {
  if (world.blackboard.get('won') === true) return
  const history = [...(world.blackboard.get(KEY_HISTORY) as number[])]
  const index = history.pop()
  if (index === undefined) return // 没有可撤销的
  world.blackboard.set(KEY_HISTORY, history)
  toggleCross(world, index)
  bump(world, 'moves', -1)
  bump(world, 'undos')
  world.events.emit('undo', { index })
  requestSfx(world, tuning(world).audio.undo)
}

export function loadLevel(world: World, index: number): void {
  const all = levels(world).levels
  const lv = all[Math.max(0, Math.min(all.length - 1, index))]!
  const old: EntityId[] = []
  world.query(Cell, (id) => {
    if (world.alive(id)) old.push(id)
  })
  for (const id of old) world.despawn(id)
  const g = gridLayout(world, lv.size)
  let lit = 0
  for (let r = 0; r < lv.size; r++) {
    for (let c = 0; c < lv.size; c++) {
      const on = lv.start[r]![c] === '1'
      if (on) lit++
      world.spawnFrom('cell', { Position: { x: g.ox + c * g.pitch + g.cell / 2, y: g.oy + r * g.pitch + g.cell / 2 }, Cell: { row: r, col: c, lit: on, pressTick: NEVER } })
    }
  }
  const bb = world.blackboard
  bb.set('level', lv.id - 1)
  bb.set('par', lv.par)
  bb.set('moves', 0)
  bb.set('presses', 0)
  bb.set(KEY_HISTORY, [])
  bb.set('won', false)
  bb.set('winTick', -1)
  bb.set('stars', 0)
  bb.set('autoNextTick', -1)
  bb.set('litCount', lit)
  bump(world, 'levelsLoaded')
  world.events.emit('level', { level: lv.id, size: lv.size })
}

function resetAction(world: World): void {
  bump(world, 'resets')
  world.events.emit('reset', { level: levelOf(world).id })
  loadLevel(world, Number(world.blackboard.get('level')))
}

function soundAction(world: World): void {
  const muted = audioSettings(world).muted.master
  setMuted(world, 'master', !muted)
  world.events.emit('sound', { muted: !muted })
}

function fire(world: World, btn: BtnData): void {
  if (btn.kind === 'level') loadLevel(world, btn.level)
  else if (btn.kind === 'undo') undoAction(world)
  else if (btn.kind === 'reset') resetAction(world)
  else soundAction(world)
}

// ── 过关 tween：restore 后可精确复现 ────────────────────────────────────────────

/**
 * TweenManager 的内部状态不进快照：restore 之后它停在"未来"。这里用两个私有记忆检测：
 * builtFor（为哪次过关建的）与 updatedTo（上次 update 时的 tick）。不连续就重建一个新管理器，
 * 再按 (tick − winTick) 逐步 update 寻址 —— 与自然播放是同一串浮点加法，所以 Visual.scale 逐 tick 一致。
 */
function syncTweens(world: World, p: Priv): void {
  const winTick = Number(world.blackboard.get('winTick'))
  const tick = world.tick
  if (p.tween === null || p.builtFor !== winTick || p.updatedTo !== tick - 1) {
    const tw = new TweenManager()
    p.tween = tw
    p.builtFor = winTick
    p.fx = { banner: 0, s0: 0, s1: 0, s2: 0 }
    if (winTick >= 0) {
      const t = tuning(world).win.tween
      tw.to({ target: p.fx, to: { banner: 1 }, duration: t.bannerSeconds, ease: 'backOut' })
      const keys = ['s0', 's1', 's2'] as const
      keys.forEach((k, i) => tw.to({ target: p.fx, to: { [k]: 1 }, duration: t.starSeconds, delay: t.bannerSeconds + i * t.starGap, ease: 'backOut' }))
      for (let i = 0; i < tick - winTick; i++) tw.update(world.fixedDt)
    }
  }
  p.tween.update(world.fixedDt)
  p.updatedTo = tick
}

// ── 系统 ─────────────────────────────────────────────────────────────────────

function buttonState(world: World, id: EntityId): ButtonState {
  const p = priv(world)
  let st = p.buttons.get(id)
  if (!st) p.buttons.set(id, (st = { pressed: false }))
  return st
}

/** UI 事件 → 关卡 / 撤销 / 重置 / 声音。点击在 tap 触发；一帧之内的 down+up 收不到 up / tap（ui 分发对 quickTap 只发 down），就在 down 时触发 */
const controlsSystem = defineSystem('sim', 'controls', (world) => {
  const p = priv(world)
  for (const ev of uiEvents(world)) {
    const btn = world.get(ev.id, Btn)
    if (!btn) continue
    const ui = world.get(ev.id, UiRect)
    const st = buttonState(world, ev.id)
    if (ev.type === 'down') {
      btn.lastDown = world.tick
      buttonApply(st, 'down', ui?.disabled)
      const ptr = world.input.pointers.find((q) => q.id === ev.pointerId)
      if (ptr && !ptr.down && buttonApply(st, 'up', ui?.disabled)) {
        p.quickFired.set(ev.pointerId, world.tick)
        fire(world, btn)
      }
    } else if (ev.type === 'up') buttonApply(st, 'up', ui?.disabled)
    else if (ev.type === 'cancel') buttonApply(st, 'cancel', ui?.disabled)
    else if (p.quickFired.get(ev.pointerId) !== world.tick) fire(world, btn)
  }
})

/** 指针按下（未被 UI 阻挡）落在棋盘里 → 翻灯 */
const boardSystem = defineSystem('sim', 'board', (world) => {
  for (const ptr of world.input.pointers) {
    if (!ptr.pressed || ptr.blockedBy !== null) continue
    const index = cellIndexAt(world, ptr.x, ptr.y)
    if (index >= 0) pressCell(world, index)
  }
})

/** 过关后 autoNextTicks 自动进入下一关（最后一关停在过关画面） */
const advanceSystem = defineSystem('sim', 'advance', (world) => {
  if (world.blackboard.get('won') !== true) return
  if (world.tick < Number(world.blackboard.get('autoNextTick'))) return
  const cur = Number(world.blackboard.get('level'))
  if (cur + 1 < levels(world).levels.length) loadLevel(world, cur + 1)
  else world.blackboard.set('autoNextTick', -1)
})

function setText(world: World, p: Priv, key: string, text: string): void {
  const id = p.ids.texts[key]
  const td = id === undefined ? undefined : world.get(id, Text)
  if (td && td.text !== text) td.text = text
}

function savedStars(progress: Progress): number {
  return Object.values(progress).reduce((a, e) => a + e.stars, 0)
}

/** 表现镜像：全部是哈希状态 + tick 的纯函数（tween 值来自 syncTweens 的私有 fx，restore 后寻址一致） */
const fxSystem = defineSystem('sim', 'fx', (world) => {
  const t = tuning(world)
  const p = priv(world)
  syncTweens(world, p)
  const tick = world.tick
  const won = world.blackboard.get('won') === true
  const since = won ? tick - Number(world.blackboard.get('winTick')) : -1
  const lv = levelOf(world)
  const n = lv.size
  const g = gridLayout(world, n)
  const base = g.cell / t.fx.texture // 灯泡纹理边长（tuning.fx.texture = forge.yaml 的 w）
  const cr = Math.floor((n - 1) / 2)
  const progress = progressOf(world)
  const shown = won ? Number(world.blackboard.get('stars')) : (progress[String(lv.id)]?.stars ?? 0)
  const cur = Number(world.blackboard.get('level'))
  const flash = t.ui.flashTicks
  let lit = 0
  world.query(Cell, Visual, (id, c, v) => {
    if (!world.alive(id)) return
    let on = c.lit
    let wavePop = 0
    if (won) {
      const k = since - (Math.abs(c.row - cr) + Math.abs(c.col - cr)) * t.win.waveStep
      if (k >= 0 && k < t.win.waveTicks) {
        on = true
        wavePop = t.fx.popScale * Math.sin((Math.PI * k) / t.win.waveTicks)
      }
    }
    if (c.lit) lit++
    v.key = on ? 'bulb_on' : 'bulb_off'
    const ps = tick - c.pressTick
    const pop = ps >= 0 && ps < t.fx.popTicks ? t.fx.popScale * (1 - ps / t.fx.popTicks) : 0
    v.scale = base * (1 + pop + wavePop)
  })
  const fx = p.fx
  const pops = [fx.s0, fx.s1, fx.s2]
  p.ids.stars.forEach((id, i) => {
    const v = world.get(id, Visual)
    if (!v) return
    const earned = i < shown
    v.key = earned ? 'star_on' : 'star_off'
    v.scale = t.fx.starScale * (won && earned ? (pops[i] ?? 1) : 1)
  })
  const banner = world.get(p.ids.banner, Visual)
  if (banner) banner.scale = won ? Math.max(0, fx.banner) : 0
  const bannerText = world.get(p.ids.banner, Text)
  if (bannerText) bannerText.text = world.blackboard.get('allClear') === true ? 'ALL CLEAR!' : 'CLEAR!'
  world.query(Btn, Visual, (id, b, v) => {
    if (!world.alive(id)) return
    const held = world.input.pointers.some((q) => q.down && q.blockedBy === id)
    const key = b.kind === 'level' ? (b.level === cur ? 'btnCur' : (progress[String(b.level + 1)]?.stars ?? 0) >= 1 ? 'btnDone' : 'btn') : 'btn'
    v.key = held || tick - b.lastDown < flash ? 'btnDown' : key
  })
  p.ids.deco.forEach((id, i) => {
    const v = world.get(id, Visual)
    if (v) v.scale = p.ids.decoScale[i]! * (t.fx.deco.base + t.fx.deco.amp * Math.sin(tick / t.fx.deco.period + i * t.fx.deco.phase))
  })
  setText(world, p, 'level', `Level ${lv.id}/${levels(world).levels.length}  ${n}x${n}`)
  setText(world, p, 'moves', `Moves ${String(world.blackboard.get('moves'))} / ${lv.par}`)
  const best = progress[String(lv.id)]?.best ?? 0
  setText(world, p, 'best', `Best ${best > 0 ? best : '-'}   Saved stars ${savedStars(progress)}`)
  setText(world, p, 'sound', `Sound: ${audioSettings(world).muted.master ? 'OFF' : 'ON'}`)
  world.blackboard.set('litCount', lit)
})

export const scene = defineScene({
  name: 'lights-out',
  systems: [uiSystem(ROOT), controlsSystem, boardSystem, advanceSystem, fxSystem, particleSystem(), audioSystem()],
  isOver: (world) => world.blackboard.get('allClear') === true,
  setup(world) {
    const t = tuning(world)
    const bb = world.blackboard
    attachAudio(world, new SilentAudio())
    // 资产：forge.yaml → 生成 → 探针 / 预算（neg assets gen 落盘的就是这份输出；页面从 assets/ 换入）
    const forge = runForge(world.data.get<ForgeSpec>('forge')!, { imageGens: generators, audioGens: audioGenerators, review: false })
    bb.set('_forge', forge)
    const pixels = new Map<string, PixelBuffer>()
    for (const img of forge.images) pixels.set(img.key, img.buf)
    bb.set('_pixels', pixels)
    bb.set('forgeAssets', forge.images.length + forge.audio.length)
    bb.set('forgeIssues', forge.issues.length)
    // 存档：内存存储 + 前缀（浏览器壳换成 localStorage 包装后重读）
    bb.set('_storage', new PrefixStorage(new MemoryStorage(), t.storage.prefix))
    // 公开状态（进哈希 / 快照）
    const initial: Record<string, number | boolean | number[]> = {
      level: 0, par: 1, moves: 0, presses: 0, undos: 0, resets: 0, history: [], won: false, winTick: -1, stars: 0, autoNextTick: -1,
      levelsSolved: 0, levelsLoaded: 0, starsTotal: 0, allClear: false, saveWrites: 0, litCount: 0,
    }
    for (const [k, v] of Object.entries(initial)) bb.set(k, v)
    loadProgress(world)
    const p = priv(world)
    const at = (r: Rect): { ox: number; oy: number } => ({ ox: r.x + r.w / 2 - ROOT.w / 2, oy: r.y + r.h / 2 - ROOT.h / 2 })
    // 面板：棋盘底 + 右侧控制面板（都不拦截指针）
    const board = { x: t.grid.x - 4, y: t.grid.y - 4, w: t.grid.w + 8, h: t.grid.h + 8 }
    world.spawnFrom('panel', { Position: { x: board.x + board.w / 2, y: board.y + board.h / 2 }, UiRect: { ...at(board), w: board.w, h: board.h } })
    world.spawnFrom('panel', { Position: { x: t.ui.panel.x + t.ui.panel.w / 2, y: t.ui.panel.y + t.ui.panel.h / 2 }, UiRect: { ...at(t.ui.panel), w: t.ui.panel.w, h: t.ui.panel.h } })
    // 关卡按钮 + 数字标签
    levels(world).levels.forEach((lv, i) => {
      const r = buttonRect(world, 'level', i)
      world.spawnFrom('button', { Position: { x: r.x + r.w / 2, y: r.y + r.h / 2 }, UiRect: { ...at(r), w: r.w, h: r.h }, Btn: { kind: 'level', level: i, lastDown: NEVER } })
      world.spawnFrom('label', { Position: { x: r.x + r.w / 2, y: r.y + r.h / 2 }, Visual: { key: 'labelC', z: 6, space: 'screen' }, Text: { text: String(lv.id), size: 11, color: 0xe6e6e6, dx: 0, dy: 0 } })
    })
    // 撤销 / 重置 / 声音
    const mk = (kind: BtnKind, text: string): void => {
      const r = buttonRect(world, kind)
      const id = world.spawnFrom('button', { Position: { x: r.x + r.w / 2, y: r.y + r.h / 2 }, UiRect: { ...at(r), w: r.w, h: r.h }, Btn: { kind, level: 0, lastDown: NEVER } })
      bb.set(`_btn_${kind}`, id)
      p.ids.texts[kind] = world.spawnFrom('label', { Position: { x: r.x + r.w / 2, y: r.y + r.h / 2 }, Visual: { key: 'labelC', z: 6, space: 'screen' }, Text: { text, size: 10, color: 0xe6e6e6, dx: 0, dy: 0 } })
    }
    mk('undo', 'Undo')
    mk('reset', 'Reset')
    mk('sound', 'Sound: ON')
    // 静态 / 动态文字
    const label = (key: string, x: number, y: number, text: string, size: number, color: number): void => {
      p.ids.texts[key] = world.spawnFrom('label', { Position: { x, y }, Visual: { key: 'label', z: 7, space: 'screen' }, Text: { text, size, color, dx: 0, dy: 0 } })
    }
    label('title', 16, 6, 'LIGHTS OUT', 13, 0xfbbf24)
    label('level', 16, 24, '', 10, 0x93c5fd)
    label('moves', 262, 224, '', 10, 0xcbd5e1)
    label('best', 262, 278, '', 9, 0x8a91a0)
    label('hint1', 262, 254, 'Tap a cell: toggles the cross', 8, 0x8a91a0)
    label('hint2', 262, 266, 'All off = clear. Moves <= par = 3 stars', 8, 0x8a91a0)
    // 评价星 + 过关横幅 + 粒子发射器
    p.ids.stars = t.ui.stars.xs.map((x) => world.spawnFrom('star', { Position: { x, y: t.ui.stars.y }, Visual: { key: 'star_off', z: 6, space: 'screen', scale: t.fx.starScale } }))
    p.ids.banner = world.spawnFrom('banner', { Position: { x: t.win.banner.x, y: t.win.banner.y }, Visual: { key: 'banner', z: 8, space: 'screen', scale: 0 } })
    p.ids.burst = world.spawnFrom('burst', { Position: { x: t.win.banner.x, y: t.win.banner.y } })
    // 背景装饰星（压力测试按 ?stress=L 倍增）
    const count = t.fx.decoCount + (stressLevelOf(world) - 1) * t.stress.decoPerLevel
    const rng = world.rng.stream('deco')
    for (let i = 0; i < count; i++) {
      const x = rng.range(24, t.ui.panel.x - 24)
      const y = rng.range(52, t.view.h - 12)
      p.ids.deco.push(world.spawnFrom('deco', { Position: { x, y }, Visual: { key: 'star_off', z: 1.5, space: 'screen', scale: 0.5 } }))
      p.ids.decoScale.push(rng.range(0.3, 0.7))
    }
    loadLevel(world, 0)
    requestBgm(world, t.audio.bgm)
  },
})

export const forgeOf = (world: World): ForgeResult => world.blackboard.get('_forge') as ForgeResult

/** 像素读取（探针 / 壳）：forge 产出的 bulb_on / bulb_off / star_on / star_off */
export function pixelsOf(world: World): Map<string, PixelBuffer> {
  return world.blackboard.get('_pixels') as Map<string, PixelBuffer>
}

/** 某种按钮的实体 id（probe 用） */
export function buttonIdOf(world: World, kind: BtnKind): EntityId {
  const v = world.blackboard.get(`_btn_${kind}`)
  return typeof v === 'number' ? v : -1
}

export const components = [Cell, Btn, Emitter]

export const demo: DemoDef = {
  id: 'lights-out',
  title: 'Lights Out：翻灯解谜',
  modules: [], // 游戏不认领引擎模块（那是 demo 的职责）
  components,
  scene,
  view,
  viewSize: ROOT,
  background: 0x0f1115,
  bots,
  probes,
  guide: {
    shouldSee: [
      '左侧棋盘：第 1 关 3×3，三盏灯亮着（黄色灯泡）、其余熄灭（灰色灯泡）；标题 LIGHTS OUT 与 "Level 1/12  3x3"',
      '右侧面板：12 个关卡按钮（当前关蓝色、已过关绿色）、Undo / Reset / Sound 三个按钮、三颗评价星、"Moves 0 / 1"',
      '背景有几颗缓慢闪烁的装饰小星；HUD：level / moves / stars / progress / audio',
    ],
    try: [
      { do: '点棋盘左下角那盏亮着的灯（第 1 关唯一解）', expect: '十字翻转后全灭 → 光波从中心扫过、CLEAR! 横幅弹出、三颗星依次弹出、粒子；播放 win 音效；进度写入存档（Moves 1 / 1，三颗星）' },
      { do: '等 2.5 秒', expect: '自动进入第 2 关（3×3，目标 2 步），Moves 归零；HUD level 变 2' },
      { do: '随便点两格，再点 Undo', expect: '每点一格翻转十字五盏并弹一下（flip 音效）；Undo 退回上一步（undo 音效），Moves −1' },
      { do: '点 Reset，再点关卡按钮 9', expect: 'Reset 回到本关初始局面；按钮 9 切到 5×5 的第 9 关（大棋盘，格距变小）' },
      { do: '刷新页面', expect: '已过关的关卡按钮仍是绿色、评价星保留（localStorage 前缀存储）' },
      { do: '点 Sound', expect: '按钮文字变 Sound: OFF，音效与 BGM 静音；再点恢复' },
      { do: '点「运行 N 个 probe」', expect: '翻灯规则 / 过关 / 撤销重置 / 星级 / 按钮命中与阻挡 / 关卡选择 / 存档往返 / 快照回滚 / 资产预算 / 过关动画 全 ✓' },
    ],
    notes: '平衡区间来自 neg simulate：solver 12 关全通（每关步数 = 解长度）、乱点的 clicker 与边点边撤销的 fumbler 通关不了（design/constraints.ts）。',
  },
  simulate: { ticks: 4000, runs: 6, bots: ['solver', 'clicker', 'fumbler'] },
  screenshot: { tick: 30, seed: 1, budget: { maxBatches: 16, minVisible: 40 } },
  // T4 压力标准参数（neg stress）：×8 = 装饰星 +140、过关粒子 ×42；每帧成本 p50 0.8 / p95 1.3 ms（2026-12-06；机器被占用时 1.4 / 2.3），场景树不增长；预算用引擎默认
  stress: { level: 8, seconds: 5, soak: 10, bot: 'clicker' },
}
