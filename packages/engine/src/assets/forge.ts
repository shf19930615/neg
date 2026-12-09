import { hashString, Rng } from '../core/rng'
import { analyzeAudio, createPixels, encodeWav, hashBytes, hashPixels, makePlaceholder, setPixel, sliceSheet, type AudioAnalysis, type PixelBuffer, type PlaceholderKind } from './assets'
import { encodePng } from './png'
import { decodePng } from './png'
import { keyColor, quantizePalette, scalePixels, trimPixels } from './pixels'
import { decodeWav, fadeEdges, resampleAudio, trimSilence } from './synth'
import { checkImageBudget, contactSheet, probeImage, type ImageBudget, type ImageProbe } from './imageprobe'
import { AUDIO_BUDGETS, checkAudioBudget, mergeAudioBudget, type AudioBudget } from './budget'
import { filterLowpass, mixAudio, normalizeAudio, synthMelody, type NoteSpec } from './synth'
import { waveformImage } from './waveform'

/**
 * 资产锻造（ege pixel/audio-asset-forge 的工作流层，移植到 L0）：
 * 一份 ForgeSpec（data/forge.yaml）声明每个资产的 生成器 + 参数 + seed + 预算 → runForge 纯函数产出
 * PNG / WAV 字节、探针报告、预算问题、给 AI 看的联系表 / 波形图、以及带哈希的清单（延续比对的依据）。
 * 落盘在 core-api / tools（Node），这里不碰文件系统。
 */

// ---------- 规格 ----------

export interface ImageAssetSpec {
  key: string
  /** 相对输出目录的文件名（.png） */
  file: string
  /** FORGE_GENERATORS 里的名字，或项目 forge.ts 自定义的生成器 */
  generator: string
  /** 单帧 / 单格尺寸；frames > 1 时整图 = frames × w（横排精灵表） */
  w: number
  h: number
  frames?: number
  /** 生成器参数 */
  params?: Record<string, unknown>
  budget?: ImageBudget
  /** 延续：前 n 帧必须与上一版逐像素相同（gen 时的硬门禁） */
  keepFrames?: number
  /** 每帧的语义（idle / walk…）：给美术的交付合同与联系表说明用；长度 = frames */
  labels?: string[]
  /** 外部文件资产的来源信息（作者 / 许可）：gen 与 check 对 generator: file 的资产强制要求 license */
  author?: string
  license?: string
}

/** generator: file 的图像参数：外部原图 → 抠底色 → 裁留白 → 缩放到规格尺寸 → 减色 */
export interface FileImageParams {
  /** 源文件（相对项目目录；人 / 生图模型交付的原图，通常是 raw/<key>.png） */
  src: string
  /** 缩放到规格尺寸（w × frames, h）；不给则源图必须已是规格尺寸 */
  scale?: boolean
  /** 中位切分减到 n 色 */
  quantize?: number
  /** 抠掉这个底色（0xRRGGBB） */
  key?: number
  /** 抠底色的通道容差（默认 0 = 只抠纯色） */
  tolerance?: number
  /** 裁到不透明包围盒（缩放前） */
  trim?: boolean
}

export interface AudioAssetSpec {
  key: string
  /** 相对输出目录的文件名（.wav） */
  file: string
  generator: string
  seconds: number
  /** bgm：频率吸附 + loopSeam 门禁 */
  loop?: boolean
  /** 预算表（默认：loop → bgm，否则 sfx） */
  role?: 'sfx' | 'bgm'
  params?: Record<string, unknown>
  budget?: AudioBudget
  author?: string
  license?: string
}

/** generator: file 的音频参数：外部 WAV → 重采样 → 掐静音 → 淡入淡出 → 归一 */
export interface FileAudioParams {
  /** 源文件（相对项目目录；16 位 PCM WAV） */
  src: string
  /** 掐掉首尾低于此分贝的静音（默认不掐） */
  trimDb?: number
  /** 首尾线性淡入 / 淡出秒数 */
  fade?: number
  /** 归一到这个峰值 */
  normalize?: number
}

export interface ForgeSpec {
  version: 1
  seed: number
  /** 默认 22050（小体积；16 位单声道） */
  sampleRate?: number
  images: ImageAssetSpec[]
  audio: AudioAssetSpec[]
}

export interface ImageGenContext {
  spec: ImageAssetSpec
  rng: Rng
  /** 读项目里的源文件（generator: file 用）；无头场景没有文件系统 → 不提供，file 资产被跳过 */
  loadFile?: (src: string) => Uint8Array
}

