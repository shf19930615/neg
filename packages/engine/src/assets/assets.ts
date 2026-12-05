import { rectsOverlap, type Rect } from '../core/math'
import type { Rng } from '../core/rng'

/**
 * 资产（L0 纯逻辑，无 DOM）：清单校验、像素缓冲（占位符 / 图集切片 / 打包）、音频合成与分析（WAV 编码）、存储包装。
 * 真正的图片 / 音频解码属于平台层；这里只保证"同 seed 同结果"的数据管线可以被无头测试。
 */

// ---------- 清单 ----------

export interface AssetEntry {
  key: string
  file: string
  bytes?: number
}

export interface AssetManifest {
  version: number
  images: AssetEntry[]
  audio: AssetEntry[]
}

export type ManifestIssueKind = 'bad-version' | 'bad-key' | 'duplicate-key' | 'unknown-ext' | 'missing-file' | 'bad-bytes'

export interface ManifestIssue {
  kind: ManifestIssueKind
  key: string
  message: string
}

const KEY_RE = /^[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*)*$/
const IMAGE_EXTS = ['.png']
const AUDIO_EXTS = ['.wav', '.ogg', '.mp3']

/** 校验清单：版本、键命名（小写 + `/`）、跨列表重复、扩展名（图片 png / 音频 wav·ogg·mp3）、文件是否存在（给了 files 时）、bytes */
export function validateManifest(input: unknown, opts: { files?: readonly string[] } = {}): ManifestIssue[] {
  if (typeof input !== 'object' || input === null) throw new Error('manifest must be an object')
  const m = input as Partial<AssetManifest>
  const issues: ManifestIssue[] = []
  const push = (kind: ManifestIssueKind, key: string, message: string): void => {
    issues.push({ kind, key, message })
  }
  if (!Number.isInteger(m.version) || (m.version as number) < 1) push('bad-version', '', `version 必须是 ≥ 1 的整数，得到 ${String(m.version)}`)
  const seen = new Map<string, string>()
  const check = (list: unknown, label: 'images' | 'audio'): void => {
    if (!Array.isArray(list)) {
      push('bad-version', '', `${label} 必须是数组`)
      return
    }
    const exts = label === 'images' ? IMAGE_EXTS : AUDIO_EXTS
    for (const raw of list as AssetEntry[]) {
      const key = typeof raw?.key === 'string' ? raw.key : ''
      if (!KEY_RE.test(key)) push('bad-key', key, `${label} 条目的 key 非法（需小写字母/数字/_/-，可用 / 分组）：${JSON.stringify(raw?.key)}`)
      if (seen.has(key)) push('duplicate-key', key, `key 重复：${key}（${seen.get(key)} 与 ${label}）`)
      else if (key) seen.set(key, label)
      const file = typeof raw?.file === 'string' ? raw.file : ''
      const dot = file.lastIndexOf('.')
      const ext = dot >= 0 ? file.slice(dot).toLowerCase() : ''
      if (!exts.includes(ext)) push('unknown-ext', key, `${label} 条目 ${key} 的扩展名 ${ext || '(无)'} 不支持（${exts.join('/')}）`)
      if (opts.files && !opts.files.includes(file)) push('missing-file', key, `${label} 条目 ${key} 的文件不存在：${file}`)
      if (raw?.bytes !== undefined && (!Number.isInteger(raw.bytes) || raw.bytes < 0)) push('bad-bytes', key, `${label} 条目 ${key} 的 bytes 非法：${String(raw?.bytes)}`)
    }
  }
  check(m.images, 'images')
  check(m.audio, 'audio')
  return issues
}

// ---------- 像素 ----------

/** RGBA 8 位，行优先（与 canvas ImageData 同构） */
export interface PixelBuffer {
  readonly w: number
  readonly h: number
  readonly data: Uint8ClampedArray
}

export function createPixels(w: number, h: number, fill?: number): PixelBuffer {
  if (!(w > 0 && h > 0)) throw new Error(`bad pixel size ${w}x${h}`)
  const buf = { w, h, data: new Uint8ClampedArray(w * h * 4) }
  if (fill !== undefined) fillPixels(buf, fill)
  return buf
}

export function fillPixels(buf: PixelBuffer, color: number): void {
  const [r, g, b] = rgb(color)
  for (let i = 0; i < buf.data.length; i += 4) {
    buf.data[i] = r
    buf.data[i + 1] = g
    buf.data[i + 2] = b
    buf.data[i + 3] = 255
  }
}

export function getPixel(buf: PixelBuffer, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= buf.w || y >= buf.h) return 0
  const i = (y * buf.w + x) * 4
  return ((buf.data[i]! << 16) | (buf.data[i + 1]! << 8) | buf.data[i + 2]!) >>> 0
}

