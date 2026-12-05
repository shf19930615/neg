import { describe, expect, it } from 'vitest'
import { synthAudio } from '@neg/engine'
import { WebAudio, type AudioBufferLike, type AudioBufferSourceLike, type AudioContextLike, type GainLike, type AudioNodeLike } from '../src'

// ── 假 AudioContext：记录建图 / 播放调用 ─────────────────────────────────────
class FakeContext implements AudioContextLike {
  state: 'suspended' | 'running' | 'closed' = 'suspended'
  sampleRate = 8000
  currentTime = 0
  destination: AudioNodeLike = {}
  buffers: AudioBufferLike[] = []
  sources: FakeSource[] = []
  gains: FakeGain[] = []
  resumes = 0
  createBuffer(_channels: number, length: number): AudioBufferLike {
    const data = new Float32Array(length)
    const buf: AudioBufferLike = { duration: length / this.sampleRate, getChannelData: () => data }
    this.buffers.push(buf)
    return buf
  }
  createBufferSource(): AudioBufferSourceLike {
    const s = new FakeSource()
    this.sources.push(s)
    return s
  }
  createGain(): GainLike {
    const g: FakeGain = new FakeGain()
    g.gain.value = 1
    this.gains.push(g)
    return g
  }
  async resume(): Promise<void> {
    this.resumes++
    this.state = 'running'
  }
}
class FakeSource implements AudioBufferSourceLike {
  buffer: AudioBufferLike | null = null
  loop = false
  connected: AudioNodeLike[] = []
  started = 0
  stopped = 0
  connect(node: AudioNodeLike): void {
    this.connected.push(node)
  }
  start(): void {
    this.started++
  }
  stop(): void {
    this.stopped++
  }
}
class FakeGain implements GainLike {
  gain = { value: 1 }
  connected: AudioNodeLike[] = []
  connect(node: AudioNodeLike): void {
    this.connected.push(node)
  }
  disconnect(): void {
    this.connected = []
  }
}

describe('WebAudio 桥', () => {
  it('load 带采样率：与 AudioContext 不同就重采样（22050 → 48000 不再快 2.18 倍）；不带则当作 ctx 采样率', async () => {
    const ctx = new FakeContext()
    ctx.sampleRate = 48000
    const audio = new WebAudio({ context: () => ctx })
    audio.load('a', synthAudio({ seconds: 0.1, kind: 'sine', freq: 440, sampleRate: 22050 }), 22050) // unlock 前暂存
    await audio.unlock()
    const a = ctx.buffers.find((b) => Math.abs(b.duration - 0.1) < 1e-6)
    expect(a).toBeDefined()
    expect(a!.getChannelData(0).length).toBe(Math.round((0.1 * 22050 * 48000) / 22050))
    audio.load('b', synthAudio({ seconds: 0.1, kind: 'sine', freq: 440, sampleRate: 48000 }))
    expect(ctx.buffers.at(-1)!.getChannelData(0).length).toBe(4800)
    audio.load('c', new Float32Array([1, 0.5, 0]), 48000)
    expect(ctx.buffers.at(-1)!.getChannelData(0).length).toBe(3)
  })

  it('unlock 建图（master → destination，sfx / music → master）；unlock 前 load 暂存、play 不发声', async () => {
    const ctx = new FakeContext()
    const audio = new WebAudio({ context: () => ctx, volume: { sfx: 0.25 }, muted: { music: true } })
    expect([audio.ready, audio.state]).toEqual([false, 'none'])
    const samples = synthAudio({ seconds: 0.01, kind: 'square', freq: 440, sampleRate: 8000 })
    audio.load('hit', samples)
    expect([audio.has('hit'), audio.keys(), ctx.buffers.length]).toEqual([true, ['hit'], 0]) // 暂存
    audio.play('hit')
    expect(ctx.sources).toHaveLength(0)
    expect(await audio.unlock()).toBe(true)
    expect([audio.ready, audio.state, ctx.resumes]).toEqual([true, 'running', 1])
    expect(ctx.buffers).toHaveLength(1) // 暂存的样本已建 AudioBuffer
    expect(ctx.gains).toHaveLength(3) // master + sfx + music
    const [master, sfx, music] = ctx.gains as [FakeGain, FakeGain, FakeGain]
    expect([master.connected[0], sfx.connected[0], music.connected[0]]).toEqual([ctx.destination, master, master])
    expect([master.gain.value, sfx.gain.value, music.gain.value]).toEqual([1, 0.25, 0]) // music 静音 → 0
    expect(await audio.unlock()).toBe(true) // 幂等
    expect(ctx.resumes).toBe(1)
  })

  it('play 走对应总线；静音 / 音量 0 / 缺 key / 未解锁都不播；bgm 循环与切换', async () => {
    const ctx = new FakeContext()
    const audio = new WebAudio({ context: () => ctx })
    const beep = synthAudio({ seconds: 0.01, kind: 'sine', freq: 880, sampleRate: 8000 })
    await audio.unlock()
    audio.load('beep', beep)
    audio.load('loop', beep)
    audio.play('beep')
    audio.play('beep', 'music')
    audio.play('missing')
    expect([audio.played, ctx.sources.length]).toEqual([2, 2])
    const [s1, s2] = ctx.sources as [FakeSource, FakeSource]
    const [, sfx, music] = ctx.gains as [FakeGain, FakeGain, FakeGain]
    expect([s1.connected[0], s2.connected[0]]).toEqual([sfx, music])
    expect(s1.started).toBe(1)
    // 静音 sfx → 不播
    audio.mute('sfx', true)
    audio.play('beep')
    expect(audio.played).toBe(2)
    expect(sfx.gain.value).toBe(0)
    audio.mute('sfx', false)
    // 音量 0 → 不播；恢复 → 播
    audio.setVolume('sfx', 0)
    audio.play('beep')
    expect(audio.played).toBe(2)
    audio.setVolume('sfx', 0.5)
    audio.play('beep')
    expect([audio.played, sfx.gain.value]).toEqual([3, 0.5])
    // master 静音 → 全部不播，且 master 增益 0
    audio.mute('master', true)
    audio.play('beep', 'music')
    expect([audio.played, (ctx.gains[0] as FakeGain).gain.value]).toEqual([3, 0])
    audio.mute('master', false)
    // 非法总线 / 超范围音量
    audio.setVolume('nope', 1)
    audio.mute('nope', true)
    audio.setVolume('sfx', 7)
    expect(sfx.gain.value).toBe(1)
    // bgm：循环、走 music 总线；切换时停旧源；null 停
    audio.bgm('loop')
    const bgm1 = ctx.sources[ctx.sources.length - 1] as FakeSource
    expect([bgm1.loop, bgm1.connected[0], audio.bgmName]).toEqual([true, music, 'loop'])
    audio.bgm('loop')
    expect(bgm1.stopped).toBe(1) // 同名也重头播放（请求方负责去重）
    audio.bgm(null)
    expect([audio.bgmName, (ctx.sources[ctx.sources.length - 1] as FakeSource).stopped]).toEqual([null, 1])
    audio.bgm('missing')
    expect(audio.bgmName).toBe('missing')
    audio.destroy()
    expect([audio.ready, ctx.gains[0]!.connected.length]).toEqual([false, 0])
  })

  it('工厂抛错（没有 AudioContext）→ unlock 返回 false', async () => {
    const audio = new WebAudio({ context: () => { throw new Error('no AudioContext') } })
    expect(await audio.unlock()).toBe(false)
    audio.load('x', new Float32Array(4))
    audio.play('x')
    expect(audio.played).toBe(0)
  })
})
