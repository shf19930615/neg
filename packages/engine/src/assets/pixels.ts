import { createPixels, type PixelBuffer } from './assets'
import { probeImage } from './imageprobe'

/**
 * 外部源图 → 合格资产的像素整理（纯函数，L0）：缩放（区域平均）、减色（中位切分）、抠底色、裁留白。
 * 人画的 / 生图模型出的原图走 `generator: file` 时由这些函数加工，再过与生成资产相同的探针与预算。
 */

/** 区域平均缩放（alpha 加权：透明像素的黑色不渗入边缘）。整数放大等价于最近邻；不保比例（比例是交付合同的一部分） */
export function scalePixels(src: PixelBuffer, w: number, h: number): PixelBuffer {
  if (!(w > 0 && h > 0) || !Number.isInteger(w) || !Number.isInteger(h)) throw new Error(`scalePixels: bad size ${w}x${h}`)
  if (src.w === w && src.h === h) return { w, h, data: new Uint8ClampedArray(src.data) }
  const out = createPixels(w, h)
  const sx = src.w / w
  const sy = src.h / h
  for (let y = 0; y < h; y++) {
    const y0 = Math.min(src.h - 1, Math.floor(y * sy))
    const y1 = Math.max(y0 + 1, Math.min(src.h, Math.ceil((y + 1) * sy)))
    for (let x = 0; x < w; x++) {
      const x0 = Math.min(src.w - 1, Math.floor(x * sx))
      const x1 = Math.max(x0 + 1, Math.min(src.w, Math.ceil((x + 1) * sx)))
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      let n = 0
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const o = (yy * src.w + xx) * 4
          const al = src.data[o + 3]!
          r += src.data[o]! * al
          g += src.data[o + 1]! * al
          b += src.data[o + 2]! * al
          a += al
          n++
        }
      }
      const d = (y * w + x) * 4
      const k = a > 0 ? 1 / a : 0
      out.data[d] = r * k
      out.data[d + 1] = g * k
      out.data[d + 2] = b * k
      out.data[d + 3] = a / n
    }
  }
  return out
}

export interface QuantizeResult {
  buf: PixelBuffer
  /** 实际用到的颜色（≤ 请求的数；按首次出现顺序） */
  palette: number[]
}

interface Box {
  entries: Array<{ rgb: number; count: number }>
  /** 最宽的通道与范围：-1 = 只剩一种颜色，不能再切 */
  channel: -1 | 0 | 1 | 2
  range: number
}

function makeBox(entries: Array<{ rgb: number; count: number }>): Box {
  let rMin = 255
  let rMax = 0
  let gMin = 255
  let gMax = 0
  let bMin = 255
  let bMax = 0
  for (const e of entries) {
    const r = (e.rgb >> 16) & 0xff
    const g = (e.rgb >> 8) & 0xff
    const b = e.rgb & 0xff
    if (r < rMin) rMin = r
    if (r > rMax) rMax = r
    if (g < gMin) gMin = g
    if (g > gMax) gMax = g
    if (b < bMin) bMin = b
    if (b > bMax) bMax = b
  }
  const ranges = [rMax - rMin, gMax - gMin, bMax - bMin]
  let channel: -1 | 0 | 1 | 2 = -1
  let range = 0
  for (const c of [0, 1, 2] as const) {
    if (ranges[c]! > range) {
      range = ranges[c]!
      channel = c
    }
  }
  return { entries, channel, range }
}