/** 图像生成器：返回整张图（frames > 1 = 横排精灵表）。只能经 rng 取随机 → 同 seed 同像素 */
export type ImageGen = (ctx: ImageGenContext) => PixelBuffer

export interface AudioGenContext {
  spec: AudioAssetSpec
  rng: Rng
  sampleRate: number
  loadFile?: (src: string) => Uint8Array
}

/** 没有 loadFile 时 file 生成器抛这个：runForge 据此把资产放进 skipped（页面无头跑），而不是当成错误 */
export class FileSourceUnavailable extends Error {
  constructor(
    readonly src: string,
    message = `file 源不可用：${src}（需要 loadFile —— neg assets gen / check 提供文件读取；无头场景跳过）`,
  ) {
    super(message)
    this.name = 'FileSourceUnavailable'
  }
}

/** 音频生成器：返回单声道浮点样本（长度 = spec.seconds × sampleRate） */
export type AudioGen = (ctx: AudioGenContext) => Float32Array

const KEY_RE = /^[a-z0-9][a-z0-9_-]*$/

/** generator: file 的参数（已由 validateForgeSpec 保证 src 存在） */
function fileParams<T extends { src: string }>(spec: ImageAssetSpec | AudioAssetSpec): T {
  return spec.params as unknown as T
}

function param<T>(spec: ImageAssetSpec | AudioAssetSpec, key: string, fallback: T): T {
  const v = spec.params?.[key]
  return v === undefined ? fallback : (v as T)
}

/** 规格校验（跑生成器之前）：键命名 / 重复 / 扩展名 / 尺寸 / 帧数 / 延续帧数 */
export function validateForgeSpec(spec: ForgeSpec): string[] {
  const issues: string[] = []
  if (spec.version !== 1) issues.push(`version 必须是 1，得到 ${String(spec.version)}`)
  if (!Array.isArray(spec.images) || !Array.isArray(spec.audio)) {
    issues.push('images / audio 必须是数组')
    return issues
  }
  // key 在 images / audio 各自内唯一（曾跨 kind 共用一个命名空间：金币的图片叫 coin，金币的音效就不能叫 coin —— T3 climb-peak）
  const seen = { images: new Set<string>(), audio: new Set<string>() }
  const key = (s: { key: string; file: string; generator?: string }, kind: 'images' | 'audio', ext: string): void => {
    if (!KEY_RE.test(s.key)) issues.push(`${kind}: key 非法 ${JSON.stringify(s.key)}（小写字母 / 数字 / _ / -）`)
    if (seen[kind].has(s.key)) issues.push(`${kind}: key 重复 ${s.key}`)
    seen[kind].add(s.key)
    if (!s.file.toLowerCase().endsWith(ext)) issues.push(`${s.key}: 文件名 ${s.file} 必须以 ${ext} 结尾`)
    if (!s.generator) issues.push(`${s.key}: 缺 generator`)
  }
  spec.images.forEach((s) => {
    key(s, 'images', '.png')
    if (!(s.w > 0 && s.h > 0)) issues.push(`${s.key}: w / h 必须为正`)
    if (s.frames !== undefined && !(Number.isInteger(s.frames) && s.frames >= 1)) issues.push(`${s.key}: frames 必须 ≥ 1`)
    if (s.keepFrames !== undefined) {
      if (!(Number.isInteger(s.keepFrames) && s.keepFrames >= 1)) issues.push(`${s.key}: keepFrames 必须 ≥ 1`)
      else if ((s.frames ?? 1) <= 1) issues.push(`${s.key}: keepFrames 需要多帧精灵表（frames > 1）`)
      else if (s.keepFrames > (s.frames ?? 1)) issues.push(`${s.key}: keepFrames ${s.keepFrames} > frames ${s.frames}`)
    }
    const b = s.budget
    if (b?.alphaMin !== undefined && b.alphaMax !== undefined && b.alphaMin > b.alphaMax) issues.push(`${s.key}: budget.alphaMin > alphaMax`)
    if (s.generator === 'file' && !(typeof s.params?.src === 'string' && (s.params.src as string).length > 0)) issues.push(`${s.key}: file 生成器需要 params.src（源文件路径）`)
    if (s.labels && s.labels.length !== (s.frames ?? 1)) issues.push(`${s.key}: labels 有 ${s.labels.length} 项，但帧数是 ${s.frames ?? 1}`)
  })
  spec.audio.forEach((s) => {
    key(s, 'audio', '.wav')
    if (!(s.seconds > 0)) issues.push(`${s.key}: seconds 必须为正`)
    if (s.generator === 'file' && !(typeof s.params?.src === 'string' && (s.params.src as string).length > 0)) issues.push(`${s.key}: file 生成器需要 params.src（源文件路径）`)
  })
  return issues
}

