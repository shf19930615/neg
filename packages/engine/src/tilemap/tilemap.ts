import { rectFromCenter, type Rect } from '../core/math'

/**
 * Tiled（orthogonal）地图：解析、实心格、贪心合并碰撞矩形、瓦片动画帧、源矩形、可见范围。纯函数。
 * 约定：只支持正交地图、单图集（外链 firstgid 必须显式给）、翻转标志位解析（对角线位忽略）。
 */

export const FLIP_H = 0x80000000
export const FLIP_V = 0x40000000
export const FLIP_D = 0x20000000
export const GID_MASK = 0x1fffffff

export interface TiledLayer {
  name: string
  width: number
  height: number
  /** 行主序；0 = 空；含翻转位 */
  cells: number[]
  opacity: number
  visible: boolean
}

export interface TiledTileset {
  firstgid: number
  name: string
  tileWidth: number
  tileHeight: number
  columns: number
  tileCount: number
  margin: number
  spacing: number
  image?: string
  imageWidth?: number
  imageHeight?: number
  source?: string
}

export interface TileAnimation {
  /** 本地 tile id 序列 */
  frames: number[]
  durations: number[]
  totalMs: number
}

export interface TiledMap {
  width: number
  height: number
  tileWidth: number
  tileHeight: number
  layers: TiledLayer[]
  tilesets: TiledTileset[]
  /** 本地 tile id → 动画（纯记录，可进快照 / 存档） */
  animations: Record<number, TileAnimation>
}

