import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadProject, runDemoProbes } from '@neg/core-api'
import { synthAudio, type Bus } from '@neg/engine'
import { WebAudio, browserAudioContext, type AudioBufferLike, type AudioBufferSourceLike, type AudioContextFactory, type AudioContextLike, type GainLike, type AudioNodeLike, type WebAudioOptions } from '@neg/platform'
import type { SoundsData } from '../content'

const DIR = fileURLToPath(new URL('..', import.meta.url))

// ── 假 AudioContext：验证浏览器侧的真实接线（sounds.yaml → synthAudio → WebAudio.load → 按总线建源）──
class FakeCtx implements AudioContextLike {
  state: 'suspended' | 'running' | 'closed' = 'running'
  sampleRate = 22050
  currentTime = 0
  destination: AudioNodeLike = {}
  buffers: AudioBufferLike[] = []
  sources: FakeSrc[] = []
  gains: FakeGain[] = []
  async resume(): Promise<void> {
    this.state = 'running'
  }
  createBuffer(_c: number, length: number): AudioBufferLike {
    const data = new Float32Array(length)
    const buf: AudioBufferLike = { duration: length / this.sampleRate, getChannelData: () => data }
    this.buffers.push(buf)
    return buf
  }
  createBufferSource(): AudioBufferSourceLike {
    const s = new FakeSrc()
    this.sources.push(s)
    return s
  }
  createGain(): GainLike {
    const g = new FakeGain()
    this.gains.push(g)
    return g
  }
}
class FakeSrc implements AudioBufferSourceLike {
  buffer: AudioBufferLike | null = null
  loop = false
  to: GainLike[] = []
  started = 0
  connect(node: AudioNodeLike): void {
    this.to.push(node as GainLike)
  }
  start(): void {
    this.started++
  }
  stop(): void {}
}
class FakeGain implements GainLike {
  gain = { value: 1 }
  connect(): void {}
  disconnect(): void {}
}

describe('14-audio probes', () => {
  it('全部 probe 通过且两次哈希一致', async () => {
    const p = await loadProject(DIR)
    const report = runDemoProbes(p.demo!, { data: p.content, components: p.components })
    expect(report.ok, JSON.stringify(report.probes.map((r) => ({ id: r.a.id, assertions: r.a.assertions, errors: r.a.errors })))).toBe(true)
  })

  it('WebAudio 收到 sounds.yaml 的全部样本；play 按总线建源；Node 里没有 AudioContext', async () => {
    const p = await loadProject(DIR)
    const sounds = p.content['sounds'] as SoundsData
    const ctx = new FakeCtx()
    const factory: AudioContextFactory = () => ctx
    const opts: WebAudioOptions = { context: factory, volume: { sfx: 0.3 } }
    const audio = new WebAudio(opts)
    expect(await audio.unlock()).toBe(true)
    for (const [key, spec] of Object.entries(sounds)) audio.load(key, synthAudio(spec))
    expect(audio.keys()).toEqual(Object.keys(sounds).sort())
    expect(ctx.buffers.length).toBe(Object.keys(sounds).length)
    const buses: Bus[] = ['sfx', 'music']
    for (const key of Object.keys(sounds)) {
      for (const bus of buses) audio.play(key, bus)
    }
    const n = Object.keys(sounds).length * buses.length
    expect([audio.played, ctx.sources.length]).toEqual([n, n])
    const [, sfx, music] = ctx.gains as [FakeGain, FakeGain, FakeGain]
    expect([sfx.gain.value, music.gain.value]).toEqual([0.3, 0.5])
    expect(ctx.sources.every((s) => s.started === 1 && (s.to[0] === sfx || s.to[0] === music))).toBe(true)
    audio.bgm('theme')
    expect(ctx.sources[ctx.sources.length - 1]!.loop).toBe(true)
    expect(() => browserAudioContext()).toThrow(/AudioContext/)
  })
})