// ---------- 内置图像生成器 ----------

/** 横排拼成一张精灵表（全部帧同尺寸） */
export function makeSheet(frames: ReadonlyArray<PixelBuffer>): PixelBuffer {
  if (frames.length === 0) throw new Error('makeSheet: no frames')
  const fw = frames[0]!.w
  const fh = frames[0]!.h
  const out = createPixels(fw * frames.length, fh)
  frames.forEach((f, i) => {
    if (f.w !== fw || f.h !== fh) throw new Error(`makeSheet: 第 ${i} 帧尺寸 ${f.w}x${f.h} ≠ ${fw}x${fh}`)
    for (let y = 0; y < fh; y++) out.data.set(f.data.subarray(y * fw * 4, (y + 1) * fw * 4), (y * out.w + i * fw) * 4)
  })
  return out
}

function frameColor(i: number): number {
  return (((0x30 + i * 12) & 0xff) << 16) | (((0x80 + i * 5) & 0xff) << 8) | ((0xc0 + i * 7) & 0xff)
}

function shade(color: number, k: number): number {
  const c = (v: number): number => Math.max(0, Math.min(255, Math.round(v * k)))
  return (c((color >> 16) & 0xff) << 16) | (c((color >> 8) & 0xff) << 8) | c(color & 0xff)
}

export const FORGE_GENERATORS: Record<string, ImageGen> = {
  /** 占位符（checker / noise / sprite）；多帧时奇偶帧交换颜色（帧帧有别） */
  placeholder: ({ spec, rng }) => {
    const kind = param<PlaceholderKind>(spec, 'kind', 'checker')
    const colors = param<[number, number]>(spec, 'colors', [0x1e3a8a, 0x60a5fa])
    const cell = param(spec, 'cell', 8)
    return makeSheet(
      Array.from({ length: spec.frames ?? 1 }, (_, f) =>
        makePlaceholder({ w: spec.w, h: spec.h, kind, colors: f % 2 ? [colors[1]!, colors[0]!] : colors, cell }, rng),
      ),
    )
  },
  /** 彩色帧序列（每帧底色不同 + 中心白点）：切片 / 打包 / 动画管线的最小素材 */
  frames: ({ spec }) =>
    makeSheet(
      Array.from({ length: spec.frames ?? 1 }, (_, f) => {
        const buf = createPixels(spec.w, spec.h, frameColor(f))
        setPixel(buf, spec.w >> 1, spec.h >> 1, 0xffffff)
        return buf
      }),
    ),
  /**
   * 瓦片集：cols × rows 格，调色板轮换 + 随机斑点 + 亮 / 暗边；奇数行"内凹"（亮暗边对调）当变体 ——
   * 同一调色板只出 4 个色阶，12 格也 ≤ 32 色（ege 的单资产调色板预算）。铺满型（无透明）。
   */
  tileset: ({ spec, rng }) => {
    const cols = param(spec, 'cols', 4)
    const rows = param(spec, 'rows', 2)
    const palette = param(spec, 'palette', [0x166534, 0x78350f, 0x52525b, 0x1d4ed8, 0xd97706, 0xb91c1c])
    const out = createPixels(spec.w * cols, spec.h * rows)
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const base = palette[(r * cols + c) % palette.length]!
        const inset = r % 2 === 1
        for (let y = 0; y < spec.h; y++) {
          for (let x = 0; x < spec.w; x++) {
            let color = rng.chance(0.18) ? shade(base, 1.15) : base
            const edge = x === 0 || y === 0
            const far = x === spec.w - 1 || y === spec.h - 1
            if (edge) color = shade(base, inset ? 0.75 : 1.25)
            else if (far) color = shade(base, inset ? 1.25 : 0.75)
            setPixel(out, c * spec.w + x, r * spec.h + y, color)
          }
        }
      }
    }
    return out
  },
  /**
   * 外部源图（人画的 / 生图模型出的）：decodePng → 抠底色 → 裁留白 → 缩放到规格尺寸 → 减色。
   * 没有 loadFile（无头场景）抛 FileSourceUnavailable → runForge 放进 skipped。
   */
  file: ({ spec, loadFile }) => {
    const p = fileParams<FileImageParams>(spec)
    if (!loadFile) throw new FileSourceUnavailable(p.src)
    let buf = decodePng(loadFile(p.src))
    if (p.key !== undefined) buf = keyColor(buf, p.key, p.tolerance ?? 0)
    if (p.trim) buf = trimPixels(buf).buf
    if (p.scale) buf = scalePixels(buf, spec.w * (spec.frames ?? 1), spec.h)
    if (p.quantize !== undefined) buf = quantizePalette(buf, p.quantize).buf
    return buf
  },
}

