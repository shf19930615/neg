import type { Rng } from '../core/rng'
import type { SynthKind, WavInfo } from './assets'

/**
 * 音序合成（ege audio-asset-forge 的合成层，移植到 L0）：音符序列（可滑频）+ 首尾包络 + 频率吸附的无缝循环，
 * 多轨混音 / 归一化（留 headroom）/ 一阶低通，以及 WAV 解码（按块遍历，不假设固定偏移）。
 */

export interface NoteSpec {
  /** 基频 Hz（noise 忽略） */
  freq: number
  seconds: number
  kind: SynthKind
  /** 峰值音量 0..1（默认 0.8） */
  volume?: number
  /** 结束时滑到的频率（可选；相位积分 → 平滑不爆音） */
  slideTo?: number
  /** 指数衰减率（1/s，默认 0 = 只靠首尾包络） */
  decay?: number
}

export interface MelodyOptions {
  sampleRate?: number
  /**
   * 循环时长（秒）。给了就把每个音的频率吸附到 1/loopSeconds 的整数倍 —— 信号严格周期化，
   * 配合首尾包络归零，循环回绕没有跳变（无缝循环三层保险的前两层；第三层是 analyzeAudio().loopSeamJump 探针）
   */
  loopSeconds?: number
  /** 首尾包络秒数（默认 0.004 / 0.02，按音长自动缩短） */
  attack?: number
  release?: number
}

/** 把音符按顺序渲染成一段单声道样本（音符可超过总长时截断；总长 = loopSeconds 或音符之和） */
export function synthMelody(notes: ReadonlyArray<NoteSpec>, opts: MelodyOptions = {}, rng?: Rng): Float32Array {
  const sr = opts.sampleRate ?? 22050
  if (opts.loopSeconds !== undefined && !(opts.loopSeconds > 0)) throw new Error('loopSeconds must be > 0')
  if (notes.some((n) => n.kind === 'noise') && !rng) throw new Error('noise notes need rng')
  let total = 0
  for (const n of notes) total += n.seconds
  const seconds = opts.loopSeconds ?? total
  const len = Math.max(1, Math.round(seconds * sr))
  const out = new Float32Array(len)
  const grid = opts.loopSeconds ? 1 / opts.loopSeconds : 0
  const snap = (f: number): number => {
    if (!grid) return f
    const snapped = Math.round(f * opts.loopSeconds!) / opts.loopSeconds!
    return snapped > 0 ? snapped : grid
  }
  let start = 0
  for (const n of notes) {
    const nLen = Math.round(n.seconds * sr)
    const vol = n.volume ?? 0.8
    const f0 = snap(n.freq)
    const f1 = n.slideTo === undefined ? f0 : snap(n.slideTo)
    const decay = n.decay ?? 0
    const attack = Math.min(opts.attack ?? 0.004, n.seconds * 0.25)
    const release = Math.min(opts.release ?? 0.02, n.seconds * 0.5)
    const relStart = n.seconds - release
    let phase = 0
    for (let i = 0; i < nLen; i++) {
      const idx = start + i
      if (idx >= len) break
      const t = i / sr
      const f = nLen > 1 ? f0 + ((f1 - f0) * i) / (nLen - 1) : f0
      // 先取样再推进相位：第 0 个样本的相位是 0（曾先加后取样 → 整段超前一个样本）
      let wave: number
      switch (n.kind) {
        case 'sine':
          wave = Math.sin(phase)
          break
        case 'square':
          wave = Math.sin(phase) >= 0 ? 1 : -1
          break
        case 'saw':
          wave = 2 * ((phase / (2 * Math.PI)) % 1) - 1
          break
        case 'triangle':
          wave = 4 * Math.abs((((phase / (2 * Math.PI)) % 1) + 0.75) % 1 - 0.5) - 1
          break
        default:
          wave = rng!.range(-1, 1)
      }
      phase += (2 * Math.PI * f) / sr
      let env = decay > 0 ? Math.exp(-decay * t) : 1
      if (attack > 0 && t < attack) env *= t / attack
      if (release > 0 && t > relStart) env *= Math.max(0, (n.seconds - t) / release)
      out[idx] = (out[idx] ?? 0) + vol * env * wave
    }
    start += nLen
  }
  return out
}

/** 多轨叠加（长度取最长；gains 按轨） */
export function mixAudio(tracks: ReadonlyArray<Float32Array>, gains: ReadonlyArray<number> = []): Float32Array {
  if (tracks.length === 0) return new Float32Array(0)
  let len = 0
  for (const t of tracks) if (t.length > len) len = t.length
  const out = new Float32Array(len)
  tracks.forEach((tr, k) => {
    const g = gains[k] ?? 1
    for (let i = 0; i < tr.length; i++) out[i] = (out[i] ?? 0) + tr[i]! * g
  })
  return out
}

/** 归一到指定峰值（默认 0.8：留 headroom，探针 peak < 0.98 兜底）；全静音原样返回 */
export function normalizeAudio(samples: ArrayLike<number>, peak = 0.8): Float32Array {
  const out = Float32Array.from(samples)
  let max = 0
  for (let i = 0; i < out.length; i++) {
    const a = Math.abs(out[i]!)
    if (a > max) max = a
  }
  if (max > 0) {
    const k = peak / max
    for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) * k
  }
  return out
}