/** alpha 0..255（默认不透明） */
export function setPixel(buf: PixelBuffer, x: number, y: number, color: number, alpha = 255): void {
  if (x < 0 || y < 0 || x >= buf.w || y >= buf.h) return
  const i = (y * buf.w + x) * 4
  const [r, g, b] = rgb(color)
  buf.data[i] = r
  buf.data[i + 1] = g
  buf.data[i + 2] = b
  buf.data[i + 3] = alpha
}

export function getAlpha(buf: PixelBuffer, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= buf.w || y >= buf.h) return 0
  return buf.data[(y * buf.w + x) * 4 + 3]!
}

/** FNV-1a 32 位 → 8 位十六进制（同像素同哈希，与平台无关） */
export function hashPixels(buf: PixelBuffer): string {
  return hashBytes(buf.data)
}

/** FNV-1a 32 位 → 8 位十六进制（任意字节：文件清单的哈希用） */
export function hashBytes(bytes: ArrayLike<number>): string {
  let h = 0x811c9dc5
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i]!
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

export function pixelsEqual(a: PixelBuffer, b: PixelBuffer): boolean {
  if (a.w !== b.w || a.h !== b.h || a.data.length !== b.data.length) return false
  for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) return false
  return true
}

/** 码元序比较（不用 localeCompare：跨运行时排序必须一致） */
function cmpKey(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function rgb(color: number): [number, number, number] {
  return [(color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff]
}

// ---------- 占位符 ----------

export type PlaceholderKind = 'checker' | 'noise' | 'sprite'

export interface PlaceholderSpec {
  w: number
  h: number
  kind: PlaceholderKind
  /** checker：两色交替；noise：随机二选一；sprite：[主体色, 边框色]，外部透明 */
  colors: [number, number]
  /** checker 格子边长（默认 8） */
  cell?: number
}

/** 程序化占位图：只经 rng 取随机 → 同 seed 同哈希 */
export function makePlaceholder(spec: PlaceholderSpec, rng: Rng): PixelBuffer {
  const buf = createPixels(spec.w, spec.h)
  const [c0, c1] = spec.colors
  if (spec.kind === 'checker') {
    const cell = spec.cell ?? 8
    for (let y = 0; y < spec.h; y++) {
      for (let x = 0; x < spec.w; x++) setPixel(buf, x, y, (((x / cell) | 0) + ((y / cell) | 0)) & 1 ? c1 : c0)
    }
  } else if (spec.kind === 'noise') {
    for (let y = 0; y < spec.h; y++) for (let x = 0; x < spec.w; x++) setPixel(buf, x, y, rng.chance(0.5) ? c0 : c1)
  } else {
    const cx = (spec.w - 1) / 2
    const cy = (spec.h - 1) / 2
    const rx = spec.w / 2
    const ry = spec.h / 2
    for (let y = 0; y < spec.h; y++) {
      for (let x = 0; x < spec.w; x++) {
        const d = Math.hypot((x - cx) / rx, (y - cy) / ry)
        if (d <= 0.78) setPixel(buf, x, y, c0)
        else if (d <= 1) setPixel(buf, x, y, c1)
        // 其余保持透明（alpha 0）
      }
    }
  }
  return buf
}

// ---------- 图集 ----------

/** 把规则网格的精灵表切成帧：margin 为四周留白，spacing 为帧间距 */
export function sliceSheet(sheet: PixelBuffer, frameW: number, frameH: number, opts: { margin?: number; spacing?: number } = {}): PixelBuffer[] {
  const margin = opts.margin ?? 0
  const spacing = opts.spacing ?? 0
  if (!(frameW > 0 && frameH > 0)) throw new Error('bad frame size')
  const cols = Math.floor((sheet.w - margin * 2 + spacing) / (frameW + spacing))
  const rows = Math.floor((sheet.h - margin * 2 + spacing) / (frameH + spacing))
  const out: PixelBuffer[] = []
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const frame = createPixels(frameW, frameH)
      const x0 = margin + c * (frameW + spacing)
      const y0 = margin + r * (frameH + spacing)
      for (let y = 0; y < frameH; y++) {
        for (let x = 0; x < frameW; x++) {
          const si = ((y0 + y) * sheet.w + (x0 + x)) * 4
          const di = (y * frameW + x) * 4
          for (let k = 0; k < 4; k++) frame.data[di + k] = sheet.data[si + k]!
        }
      }
      out.push(frame)
    }
  }
  return out
}

export interface AtlasItem {
  key: string
  w: number
  h: number
}

export interface AtlasRect extends AtlasItem {
  x: number
  y: number
}

export interface Atlas {
  w: number
  h: number
  rects: AtlasRect[]
  /** 放不下的 key */
  overflow: string[]
}