// ---------- 内置音频生成器（ege 配方） ----------

function chiptune(spec: AudioAssetSpec, sampleRate: number, rng: Rng): Float32Array {
  const loop = spec.seconds
  const bpm = param(spec, 'bpm', 120)
  const chords = param<[number, number, number][]>(spec, 'chords', [
    [261.63, 329.63, 392.0], // I  C
    [196.0, 246.94, 293.66], // V  G
    [220.0, 261.63, 329.63], // vi Am
    [174.61, 220.0, 261.63], // IV F
  ])
  const perChord = loop / chords.length
  // bpm 吸附到"每和弦整数拍"：否则最后一个音在循环点被截断（bpm 96 → loopSeamJump 0.35，曾只报"循环有咔哒声"看不出原因）
  const targetBeat = 60 / bpm
  const beatsPerChord = Math.max(1, Math.round(perChord / targetBeat))
  const beat = loop / chords.length / beatsPerChord
  const eighth = beat / 2
  const arp: NoteSpec[] = []
  const bass: NoteSpec[] = []
  const drums: NoteSpec[] = []
  chords.forEach((chord) => {
    // 断奏：音符只占时值的 80%，剩下的静音 —— chiptune 手感，也让 rms/peak 落进 bgm 预算
    const n = Math.max(1, Math.round(perChord / eighth))
    for (let k = 0; k < n; k++) {
      const tone = chord[[0, 1, 2, 1][k % 4]!]! * (k % 8 >= 4 ? 2 : 1) // 后半段高八度
      arp.push({ freq: tone, seconds: eighth * 0.9, kind: 'square', volume: 0.22 })
      arp.push({ freq: tone, seconds: eighth * 0.1, kind: 'sine', volume: 0 })
    }
    const beats = beatsPerChord
    for (let k = 0; k < beats; k++) {
      bass.push({ freq: chord[0]! / 2, seconds: beat * 0.97, kind: 'triangle', volume: 0.36 })
      bass.push({ freq: chord[0]! / 2, seconds: beat * 0.03, kind: 'sine', volume: 0 })
      const hit = Math.min(0.08, beat * 0.4)
      drums.push({ freq: 0, seconds: hit, kind: 'noise', volume: k % 2 ? 0.35 : 0.6, decay: 30 })
      drums.push({ freq: 440, seconds: beat - hit, kind: 'sine', volume: 0 }) // 静音占位：鼓点落在拍上
    }
  })
  // 峰值 0.7：方波 / 三角波的波峰因数低，归一到 0.8 会让 rmsDb 超出 bgm 预算的上限（−12）
  return normalizeAudio(
    mixAudio(
      [synthMelody(arp, { sampleRate, loopSeconds: loop }), synthMelody(bass, { sampleRate, loopSeconds: loop }), synthMelody(drums, { sampleRate, loopSeconds: loop }, rng)],
      [0.6, 0.8, 0.5],
    ),
    0.7,
  )
}