/** 线性插值重采样。AudioContext 通常是 48000 Hz 而 L0 合成默认 22050：不重采样直接 createBuffer 会快 2.18 倍（14-audio 曾如此） */
export function resampleAudio(samples: ArrayLike<number>, fromRate: number, toRate: number): Float32Array {
  if (!(fromRate > 0) || !(toRate > 0)) throw new Error('resampleAudio: rates must be > 0')
  if (fromRate === toRate) return Float32Array.from(samples)
  const out = new Float32Array(Math.round((samples.length * toRate) / fromRate))
  const step = fromRate / toRate
  for (let i = 0; i < out.length; i++) {
    const p = i * step
    const i0 = Math.floor(p)
    const i1 = Math.min(i0 + 1, samples.length - 1)
    const t = p - i0
    out[i] = (samples[i0] ?? 0) * (1 - t) + (samples[i1] ?? 0) * t
  }
  return out
}

/** 一阶低通：y += a·(x − y)，a 越小越闷（爆炸 = 噪声 + 低通） */
export function filterLowpass(samples: ArrayLike<number>, coefficient: number): Float32Array {
  const a = Math.min(1, Math.max(0, coefficient))
  const out = new Float32Array(samples.length)
  let y = 0
  for (let i = 0; i < samples.length; i++) {
    y += a * (samples[i]! - y)
    out[i] = y
  }
  return out
}

/** 掐掉首尾静音（|s| < 10^(dB/20)）；两端各留 pad 秒，避免起音被削。全是静音 → 返回空 */
export function trimSilence(samples: ArrayLike<number>, thresholdDb = -40, pad = 0.002, sampleRate = 22050): Float32Array {
  const threshold = Math.pow(10, thresholdDb / 20)
  let first = -1
  let last = -1
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i]!) >= threshold) {
      if (first < 0) first = i
      last = i
    }
  }
  if (first < 0) return new Float32Array(0)
  const padN = Math.round(pad * sampleRate)
  const a = Math.max(0, first - padN)
  const b = Math.min(samples.length, last + 1 + padN)
  const out = new Float32Array(b - a)
  for (let i = 0; i < out.length; i++) out[i] = samples[a + i] ?? 0
  return out
}

/** 首尾线性淡入 / 淡出（秒）：外部音频的开头 / 结尾常有直流突跳或截断 */
export function fadeEdges(samples: ArrayLike<number>, seconds: number, sampleRate = 22050): Float32Array {
  const out = Float32Array.from(samples)
  const n = Math.min(Math.floor(out.length / 2), Math.round(seconds * sampleRate))
  for (let i = 0; i < n; i++) {
    const k = (i + 1) / (n + 1)
    out[i] = (out[i] ?? 0) * k
    out[out.length - 1 - i] = (out[out.length - 1 - i] ?? 0) * k
  }
  return out
}

/** WAV 解码结果：info 头信息、samples 单声道浮点（多声道取首声道）、data = 文件里的 PCM 字节视图（哈希用） */
export interface DecodedWav {
  info: WavInfo
  samples: Float32Array
  data: Uint8Array
}

/** 解码 16 位 PCM WAV（按块遍历找 fmt / data；非 RIFF/WAVE、非 16 位抛错） */
export function decodeWav(bytes: Uint8Array): DecodedWav {
  const rd = (off: number, n: number): string => {
    let s = ''
    for (let i = 0; i < n; i++) s += String.fromCharCode(bytes[off + i]!)
    return s
  }
  const u16 = (off: number): number => bytes[off]! | (bytes[off + 1]! << 8)
  const u32 = (off: number): number => ((bytes[off]! | (bytes[off + 1]! << 8) | (bytes[off + 2]! << 16) | (bytes[off + 3]! << 24)) >>> 0)
  if (bytes.length < 12 || rd(0, 4) !== 'RIFF' || rd(8, 4) !== 'WAVE') throw new Error('not a RIFF/WAVE file')
  let off = 12
  let rate = 0
  let bits = 0
  let channels = 0
  let data: Uint8Array | null = null
  while (off + 8 <= bytes.length) {
    const id = rd(off, 4)
    const len = u32(off + 4)
    if (id === 'fmt ') {
      channels = u16(off + 10)
      rate = u32(off + 12)
      bits = u16(off + 22)
    } else if (id === 'data') {
      data = bytes.subarray(off + 8, Math.min(bytes.length, off + 8 + len))
      break
    }
    off += 8 + len + (len & 1)
  }
  if (!data) throw new Error('WAV has no data chunk')
  if (bits !== 16) throw new Error(`only 16-bit PCM WAV is supported (got ${bits})`)
  if (!(channels >= 1)) throw new Error(`bad channel count ${channels}`)
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const n = Math.floor(data.length / 2 / channels)
  const samples = new Float32Array(n)
  for (let i = 0; i < n; i++) samples[i] = dv.getInt16(i * 2 * channels, true) / 32768
  return { info: { sampleRate: rate, channels, bits, dataBytes: data.length }, samples, data }
}