export interface ParseOptions {
  /** 外链图集（source）时必须提供：firstgid 取地图里的声明，其余来自这里 */
  tileset?: Partial<TiledTileset>
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

/** 解析 .tmj/.json 导出的地图对象；结构不合法直接抛错（不要静默吞） */
export function parseTiledMap(json: unknown, opts: ParseOptions = {}): TiledMap {
  if (!isObj(json)) throw new Error('parseTiledMap: not an object')
  // 幂等：传入已解析的地图直接返回（表现层 / 工具层可能拿到解析后的对象）
  if (isObj(json.tilesets) && Array.isArray(json.tilesets) && isObj(json.layers) && Array.isArray(json.layers) && isObj(json.layers[0]) && Array.isArray((json.layers[0] as { cells?: unknown }).cells)) return json as unknown as TiledMap
  if (json.orientation !== 'orthogonal') throw new Error(`parseTiledMap: only orthogonal maps are supported (got "${String(json.orientation)}")`)
  const width = num(json.width)
  const height = num(json.height)
  const tileWidth = num(json.tilewidth)
  const tileHeight = num(json.tileheight)
  const rawLayers = Array.isArray(json.layers) ? json.layers : []
  if (rawLayers.length === 0) throw new Error('parseTiledMap: map has no layers')
  const layers: TiledLayer[] = []
  for (const l of rawLayers) {
    if (!isObj(l)) continue
    if (l.type === 'imagelayer') continue
    if (l.type === 'objectgroup') continue
    const w = num(l.width, width)
    const h = num(l.height, height)
    let cells: number[] = []
    if (Array.isArray(l.data)) cells = l.data.map((v) => (typeof v === 'number' ? v : 0))
    else if (typeof l.data === 'string') throw new Error(`parseTiledMap: layer "${String(l.name)}" uses base64/csv data — export as JSON array`)
    if (cells.length !== w * h) throw new Error(`parseTiledMap: layer "${String(l.name)}" has ${cells.length} cells, expected ${w * h}`)
    layers.push({ name: String(l.name ?? `layer${layers.length}`), width: w, height: h, cells, opacity: num(l.opacity, 1), visible: l.visible !== false })
  }
  const rawSets = Array.isArray(json.tilesets) ? json.tilesets : []
  if (rawSets.length !== 1) throw new Error(`parseTiledMap: expected exactly one tileset (got ${rawSets.length})`)
  const s = rawSets[0]!
  if (!isObj(s)) throw new Error('parseTiledMap: bad tileset')
  let tileset: TiledTileset
  if (typeof s.source === 'string') {
    const firstgid = num(s.firstgid, Number.NaN)
    if (!Number.isFinite(firstgid) || firstgid <= 0) throw new Error('parseTiledMap: external tileset needs a finite firstgid > 0 in the map')
    const ext = opts.tileset ?? {}
    tileset = {
      firstgid,
      name: String(ext.name ?? s.source),
      tileWidth: num(ext.tileWidth, tileWidth),
      tileHeight: num(ext.tileHeight, tileHeight),
      columns: num(ext.columns, 0),
      tileCount: num(ext.tileCount, 0),
      margin: num(ext.margin, 0),
      spacing: num(ext.spacing, 0),
      image: ext.image,
      imageWidth: ext.imageWidth,
      imageHeight: ext.imageHeight,
      source: s.source,
    }
  } else {
    const imageWidth = num(s.imagewidth, 0)
    const tw = num(s.tilewidth, tileWidth)
    const th = num(s.tileheight, tileHeight)
    const spacing = num(s.spacing, 0)
    const columns = num(s.columns, tw + spacing > 0 ? Math.floor((imageWidth - num(s.margin, 0) + spacing) / (tw + spacing)) : 0)
    tileset = {
      firstgid: num(s.firstgid, 1),
      name: String(s.name ?? 'tiles'),
      tileWidth: tw,
      tileHeight: th,
      columns,
      tileCount: num(s.tilecount, columns * Math.max(1, Math.floor(num(s.imageheight, tileHeight) / (th + spacing))) || columns || 0),
      margin: num(s.margin, 0),
      spacing,
      image: typeof s.image === 'string' ? s.image : undefined,
      imageWidth,
      imageHeight: num(s.imageheight, 0),
    }
  }
  const animations: Record<number, TileAnimation> = {}
  if (Array.isArray(s.tiles)) {
    for (const t of s.tiles) {
      if (!isObj(t) || !Array.isArray(t.animation)) continue
      const frames: number[] = []
      const durations: number[] = []
      for (const f of t.animation) {
        if (!isObj(f)) continue
        frames.push(num(f.tileid, 0))
        durations.push(num(f.duration, 100))
      }
      if (frames.length > 0) animations[num(t.id, -1)] = { frames, durations, totalMs: durations.reduce((a, b) => a + b, 0) }
    }
  }
  return { width, height, tileWidth, tileHeight, layers, tilesets: [tileset], animations }
}

function num(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

export function gidOf(cell: number): number {
  return cell & GID_MASK
}

export function flipsOf(cell: number): { h: boolean; v: boolean; d: boolean } {
  return { h: (cell & FLIP_H) !== 0, v: (cell & FLIP_V) !== 0, d: (cell & FLIP_D) !== 0 }
}

/** 图集 gid 范围 [firstgid, firstgid + tileCount − 1] */
export function gidRange(map: TiledMap): [number, number] {
  const ts = map.tilesets[0]!
  return [ts.firstgid, ts.firstgid + Math.max(ts.tileCount, 1) - 1]
}

export interface SolidOptions {
  /** 参与的图层名（默认全部） */
  layers?: string[]
  /** 判定（默认：非空即实心） */
  test?: (cell: number, gid: number, layer: TiledLayer) => boolean
}

/** 实心格：选中图层按位 OR */
/** 单个格子值（含翻转位）是否实心：默认非空即实心；可用与 solidGrid 相同的 test（layer 可选） */
export function isSolidTile(cell: number, opts: { test?: (cell: number, gid: number, layer?: TiledLayer) => boolean; layer?: TiledLayer } = {}): boolean {
  const gid = gidOf(cell)
  return opts.test ? opts.test(cell, gid, opts.layer) : gid !== 0
}

export function solidGrid(map: TiledMap, opts: SolidOptions = {}): boolean[] {
  const grid = new Array<boolean>(map.width * map.height).fill(false)
  for (const layer of map.layers) {
    if (!layer.visible) continue
    if (opts.layers && !opts.layers.includes(layer.name)) continue
    for (let i = 0; i < grid.length; i++) {
      const cell = layer.cells[i] ?? 0
      const gid = gidOf(cell)
      if (opts.test ? opts.test(cell, gid, layer) : gid !== 0) grid[i] = true
    }
  }
  return grid
}

/** 贪心合并：行内连段 → 与上一行同列区间的段纵向合并。返回以中心表示的矩形（世界坐标，原点 = 地图左上） */
export function mergeSolidRects(grid: readonly boolean[], width: number, height: number, tileWidth: number, tileHeight: number): Rect[] {
  interface Run {
    r0: number
    row: number
    c0: number
    c1: number
  }
  const open: Run[] = []
  const flush = (run: Run): void => {
    const prev = open.find((r) => r.row === run.row - 1 && r.c0 === run.c0 && r.c1 === run.c1)
    if (prev) prev.row = run.row
    else open.push({ ...run })
  }
  for (let row = 0; row < height; row++) {
    let c0 = -1
    for (let col = 0; col <= width; col++) {
      const solid = col < width && grid[row * width + col] === true
      if (solid && c0 < 0) c0 = col
      else if (!solid && c0 >= 0) {
        flush({ r0: row, row, c0, c1: col })
        c0 = -1
      }
    }
  }
  return open.map((run) => {
    const w = (run.c1 - run.c0) * tileWidth
    const h = (run.row - run.r0 + 1) * tileHeight
    return rectFromCenter(run.c0 * tileWidth + w / 2, run.r0 * tileHeight + h / 2, w, h)
  })
}

export interface ColliderSpec extends Rect {
  layer: number
  mask: number
}

/** 地图 → 静态碰撞矩形规格（中心坐标 + 层掩码），直接喂给 world.spawnFrom('tile', { Position, Collider }) */
export function buildTileColliders(map: TiledMap, opts: SolidOptions & { layer?: number; mask?: number } = {}): ColliderSpec[] {
  const layer = opts.layer ?? 1
  const mask = opts.mask ?? 0xffffffff
  return mergeSolidRects(solidGrid(map, opts), map.width, map.height, map.tileWidth, map.tileHeight).map((r) => ({ ...r, layer, mask }))
}

/** 动画帧：给定动画与毫秒时间 → 当前本地 tile id（循环） */
export function tileAnimationFrame(anim: TileAnimation, timeMs: number): number {
  const t = ((timeMs % anim.totalMs) + anim.totalMs) % anim.totalMs
  let acc = 0
  for (let i = 0; i < anim.frames.length; i++) {
    acc += anim.durations[i]!
    if (t < acc) return anim.frames[i]!
  }
  return anim.frames[anim.frames.length - 1]!
}

/** 本地 tile id 在图集里的源矩形（margin + spacing） */
export function tileSourceRect(ts: TiledTileset, localId: number): Rect {
  const cols = ts.columns > 0 ? ts.columns : 1
  const col = ((localId % cols) + cols) % cols
  const row = Math.floor(localId / cols)
  return { x: ts.margin + col * (ts.tileWidth + ts.spacing), y: ts.margin + row * (ts.tileHeight + ts.spacing), w: ts.tileWidth, h: ts.tileHeight }
}

export interface TileRange {
  c0: number
  c1: number
  r0: number
  r1: number
}

/** 可见范围（含 margin 格）；c1 / r1 为 exclusive */
export function tileRangeOf(map: TiledMap, view: Rect, margin = 1): TileRange {
  const c0 = Math.max(0, Math.floor(view.x / map.tileWidth) - margin)
  const r0 = Math.max(0, Math.floor(view.y / map.tileHeight) - margin)
  const c1 = Math.min(map.width, Math.ceil((view.x + view.w) / map.tileWidth) + margin)
  const r1 = Math.min(map.height, Math.ceil((view.y + view.h) / map.tileHeight) + margin)
  return { c0, c1, r0, r1 }
}
