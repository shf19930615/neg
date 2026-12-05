import { createPixels, fillPixels, setPixel, type PixelBuffer } from './assets'

/**
 * 波形图（上 2/3：每列取窗口 min/max）+ 频谱（下 1/3：2048 点朴素 DFT → 64 个对数频带）。
 * 给 AI 的"耳朵"用：Read 这张图检查爆音（平顶）/ 突兀断点（纵向突变线）/ 频谱空洞。
 * 默认 1024×640，上限 1100px。
 */
export function waveformImage(samples: ArrayLike<number>, opts: { width?: number; height?: number } = {}): PixelBuffer {
  const W = opts.width ?? 1024
  const H = opts.height ?? 640
  if (W > 1100 || H > 1100) throw new Error(`waveformImage: ${W}x${H} 超 1100px`)
  const n = samples.length
  if (n === 0) throw new Error('waveformImage: no samples')
  const out = createPixels(W, H)
  fillPixels(out, 0xffffff)
  const vline = (x: number, y0: number, y1: number, color: number): void => {
    for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) setPixel(out, x, y, color)
  }
  const waveH = Math.floor((H * 2) / 3)
  const mid = waveH >> 1
  for (let x = 0; x < W; x++) {
    const i0 = Math.floor((x / W) * n)
    const i1 = Math.max(i0 + 1, Math.floor(((x + 1) / W) * n))
    let mn = 1
    let mx = -1
    for (let i = i0; i < i1; i++) {
      const s = samples[i]!
      if (s < mn) mn = s
      if (s > mx) mx = s
    }
    // 从中线向上下填到窗口的 max / min：短音效每列只有几个样本，方波平台若只画 min→max 会是空心轮廓
    vline(x, mid - Math.round(mx * (mid - 2)), mid, 0x1e3278)
    vline(x, mid, mid - Math.round(mn * (mid - 2)), 0x1e3278)
  }
  const N = Math.min(2048, n)
  const BANDS = 64
  const mags = new Float64Array(BANDS)
  for (let b = 0; b < BANDS; b++) {
    const k = Math.max(1, Math.round(Math.pow(N / 2, b / BANDS)))
    let re = 0
    let im = 0
    for (let i = 0; i < N; i++) {
      const a = (2 * Math.PI * k * i) / N
      re += samples[i]! * Math.cos(a)
      im -= samples[i]! * Math.sin(a)
    }
    mags[b] = Math.hypot(re, im) / N
  }
  let maxMag = 1e-6
  for (let b = 0; b < BANDS; b++) if (mags[b]! > maxMag) maxMag = mags[b]!
  const specTop = waveH + 8
  const specH = H - specTop - 4
  const bw = W / BANDS
  for (let b = 0; b < BANDS; b++) {
    const h = Math.round((mags[b]! / maxMag) * (specH - 4))
    for (let x = Math.floor(b * bw); x < Math.floor((b + 1) * bw) - 1; x++) vline(x, specTop + specH - h, specTop + specH, 0x1e6e32)
  }
  return out
}
