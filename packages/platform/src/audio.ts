import { resampleAudio, type AudioBridge, type Bus } from '@neg/engine'

/**
 * WebAudio 桥：总线增益图（source → bus gain → master gain → destination）。
 * 必须在用户手势里 unlock()（浏览器 autoplay 策略）；之前 load() 的样本先暂存，unlock 后再建 AudioBuffer。
 * 全部经结构化接口（AudioContextLike），Node 里用假上下文即可测试。
 */

export interface AudioBufferLike {
  duration: number
  getChannelData(channel: number): Float32Array
}

export interface AudioBufferSourceLike {
  buffer: AudioBufferLike | null
  loop: boolean
  connect(node: AudioNodeLike): void
  start(): void
  stop(): void
}

export interface GainLike {
  gain: { value: number }
  connect(node: AudioNodeLike): void
  disconnect(): void
}

export type AudioNodeLike = object

export interface AudioContextLike {
  state: 'suspended' | 'running' | 'closed'
  sampleRate: number
  currentTime: number
  readonly destination: AudioNodeLike
  resume(): Promise<void>
  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike
  createBufferSource(): AudioBufferSourceLike
  createGain(): GainLike
}

export type AudioContextFactory = () => AudioContextLike

export interface WebAudioOptions {
  context?: AudioContextFactory
  volume?: Partial<Record<Bus, number>>
  muted?: Partial<Record<Bus, boolean>>
}

const BUS_ORDER: Bus[] = ['master', 'sfx', 'music']

export class WebAudio implements AudioBridge {
  private ctx: AudioContextLike | null = null
  private master: GainLike | null = null
  private readonly gains = new Map<Bus, GainLike>()
  private readonly buffers = new Map<string, AudioBufferLike>()
  private readonly pending = new Map<string, { samples: Float32Array; sampleRate?: number }>()
  private readonly volume: Record<Bus, number> = { master: 1, sfx: 0.8, music: 0.5 }
  private readonly muted: Record<Bus, boolean> = { master: false, sfx: false, music: false }
  private bgmSource: AudioBufferSourceLike | null = null
  private bgmKey: string | null = null
  private readonly factory: AudioContextFactory
  private playedCount = 0

  constructor(opts: WebAudioOptions = {}) {
    this.factory = opts.context ?? browserAudioContext
    Object.assign(this.volume, opts.volume)
    Object.assign(this.muted, opts.muted)
  }

  get ready(): boolean {
    return this.ctx !== null && this.ctx.state === 'running'
  }
  get state(): string {
    return this.ctx?.state ?? 'none'
  }
  /** 实际交给上下文的播放次数（测试 / HUD） */
  get played(): number {
    return this.playedCount
  }
  get bgmName(): string | null {
    return this.bgmKey
  }
  keys(): string[] {
    return [...this.buffers.keys(), ...this.pending.keys()].sort()
  }

  /** 建图 + resume；须在用户手势里调用。返回是否可用。 */
  async unlock(): Promise<boolean> {
    if (!this.ctx) {
      try {
        this.ctx = this.factory()
      } catch {
        return false
      }
      this.master = this.ctx.createGain()
      this.master.connect(this.ctx.destination)
      for (const bus of BUS_ORDER) {
        if (bus === 'master') continue
        const g = this.ctx.createGain()
        g.connect(this.master)
        this.gains.set(bus, g)
      }
      this.applyGains()
      for (const [key, p] of this.pending) this.register(key, p.samples, p.sampleRate)
      this.pending.clear()
    }
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume()
      } catch {
        /* 用户手势不足：下次再试 */
      }
    }
    return this.ready
  }

  /**
   * 注册一段单声道样本（L0 synthAudio 的输出，或 WAV 解码结果）。unlock 前调用会暂存。
   * sampleRate = 样本的真实采样率；与 AudioContext 不同时线性重采样 —— 不传则当作已是 ctx 采样率
   * （曾不传：22050 Hz 合成的音效按 48000 播，快了 2.18 倍）。
   */
  load(key: string, samples: Float32Array, sampleRate?: number): void {
    if (!this.ctx) {
      this.pending.set(key, { samples, sampleRate })
      return
    }
    this.register(key, samples, sampleRate)
  }

  private register(key: string, samples: Float32Array, sampleRate?: number): void {
    const ctx = this.ctx!
    const data = sampleRate !== undefined && sampleRate !== ctx.sampleRate ? resampleAudio(samples, sampleRate, ctx.sampleRate) : samples
    const buf = ctx.createBuffer(1, data.length, ctx.sampleRate)
    buf.getChannelData(0).set(data)
    this.buffers.set(key, buf)
  }

  has(key: string): boolean {
    return this.buffers.has(key) || this.pending.has(key)
  }

  play(key: string, bus: Bus = 'sfx'): void {
    const ctx = this.ctx
    const buf = this.buffers.get(key)
    if (!ctx || !buf || !this.ready) return
    if (this.muted.master || this.muted[bus]) return
    if (bus !== 'master' && this.volume[bus] <= 0) return // 听不见的就不建源
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.connect(bus === 'master' ? this.master! : (this.gains.get(bus) ?? this.master!))
    src.start()
    this.playedCount++
  }

  bgm(key: string | null): void {
    const ctx = this.ctx
    if (this.bgmSource) {
      try {
        this.bgmSource.stop()
      } catch {
        /* 尚未 start */
      }
      this.bgmSource = null
    }
    this.bgmKey = key
    if (!key || !ctx) return
    const buf = this.buffers.get(key)
    if (!buf) return
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.loop = true
    src.connect(this.gains.get('music') ?? this.master!)
    src.start()
    this.bgmSource = src
  }

  setVolume(bus: string, v: number): void {
    if (!this.isBus(bus)) return
    this.volume[bus] = Math.max(0, Math.min(1, v))
    this.applyGains()
  }

  mute(bus: string, m: boolean): void {
    if (!this.isBus(bus)) return
    this.muted[bus] = m
    this.applyGains()
  }

  private applyGains(): void {
    if (this.master) this.master.gain.value = this.muted.master ? 0 : this.volume.master
    for (const [bus, g] of this.gains) g.gain.value = this.muted[bus] ? 0 : this.volume[bus]
  }

  private isBus(b: string): b is Bus {
    return (BUS_ORDER as string[]).includes(b)
  }

  destroy(): void {
    this.bgm(null)
    for (const g of this.gains.values()) g.disconnect()
    this.master?.disconnect()
    this.gains.clear()
    this.buffers.clear()
    this.ctx = null
    this.master = null
  }
}

/** 默认工厂（浏览器）：AudioContext 经结构化类型转接 */
export function browserAudioContext(): AudioContextLike {
  const Ctor = (globalThis as unknown as { AudioContext?: new () => unknown }).AudioContext
  if (!Ctor) throw new Error('AudioContext unavailable')
  return new Ctor() as AudioContextLike
}