export const AUDIO_GENERATORS: Record<string, AudioGen> = {
  /** 跳跃：方波 300 → 900 Hz 上行 */
  jump: ({ spec, sampleRate }) => synthMelody([{ freq: 300, slideTo: 900, seconds: spec.seconds, kind: 'square', volume: 0.5, decay: 6 }], { sampleRate }),
  /** 拾取：正弦 880 → 1320 双音 */
  pickup: ({ spec, sampleRate }) =>
    synthMelody(
      [
        { freq: 880, seconds: spec.seconds / 2, kind: 'sine', volume: 0.7, decay: 3 },
        { freq: 1320, seconds: spec.seconds / 2, kind: 'sine', volume: 0.7, decay: 6 },
      ],
      { sampleRate },
    ),
  /** 爆炸：噪声 + 低通 + 指数衰减，再归一到 0.85（低通会吃掉大半能量，不归一 rmsDb 会落到预算之下） */
  explosion: ({ spec, sampleRate, rng }) =>
    normalizeAudio(filterLowpass(synthMelody([{ freq: 0, seconds: spec.seconds, kind: 'noise', volume: 1, decay: 5 }], { sampleRate, attack: 0.001, release: spec.seconds * 0.3 }, rng), 0.4), 0.85),
  /** 受伤：锯齿 200 → 80 Hz 下行 */
  hurt: ({ spec, sampleRate }) => synthMelody([{ freq: 200, slideTo: 80, seconds: spec.seconds, kind: 'saw', volume: 0.5, decay: 5 }], { sampleRate }),
  /** chiptune BGM：I-V-vi-IV 方波琶音 + 三角波贝斯 + 噪声鼓点；频率吸附 → 无缝循环 */
  bgm: ({ spec, sampleRate, rng }) => chiptune(spec, sampleRate, rng),
  /** 外部音频（人录的 / 外部工具合成的 16 位 PCM WAV）：重采样 → 掐静音 → 淡入淡出 → 归一 */
  file: ({ spec, sampleRate, loadFile }) => {
    const p = fileParams<FileAudioParams>(spec)
    if (!loadFile) throw new FileSourceUnavailable(p.src)
    const dec = decodeWav(loadFile(p.src))
    let samples = dec.info.sampleRate === sampleRate ? dec.samples : resampleAudio(dec.samples, dec.info.sampleRate, sampleRate)
    if (p.trimDb !== undefined) samples = trimSilence(samples, p.trimDb, 0.002, sampleRate)
    if (p.fade) samples = fadeEdges(samples, p.fade, sampleRate)
    if (p.normalize !== undefined) samples = normalizeAudio(samples, p.normalize)
    return samples
  },
}

// ---------- 运行 ----------

/** 每个资产一个独立随机流：换 seed 全变，换别的资产不影响它 */
export function forgeRng(seed: number, key: string): Rng {
  return new Rng((Math.imul(seed >>> 0, 0x9e3779b1) ^ hashString(key)) >>> 0)
}

export interface GeneratedImage {
  key: string
  file: string
  generator: string
  /** generated = 生成器产出；file = 外部源文件加工（人 / 生图模型交付） */
  source: 'generated' | 'file'
  src?: string
  author?: string
  license?: string
  /** 整图尺寸（精灵表 = frames × w） */
  w: number
  h: number
  frames: number
  buf: PixelBuffer
  png: Uint8Array
  /** 像素哈希（hashPixels） */
  hash: string
  probe: ImageProbe
  issues: string[]
  /** 联系表（opts.review !== false 时生成；给 AI Read 看图） */
  review: PixelBuffer | null
}

export interface GeneratedAudio {
  key: string
  file: string
  generator: string
  source: 'generated' | 'file'
  src?: string
  author?: string
  license?: string
  /** 实际时长（样本数 / 采样率） */
  seconds: number
  loop: boolean
  sampleRate: number
  samples: Float32Array
  wav: Uint8Array
  /** PCM 字节哈希（hashBytes）：check 时从文件解码得到同一值 */
  hash: string
  probe: AudioAnalysis
  issues: string[]
  review: PixelBuffer | null
}

export interface ForgeManifestEntry {
  key: string
  file: string
  generator: string
  source: 'generated' | 'file'
  src?: string
  author?: string
  license?: string
  labels?: string[]
  hash: string
  bytes: number
  w?: number
  h?: number
  frames?: number
  seconds?: number
  loop?: boolean
}

export interface ForgeManifest {
  version: 1
  seed: number
  sampleRate: number
  images: ForgeManifestEntry[]
  audio: ForgeManifestEntry[]
}

export interface ForgeResult {
  spec: ForgeSpec
  images: GeneratedImage[]
  audio: GeneratedAudio[]
  manifest: ForgeManifest
  ok: boolean
  /** 规格问题 + 每个资产的预算问题（已带 key 前缀） */
  issues: string[]
  /** 没有 loadFile 而被跳过的 file 资产（无头场景）；gen / check 不会跳过 —— 缺源文件是问题 */
  skipped: string[]
}