/** 中位切分减色（只看 alpha ≥ 128 的像素；透明保持透明；像素风不做抖动 —— 平色才好读） */
export function quantizePalette(src: PixelBuffer, colors: number): QuantizeResult {
  if (!(Number.isInteger(colors) && colors >= 1)) throw new Error(`quantizePalette: colors must be an integer ≥ 1, got ${colors}`)
  const hist = new Map<number, number>()
  for (let i = 0; i < src.w * src.h; i++) {
    const o = i * 4
    if (src.data[o + 3]! < 128) continue
    const rgb = ((src.data[o]! << 16) | (src.data[o + 1]! << 8) | src.data[o + 2]!) >>> 0
    hist.set(rgb, (hist.get(rgb) ?? 0) + 1)
  }
  const entries = [...hist.entries()].map(([rgb, count]) => ({ rgb, count }))
  let boxes: Box[] = entries.length ? [makeBox(entries)] : []
  while (boxes.length < colors) {
    let pick = -1
    for (let i = 0; i < boxes.length; i++) {
      if (boxes[i]!.channel < 0) continue
      if (pick < 0 || boxes[i]!.range > boxes[pick]!.range) pick = i
    }
    if (pick < 0) break
    const box = boxes[pick]!
    const shift = 16 - 8 * box.channel
    const sorted = box.entries.slice().sort((a, b) => ((a.rgb >> shift) & 0xff) - ((b.rgb >> shift) & 0xff))
    const total = sorted.reduce((s, e) => s + e.count, 0)
    let acc = 0
    let cut = 0
    while (cut < sorted.length - 1 && acc * 2 < total) acc += sorted[cut++]!.count
    if (cut === 0) cut = 1
    boxes = [...boxes.filter((_, i) => i !== pick), makeBox(sorted.slice(0, cut)), makeBox(sorted.slice(cut))]
  }
  const palette: number[] = []
  for (const box of boxes) {
    let r = 0
    let g = 0
    let b = 0
    let n = 0
    for (const e of box.entries) {
      r += ((e.rgb >> 16) & 0xff) * e.count
      g += ((e.rgb >> 8) & 0xff) * e.count
      b += (e.rgb & 0xff) * e.count
      n += e.count
    }
    palette.push(n ? ((Math.round(r / n) << 16) | (Math.round(g / n) << 8) | Math.round(b / n)) >>> 0 : 0)
  }
  const buf = createPixels(src.w, src.h)
  for (let i = 0; i < src.w * src.h; i++) {
    const o = i * 4
    const a = src.data[o + 3]!
    if (a < 128) continue // 透明：保持（rgb 清零，避免脏边）
    const r = src.data[o]!
    const g = src.data[o + 1]!
    const b = src.data[o + 2]!
    let best = 0
    let bestD = Infinity
    for (let p = 0; p < palette.length; p++) {
      const dr = r - ((palette[p]! >> 16) & 0xff)
      const dg = g - ((palette[p]! >> 8) & 0xff)
      const db = b - (palette[p]! & 0xff)
      const d = dr * dr + dg * dg + db * db
      if (d < bestD) {
        bestD = d
        best = p
      }
    }
    const c = palette[best]!
    buf.data[o] = (c >> 16) & 0xff
    buf.data[o + 1] = (c >> 8) & 0xff
    buf.data[o + 2] = c & 0xff
    buf.data[o + 3] = a
  }
  return { buf, palette }
}

/** 抠底色：与 color 各通道差 ≤ tolerance 的像素变透明（生图模型常给纯色背景） */
export function keyColor(buf: PixelBuffer, color: number, tolerance = 0): PixelBuffer {
  if (!(tolerance >= 0)) throw new Error('keyColor: tolerance must be ≥ 0')
  const out = createPixels(buf.w, buf.h)
  const tr = (color >> 16) & 0xff
  const tg = (color >> 8) & 0xff
  const tb = color & 0xff
  for (let i = 0; i < buf.w * buf.h; i++) {
    const o = i * 4
    const r = buf.data[o]!
    const g = buf.data[o + 1]!
    const b = buf.data[o + 2]!
    const keyed = Math.max(Math.abs(r - tr), Math.abs(g - tg), Math.abs(b - tb)) <= tolerance
    if (keyed) continue
    out.data[o] = r
    out.data[o + 1] = g
    out.data[o + 2] = b
    out.data[o + 3] = buf.data[o + 3]!
  }
  return out
}

export interface TrimResult {
  buf: PixelBuffer
  /** 裁掉的上 / 左留白（像素）—— 锚点换算用 */
  x: number
  y: number
  w: number
  h: number
}

/** 裁到不透明像素（alpha ≥ 128）的包围盒；全透明 → 抛错 */
export function trimPixels(buf: PixelBuffer): TrimResult {
  const bbox = probeImage(buf).bbox
  if (!bbox) throw new Error('trimPixels: 全透明，没有可裁剪的内容')
  const out = createPixels(bbox.w, bbox.h)
  for (let y = 0; y < bbox.h; y++) {
    const src = ((bbox.y + y) * buf.w + bbox.x) * 4
    out.data.set(buf.data.subarray(src, src + bbox.w * 4), y * bbox.w * 4)
  }
  return { buf: out, x: bbox.x, y: bbox.y, w: bbox.w, h: bbox.h }
}
