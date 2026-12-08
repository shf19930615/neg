import { createPixels, setPixel, type PixelBuffer } from './assets'
import type { Rect } from '../core/math'

/**
 * 图像探针 / 预算 / 联系表 / 延续比对（ege pixel-asset-forge 的探针层，移植到 L0）。
 * 原则：探针先于目检 —— 预算不过就别看图；过了再生成联系表给 AI 用眼睛检查形态 / 帧序 / 脏边。
 */

export interface ImageProbe {
  w: number
  h: number
  /** 透明像素（alpha < 128）占比 */
  alphaRatio: number
  /** 不同 RGBA 值的个数 */
  paletteSize: number
  /** 给了 frameW 且整除：相邻帧的差异像素比例（"帧帧有别，不是复制帧"） */
  frameDiffs: number[]
  /** 不透明像素的包围盒（全透明 = null）：看留白 / 脏边 */
  bbox: Rect | null
}

export function probeImage(buf: PixelBuffer, opts: { frameW?: number } = {}): ImageProbe {
  const { w, h, data } = buf
  let transparent = 0
  let minX = w
  let minY = h
  let maxX = -1
  let maxY = -1
  const palette = new Set<number>()
  for (let i = 0; i < w * h; i++) {
    const o = i * 4
    const a = data[o + 3]!
    if (a < 128) transparent++
    else {
      const x = i % w
      const y = (i / w) | 0
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
    palette.add((((data[o]! << 24) | (data[o + 1]! << 16) | (data[o + 2]! << 8) | a) >>> 0))
  }
  const frameDiffs: number[] = []
  const fw = opts.frameW
  if (fw !== undefined && fw > 0 && w % fw === 0 && w > fw) {
    const frames = w / fw
    for (let f = 0; f < frames - 1; f++) {
      let diff = 0
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < fw; x++) {
          const o1 = (y * w + f * fw + x) * 4
          const o2 = o1 + fw * 4
          if (data[o1] !== data[o2] || data[o1 + 1] !== data[o2 + 1] || data[o1 + 2] !== data[o2 + 2] || data[o1 + 3] !== data[o2 + 3]) diff++
        }
      }
      frameDiffs.push(diff / (fw * h))
    }
  }
  return {
    w,
    h,
    alphaRatio: transparent / (w * h),
    paletteSize: palette.size,
    frameDiffs,
    bbox: maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
  }
}

export interface ImageBudget {
  /** 透明占比下限（默认 0.1）：几乎铺满 = 画错或是瓦片 / 背景 —— 铺满型请显式写 0 */
  alphaMin?: number
  /** 透明占比上限（默认 0.9）：几乎没有内容 */
  alphaMax?: number
  /** 颜色数上限（默认 32：像素风调色板） */
  paletteMax?: number
  /** 多帧时相邻帧最小差异比例（默认只要不同） */
  frameDiffMin?: number
  /** PNG 字节数上限 */
  maxBytes?: number
}

/** 预算检查：返回问题列表（空 = 通过）。阈值来自 ege pixel-asset-forge 的验收表 */
export function checkImageBudget(p: ImageProbe, budget: ImageBudget = {}, bytes?: number): string[] {
  const issues: string[] = []
  const alphaMin = budget.alphaMin ?? 0.1
  const alphaMax = budget.alphaMax ?? 0.9
  const paletteMax = budget.paletteMax ?? 32
  const frameDiffMin = budget.frameDiffMin ?? 1e-6
  if (p.alphaRatio < alphaMin) issues.push(`alphaRatio ${p.alphaRatio.toFixed(3)} < ${alphaMin}（几乎铺满：瓦片 / 背景请声明 budget.alphaMin: 0）`)
  if (p.alphaRatio > alphaMax) issues.push(`alphaRatio ${p.alphaRatio.toFixed(3)} > ${alphaMax}（几乎全透明）`)
  if (p.paletteSize > paletteMax) issues.push(`paletteSize ${p.paletteSize} > ${paletteMax}`)
  p.frameDiffs.forEach((d, i) => {
    if (d < frameDiffMin) issues.push(`frameDiffs[${i}] ${d.toFixed(4)} < ${frameDiffMin}（第 ${i} 与 ${i + 1} 帧相同）`)
  })
  if (budget.maxBytes !== undefined && bytes !== undefined && bytes > budget.maxBytes) issues.push(`png ${bytes} B > maxBytes ${budget.maxBytes}`)
  return issues
}

// 3×5 数字字模（联系表的帧序号）
const DIGITS: Record<string, number[]> = {
  '0': [0b111, 0b101, 0b101, 0b101, 0b111],
  '1': [0b010, 0b110, 0b010, 0b010, 0b111],
  '2': [0b111, 0b001, 0b111, 0b100, 0b111],
  '3': [0b111, 0b001, 0b111, 0b001, 0b111],
  '4': [0b101, 0b101, 0b111, 0b001, 0b001],
  '5': [0b111, 0b100, 0b111, 0b001, 0b111],
  '6': [0b111, 0b100, 0b111, 0b101, 0b111],
  '7': [0b111, 0b001, 0b010, 0b010, 0b010],
  '8': [0b111, 0b101, 0b111, 0b101, 0b111],
  '9': [0b111, 0b101, 0b111, 0b001, 0b111],
}