export interface ForgeOptions {
  /** 项目自定义生成器（覆盖同名内置） */
  imageGens?: Record<string, ImageGen>
  audioGens?: Record<string, AudioGen>
  /** 读项目源文件（相对项目目录的路径 → 字节）：generator: file 用。不提供 → file 资产进 skipped */
  loadFile?: (src: string) => Uint8Array
  /** 生成联系表 / 波形图（默认 true） */
  review?: boolean
}

/** 联系表放大倍率：目标单帧 256px，上限 8×；拼出来超过 1100px（contactSheet 的上限）就降倍率 */
function reviewScale(w: number, h: number, cols: number, rows: number): number {
  let scale = Math.max(1, Math.min(8, Math.round(256 / Math.max(w, h))))
  while (scale > 1 && (cols * (w * scale + 1) + 3 > 1100 || rows * (h * scale + 11) + 3 > 1100)) scale--
  return scale
}

/** 跑整份规格：每个资产 生成 → 探针 → 预算 → 编码 → 哈希；任何问题都收进 issues（ok = false），不抛错 */
export function runForge(spec: ForgeSpec, opts: ForgeOptions = {}): ForgeResult {
  const issues = validateForgeSpec(spec)
  const sampleRate = spec.sampleRate ?? 22050
  const imageGens = { ...FORGE_GENERATORS, ...opts.imageGens }
  const audioGens = { ...AUDIO_GENERATORS, ...opts.audioGens }
  const review = opts.review !== false
  const images: GeneratedImage[] = []
  const audio: GeneratedAudio[] = []
  const skipped: string[] = []
  /** 生成器抛错 → 变成带 key 的问题（缺源文件、坏文件、自定义生成器的 bug），不让整次 gen 崩掉；FileSourceUnavailable = 跳过 */
  const run = <T>(s: { key: string }, fn: () => T): T | null => {
    try {
      return fn()
    } catch (err) {
      if (err instanceof FileSourceUnavailable) skipped.push(s.key)
      else issues.push(`${s.key}: 生成器抛错（${err instanceof Error ? err.message : String(err)}）`)
      return null
    }
  }
  const provenance = (s: ImageAssetSpec | AudioAssetSpec) => ({ source: (s.generator === 'file' ? 'file' : 'generated') as 'generated' | 'file', src: s.generator === 'file' ? fileParams<{ src: string }>(s).src : undefined, author: s.author, license: s.license })
  for (const s of Array.isArray(spec.images) ? spec.images : []) {
    const gen = imageGens[s.generator]
    if (!gen) {
      issues.push(`${s.key}: unknown image generator "${s.generator}"`)
      continue
    }
    const buf = run(s, () => gen({ spec: s, rng: forgeRng(spec.seed, s.key), loadFile: opts.loadFile }))
    if (!buf) continue
    const frames = s.frames ?? 1
    if (frames > 1 && (buf.w !== s.w * frames || buf.h !== s.h)) issues.push(`${s.key}: 精灵表尺寸 ${buf.w}x${buf.h} ≠ ${frames} × ${s.w}x${s.h}`)
    const probe = probeImage(buf, { frameW: frames > 1 ? s.w : undefined })
    const png = encodePng(buf)
    const budgetIssues = checkImageBudget(probe, s.budget, png.length)
    images.push({
      key: s.key,
      file: s.file,
      generator: s.generator,
      ...provenance(s),
      w: buf.w,
      h: buf.h,
      frames,
      buf,
      png,
      hash: hashPixels(buf),
      probe,
      issues: budgetIssues,
      review: review
        ? contactSheet(frames > 1 ? sliceSheet(buf, s.w, s.h) : [buf], { scale: reviewScale(frames > 1 ? s.w : buf.w, frames > 1 ? s.h : buf.h, Math.min(frames, 6), Math.ceil(frames / 6)), cols: Math.min(frames, 6) })
        : null,
    })
  }
  for (const s of Array.isArray(spec.audio) ? spec.audio : []) {
    const gen = audioGens[s.generator]
    if (!gen) {
      issues.push(`${s.key}: unknown audio generator "${s.generator}"`)
      continue
    }
    const samples = run(s, () => gen({ spec: s, rng: forgeRng(spec.seed, s.key), sampleRate, loadFile: opts.loadFile }))
    if (!samples) continue
    const wav = encodeWav(samples, sampleRate)
    const probe = analyzeAudio(samples, sampleRate)
    const budget = mergeAudioBudget(AUDIO_BUDGETS[s.role ?? (s.loop ? 'bgm' : 'sfx')], { ...s.budget, seconds: s.budget?.seconds ?? s.seconds })
    audio.push({
      key: s.key,
      file: s.file,
      generator: s.generator,
      ...provenance(s),
      seconds: samples.length / sampleRate,
      loop: s.loop === true,
      sampleRate,
      samples,
      wav,
      hash: hashBytes(wav.subarray(44)),
      probe,
      issues: checkAudioBudget(probe, budget, wav.length),
      review: review ? waveformImage(samples) : null,
    })
  }
  const all = [...issues]
  for (const i of images) for (const x of i.issues) all.push(`${i.key}: ${x}`)
  for (const a of audio) for (const x of a.issues) all.push(`${a.key}: ${x}`)
  return {
    spec,
    images,
    audio,
    manifest: {
      version: 1,
      seed: spec.seed,
      sampleRate,
      images: images.map((i) => ({ key: i.key, file: i.file, generator: i.generator, source: i.source, src: i.src, author: i.author, license: i.license, hash: i.hash, bytes: i.png.length, w: i.w, h: i.h, frames: i.frames, ...(spec.images.find((x) => x.key === i.key)?.labels ? { labels: spec.images.find((x) => x.key === i.key)!.labels } : {}) })),
      audio: audio.map((a) => ({ key: a.key, file: a.file, generator: a.generator, source: a.source, src: a.src, author: a.author, license: a.license, hash: a.hash, bytes: a.wav.length, seconds: Math.round(a.seconds * 1000) / 1000, loop: a.loop })),
    },
    ok: all.length === 0,
    issues: all,
    skipped,
  }
}