/** 货架打包（按高度降序、同高按 key 稳定）：返回实际占用尺寸与每项左上角 */
export function packAtlas(items: ReadonlyArray<AtlasItem>, opts: { maxW?: number; maxH?: number; padding?: number } = {}): Atlas {
  const maxW = opts.maxW ?? 256
  const maxH = opts.maxH ?? 256
  const pad = opts.padding ?? 1
  const sorted = items.map((it, i) => ({ it, i })).filter((e) => e.it.w > 0 && e.it.h > 0).sort((a, b) => b.it.h - a.it.h || cmpKey(a.it.key, b.it.key) || a.i - b.i)
  const rects: AtlasRect[] = []
  const overflow: string[] = []
  let x = 0
  let y = 0
  let shelfH = 0
  let usedW = 0
  for (const { it } of sorted) {
    if (it.w + pad * 2 > maxW || it.h + pad * 2 > maxH) {
      overflow.push(it.key)
      continue
    }
    if (x + it.w + pad > maxW) {
      x = 0
      y += shelfH + pad
      shelfH = 0
    }
    if (y + it.h + pad > maxH) {
      overflow.push(it.key)
      continue
    }
    const rx = x + pad
    const ry = y + pad
    rects.push({ ...it, x: rx, y: ry })
    x = rx + it.w
    shelfH = Math.max(shelfH, it.h + pad)
    usedW = Math.max(usedW, x)
  }
  const sortedRects = rects.slice().sort((a, b) => cmpKey(a.key, b.key))
  return { w: usedW, h: rects.length ? y + shelfH : 0, rects: sortedRects, overflow }
}

/** 相互重叠的矩形对（key 对）——空数组 = 图集合法 */
export function atlasOverlaps(rects: ReadonlyArray<AtlasRect>): Array<[string, string]> {
  const out: Array<[string, string]> = []
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i]!
      const b = rects[j]!
      if (rectsOverlap(a as Rect, b as Rect)) out.push([a.key, b.key])
    }
  }
  return out
}

/** 按打包结果把源像素合成整张图集（表现层一次上传，再切子纹理；生成器落盘 atlas.png 也走这里） */
export function composeAtlas(sources: ReadonlyMap<string, PixelBuffer>, atlas: Atlas): PixelBuffer {
  const out = createPixels(atlas.w, atlas.h)
  for (const r of atlas.rects) {
    const src = sources.get(r.key)
    if (!src) throw new Error(`composeAtlas: missing source ${r.key}`)
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) out.data.set(src.data.subarray((y * r.w + x) * 4, (y * r.w + x) * 4 + 4), ((r.y + y) * atlas.w + r.x + x) * 4)
  }
  return out
}

// ---------- 音频 ----------

export type SynthKind = 'sine' | 'square' | 'saw' | 'triangle' | 'noise'

export interface SynthOptions {
  seconds: number
  kind: SynthKind
  /** 基频 Hz（noise 忽略） */
  freq: number
  /** 指数衰减率（1/s），默认 4 */
  decay?: number
  /** 峰值音量 0..1，默认 0.8 → 永不削波 */
  volume?: number
  sampleRate?: number
}

/** 合成一段单声道音频（纯数学；noise 需要 rng） */
export function synthAudio(opts: SynthOptions, rng?: Rng): Float32Array {
  const sr = opts.sampleRate ?? 22050
  const len = Math.max(0, Math.round(opts.seconds * sr))
  const out = new Float32Array(len)
  const decay = opts.decay ?? 4
  const vol = Math.min(1, Math.max(0, opts.volume ?? 0.8))
  if (opts.kind === 'noise' && !rng) throw new Error('noise synth needs rng')
  const phase0 = 0
  for (let i = 0; i < len; i++) {
    const t = i / sr
    const env = Math.exp(-decay * t)
    let wave: number
    switch (opts.kind) {
      case 'sine':
        wave = Math.sin(2 * Math.PI * opts.freq * t + phase0)
        break
      case 'square':
        wave = Math.sin(2 * Math.PI * opts.freq * t) >= 0 ? 1 : -1
        break
      case 'saw':
        // 相位偏移半周期：从 0 开始上升，避免开头的 DC 突跳（爆音）
        wave = 2 * ((opts.freq * t + 0.5) % 1) - 1
        break
      case 'triangle':
        wave = 4 * Math.abs(((opts.freq * t + 0.75) % 1) - 0.5) - 1
        break
      default:
        wave = rng!.range(-1, 1)
    }
    out[i] = vol * env * wave
  }
  return out
}

export interface AudioAnalysis {
  samples: number
  seconds: number
  peak: number
  rms: number
  /** |s| ≥ 1 的样本数（> 0 = 削波） */
  clipped: number
  /** rms 的分贝值（全静音 = -Infinity） */
  rmsDb: number
  /** |s| < 0.001 的样本占比（纯静音充时长会被预算拒绝） */
  silenceRatio: number
  /** 循环回绕跳变 |末样本 − 首样本| / peak（bgm 必须 < 0.1） */
  loopSeamJump: number
}