/**
 * 联系表拼版：棋盘衬底（透明可视）+ 最近邻放大 + 分隔线 + 序号；输出 ≤ 1100px：放不下先自动降放大倍数，
 * 倍数降到 1 还放不下（大背景 / 整张 UI 卡）就按比例最近邻缩小 —— 不再抛错（cube-hop 的 1000×1600 面板曾让整份 forge 失败）。
 * 给 AI 的"眼睛"用：Read 这张图检查形态走形 / 帧序连贯 / 脏边 / 风格一致。
 */
export function contactSheet(bufs: ReadonlyArray<PixelBuffer>, opts: { scale?: number; cols?: number; labels?: boolean } = {}): PixelBuffer {
  if (bufs.length === 0) throw new Error('contactSheet: no images')
  let scale = Math.max(1, Math.round(opts.scale ?? 4))
  const cols = Math.max(1, Math.min(bufs.length, opts.cols ?? 5))
  const labels = opts.labels ?? true
  let maxW = 0
  let maxH = 0
  for (const b of bufs) {
    if (b.w > maxW) maxW = b.w
    if (b.h > maxH) maxH = b.h
  }
  const labelH = labels ? 10 : 0
  const pad = 2
  const line = 1
  const rows = Math.ceil(bufs.length / cols)
  const fits = (k: number): boolean => cols * (Math.floor(maxW * k) + line) + pad * 2 - line <= 1100 && rows * (Math.floor(maxH * k) + labelH + line) + pad * 2 - line <= 1100
  while (scale > 1 && !fits(scale)) scale--
  // 倍数 1 还放不下：按比例缩小（最近邻），保证输出 ≤ 1100
  // 每格能占的宽 / 高（含分隔线 / 序号带），再反推缩放系数
  const colBudget = Math.floor((1100 - pad * 2 + line) / cols)
  const rowBudget = Math.floor((1100 - pad * 2 + line) / rows)
  const down = fits(scale) ? 1 : Math.min((colBudget - line + 0.999) / (maxW * scale), (rowBudget - labelH - line + 0.999) / (maxH * scale))
  const k = scale * down
  const cellW = Math.floor(maxW * k) + line
  const cellH = Math.floor(maxH * k) + labelH + line
  const W = cols * cellW + pad * 2 - line
  const H = rows * cellH + pad * 2 - line
  const out = createPixels(W, H)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const c = ((x >> 3) + (y >> 3)) & 1 ? 200 : 160
      setPixel(out, x, y, (c << 16) | (c << 8) | c)
    }
  }
  bufs.forEach((img, idx) => {
    const ox = pad + (idx % cols) * cellW
    const oy = pad + ((idx / cols) | 0) * cellH
    for (let y = 0; y < Math.floor(img.h * k); y++) {
      for (let x = 0; x < Math.floor(img.w * k); x++) {
        const sx = Math.min(img.w - 1, (x / k) | 0)
        const sy = Math.min(img.h - 1, (y / k) | 0)
        const o = (sy * img.w + sx) * 4
        if (img.data[o + 3]! >= 128) setPixel(out, ox + x, oy + y, ((img.data[o]! << 16) | (img.data[o + 1]! << 8) | img.data[o + 2]!) >>> 0)
      }
    }
    for (let x = 0; x < cellW - line; x++) setPixel(out, ox + x, oy + cellH - 1, 0x3c3c3c)
    if (labels) {
      // 序号画在图像下方的专属带里（不压在像素上：16×16 的精灵放大后也就 128px，压在左上角会盖住大半个精灵）
      const s = String(idx)
      const ly = oy + Math.floor(maxH * k) + 1
      for (let ci = 0; ci < s.length; ci++) {
        const glyph = DIGITS[s[ci]!]
        if (!glyph) continue
        for (let gy = 0; gy < 5; gy++) {
          for (let gx = 0; gx < 3; gx++) {
            if (glyph[gy]! & (1 << (2 - gx))) {
              for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) setPixel(out, ox + 2 + ci * 8 + gx * 2 + dx, ly + gy * 2 + dy, 0x141414)
            }
          }
        }
      }
    }
  })
  return out
}

/** 延续比对：旧 / 新精灵表的前 frames 帧逐像素比较（给已有角色追加动作时，旧帧必须逐像素不变） */
export function sheetDiff(a: PixelBuffer, b: PixelBuffer, opts: { frameW: number; frames: number }): { perFrame: number[]; allIdentical: boolean } {
  if (a.h !== b.h) throw new Error(`sheetDiff: 高度不一致 ${a.h} vs ${b.h}`)
  if (!(opts.frameW > 0) || !(opts.frames > 0)) throw new Error('sheetDiff: frameW / frames must be > 0')
  if (b.w < opts.frames * opts.frameW) throw new Error(`sheetDiff: 新图集宽 ${b.w} 不足 ${opts.frames} 帧 × ${opts.frameW}`)
  const perFrame: number[] = []
  for (let f = 0; f < opts.frames; f++) {
    let diff = 0
    for (let y = 0; y < a.h; y++) {
      for (let x = 0; x < opts.frameW; x++) {
        const oa = (y * a.w + f * opts.frameW + x) * 4
        const ob = (y * b.w + f * opts.frameW + x) * 4
        if (a.data[oa] !== b.data[ob] || a.data[oa + 1] !== b.data[ob + 1] || a.data[oa + 2] !== b.data[ob + 2] || a.data[oa + 3] !== b.data[ob + 3]) diff++
      }
    }
    perFrame.push(diff / (opts.frameW * a.h))
  }
  return { perFrame, allIdentical: perFrame.every((r) => r === 0) }
}