export interface ManifestDiff {
  added: string[]
  changed: string[]
  removed: string[]
  unchanged: string[]
}

/** 新旧清单对比（按 kind:key；哈希不同 = changed）——gen 输出"哪些资产变了"，人决定要不要重新目检 */
export function diffManifests(previous: ForgeManifest | null, next: ForgeManifest): ManifestDiff {
  const flat = (m: ForgeManifest): Map<string, string> => {
    const out = new Map<string, string>()
    for (const e of m.images) out.set(`image:${e.key}`, e.hash)
    for (const e of m.audio) out.set(`audio:${e.key}`, e.hash)
    return out
  }
  const prev = previous ? flat(previous) : new Map<string, string>()
  const now = flat(next)
  const diff: ManifestDiff = { added: [], changed: [], removed: [], unchanged: [] }
  for (const [k, h] of now) {
    if (!prev.has(k)) diff.added.push(k)
    else if (prev.get(k) !== h) diff.changed.push(k)
    else diff.unchanged.push(k)
  }
  for (const k of prev.keys()) if (!now.has(k)) diff.removed.push(k)
  return diff
}

/** 清单 ↔ 文件哈希核对（纯数据：调用方负责读文件算哈希）；缺失 / 不一致都列出 */
/** files 的条目带 file（文件名）时按文件名对账；图片与音效是两个命名空间，同一个 key 可以既是 coin.png 又是 coin.wav（只按 key 会串台） */
export function checkForgeManifest(manifest: ForgeManifest, files: ReadonlyArray<{ key: string; file?: string; hash: string; bytes: number }>): string[] {
  const issues: string[] = []
  const entries = [...manifest.images, ...manifest.audio]
  const byFile = new Map(files.filter((f) => f.file !== undefined).map((f) => [f.file as string, f]))
  const byKey = new Map(files.map((f) => [f.key, f]))
  for (const e of entries) {
    const f = byFile.get(e.file) ?? byKey.get(e.key)
    if (!f) issues.push(`${e.key}: 文件缺失或未读取（${e.file}）`)
    else if (f.hash !== e.hash) issues.push(`${e.key}: 文件哈希 ${f.hash} ≠ 清单 ${e.hash}（文件被改过或没重新 gen）`)
    else if (f.bytes !== e.bytes) issues.push(`${e.key}: 文件 ${f.bytes} B ≠ 清单 ${e.bytes} B`)
  }
  for (const f of files) if (!entries.some((e) => (f.file !== undefined ? e.file === f.file : e.key === f.key))) issues.push(`${f.key}: 文件存在但清单里没有（重新 gen 或删掉）`)
  return issues
}