export function analyzeAudio(samples: ArrayLike<number>, sampleRate: number): AudioAnalysis {
  let peak = 0
  let sum = 0
  let clipped = 0
  let silent = 0
  for (let i = 0; i < samples.length; i++) {
    const s = Math.abs(samples[i]!)
    if (s > peak) peak = s
    if (s >= 1) clipped++
    if (s < 0.001) silent++
    sum += s * s
  }
  const n = samples.length
  const rms = n ? Math.sqrt(sum / n) : 0
  return {
    samples: n,
    seconds: n / sampleRate,
    peak,
    rms,
    clipped,
    rmsDb: rms > 0 ? 20 * Math.log10(rms) : -Infinity,
    silenceRatio: silent / n,
    loopSeamJump: n > 1 && peak > 0 ? Math.abs(samples[n - 1]! - samples[0]!) / peak : 0,
  }
}

/** WAV（PCM 16 位单声道）：44 字节头 + 采样 */
export function encodeWav(samples: ArrayLike<number>, sampleRate: number): Uint8Array {
  const dataBytes = samples.length * 2
  const out = new Uint8Array(44 + dataBytes)
  const dv = new DataView(out.buffer)
  const w = (off: number, s: string): void => {
    for (let i = 0; i < s.length; i++) out[off + i] = s.charCodeAt(i)
  }
  w(0, 'RIFF')
  dv.setUint32(4, 36 + dataBytes, true)
  w(8, 'WAVE')
  w(12, 'fmt ')
  dv.setUint32(16, 16, true)
  dv.setUint16(20, 1, true) // PCM
  dv.setUint16(22, 1, true) // mono
  dv.setUint32(24, sampleRate, true)
  dv.setUint32(28, sampleRate * 2, true)
  dv.setUint16(32, 2, true)
  dv.setUint16(34, 16, true)
  w(36, 'data')
  dv.setUint32(40, dataBytes, true)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!))
    dv.setInt16(44 + i * 2, Math.round(s * (s < 0 ? 32768 : 32767)), true)
  }
  return out
}

export interface WavInfo {
  sampleRate: number
  channels: number
  bits: number
  dataBytes: number
}

/** 读 WAV 头（非 RIFF/WAVE 或非 PCM 抛错） */
export function wavInfo(bytes: Uint8Array): WavInfo {
  const rd = (off: number): string => String.fromCharCode(bytes[off]!, bytes[off + 1]!, bytes[off + 2]!, bytes[off + 3]!)
  if (bytes.length < 44 || rd(0) !== 'RIFF' || rd(8) !== 'WAVE') throw new Error('not a RIFF/WAVE file')
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (dv.getUint16(20, true) !== 1) throw new Error('only PCM WAV is supported')
  return { sampleRate: dv.getUint32(24, true), channels: dv.getUint16(22, true), bits: dv.getUint16(34, true), dataBytes: dv.getUint32(40, true) }
}

// ---------- 存储 ----------

/** 存储桥（与 platform 的 StorageBridge 同构；L0 不依赖 platform，由 platform 重导出这一份） */
export interface StorageBridge {
  get(key: string): string | null
  set(key: string, value: string): void
  remove(key: string): void
  /** 可选：枚举全部键（MemoryStorage 支持；WebStorage 不支持） */
  keys?(): string[]
}

/** 内存存储：无头测试与"刷新仍在"的逻辑验证 */
export class MemoryStorage implements StorageBridge {
  private readonly map = new Map<string, string>()
  get(key: string): string | null {
    return this.map.get(key) ?? null
  }
  set(key: string, value: string): void {
    this.map.set(key, value)
  }
  remove(key: string): void {
    this.map.delete(key)
  }
  keys(): string[] {
    return [...this.map.keys()].sort()
  }
  get size(): number {
    return this.map.size
  }
  clear(): void {
    this.map.clear()
  }
}

/** 键前缀包装：多个游戏 / 多个存档槽共用一个底层存储而不互相污染 */
export class PrefixStorage implements StorageBridge {
  constructor(
    private readonly inner: StorageBridge & { keys?(): string[] },
    readonly prefix: string,
  ) {}

  private k(key: string): string {
    return this.prefix + key
  }
  get(key: string): string | null {
    return this.inner.get(this.k(key))
  }
  set(key: string, value: string): void {
    this.inner.set(this.k(key), value)
  }
  remove(key: string): void {
    this.inner.remove(this.k(key))
  }
  /** 本前缀下的键（去掉前缀）；底层不支持 keys 时返回空数组 */
  keys(): string[] {
    const all = this.inner.keys?.() ?? []
    return all.filter((k) => k.startsWith(this.prefix)).map((k) => k.slice(this.prefix.length))
  }
}
