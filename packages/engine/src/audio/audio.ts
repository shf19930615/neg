import type { ButtonName } from '../input/input'
import { defineSystem, type System, type World } from '../world'

/**
 * 音频（L0 纯逻辑）：游戏只"请求"声音（requestSfx / requestBgm），audioSystem 每 tick 按总线音量 / 静音 / 解锁状态决定是否交给 AudioBridge。
 * AudioBridge 是结构接口（L0 权威定义，platform 实现它）：无头用 SilentAudio（记录日志供 probe 断言），浏览器用 platform 的 WebAudio。
 * 计数 / bgm / 解锁 / 设置都是 blackboard 公开键（进哈希、进快照：restore 后音频状态与逻辑状态一起回退）；
 * 只有 sink、待处理队列和累计衰减在 `_audio` 私有键里（不进哈希）。
 */

export const BUSES = ['master', 'sfx', 'music'] as const
export type Bus = (typeof BUSES)[number]

export interface AudioBridge {
  /** bus 默认 'sfx' */
  play(key: string, bus?: Bus): void
  bgm(key: string | null): void
  setVolume(bus: Bus, v: number): void
  mute(bus: Bus, m: boolean): void
}

export interface AudioSettings {
  volume: Record<Bus, number>
  muted: Record<Bus, boolean>
}

export function defaultAudioSettings(): AudioSettings {
  return { volume: { master: 1, sfx: 0.8, music: 0.5 }, muted: { master: false, sfx: false, music: false } }
}

export type AudioOp = 'play' | 'bgm' | 'volume' | 'mute'

/** 初始设置：每条总线可单独覆盖 */
export interface PartialAudioSettings {
  volume?: Partial<Record<Bus, number>>
  muted?: Partial<Record<Bus, boolean>>
}

export interface AudioLogEntry {
  op: AudioOp
  key?: string
  bus?: Bus
  value?: number | boolean
}

/** 无头 / 测试用 sink：什么都不播，只记日志 */
export class SilentAudio implements AudioBridge {
  readonly log: AudioLogEntry[] = []

  play(key: string, bus: Bus = 'sfx'): void {
    this.log.push({ op: 'play', key, bus })
  }
  bgm(key: string | null): void {
    this.log.push(key === null ? { op: 'bgm' } : { op: 'bgm', key }) // 没有 key 字段 = 停止
  }
  setVolume(bus: Bus, v: number): void {
    this.log.push({ op: 'volume', bus, value: v })
  }
  mute(bus: Bus, m: boolean): void {
    this.log.push({ op: 'mute', bus, value: m })
  }
  /** play 日志条数（可按 key 过滤） */
  plays(key?: string): number {
    return this.log.filter((e) => e.op === 'play' && (key === undefined || e.key === key)).length
  }
  /** 某类操作的日志 */
  entries(op: AudioOp): AudioLogEntry[] {
    return this.log.filter((e) => e.op === op)
  }
  clear(): void {
    this.log.length = 0
  }
}

/** 私有运行态（不进哈希）：sink、待处理队列、bgm 脏标记 */
interface AudioRuntime {
  sink: AudioBridge
  queue: Array<{ key: string; bus: Bus }>
  bgmDirty: boolean
}

const KEY = '_audio'

function runtime(world: World): AudioRuntime {
  let r = world.blackboard.get(KEY) as AudioRuntime | undefined
  if (!r) {
    r = { sink: new SilentAudio(), queue: [], bgmDirty: false }
    world.blackboard.set(KEY, r)
    const d = defaultAudioSettings()
    world.blackboard.set('audioVolume', d.volume)
    world.blackboard.set('audioMuted', d.muted)
    world.blackboard.set('audioPlayed', 0)
    world.blackboard.set('audioDropped', 0)
    world.blackboard.set('bgm', null)
    world.blackboard.set('audioUnlocked', false)
  }
  return r
}

/** 接入 sink 与初始设置（场景 setup 里调用；浏览器壳在 ready 后用平台音频替换 sink）：三条总线的音量 / 静音全部同步给 sink */
export function attachAudio(world: World, sink: AudioBridge, settings: PartialAudioSettings = {}): void {
  const r = runtime(world)
  const d = defaultAudioSettings()
  world.blackboard.set('audioVolume', { ...d.volume, ...settings.volume })
  world.blackboard.set('audioMuted', { ...d.muted, ...settings.muted })
  r.sink = sink
  const vol = world.blackboard.get('audioVolume') as Record<Bus, number>
  const muted = world.blackboard.get('audioMuted') as Record<Bus, boolean>
  for (const bus of BUSES) {
    sink.setVolume(bus, vol[bus])
    sink.mute(bus, muted[bus])
  }
}

/** 只换 sink（保留设置与计数） */
export function setAudioBridge(world: World, sink: AudioBridge): void {
  runtime(world).sink = sink
}

/** 当前 sink（测试 / 壳读取） */
export function audioSinkOf(world: World): AudioBridge {
  return runtime(world).sink
}

/** 请求播放一个音效（入队，audioSystem 在本 tick 末尾统一处理） */
export function requestSfx(world: World, key: string, bus: Bus = 'sfx'): void {
  runtime(world).queue.push({ key, bus })
}

/** 请求切换 / 停止背景音乐（null = 停） */
export function requestBgm(world: World, key: string | null): void {
  const r = runtime(world)
  if (world.blackboard.get('bgm') === key) return
  world.blackboard.set('bgm', key)
  r.bgmDirty = true
}

/** 某总线的有效音量 = master × 该总线；任一静音则为 0 */
export function effectiveVolume(settings: AudioSettings, bus: Bus): number {
  if (settings.muted.master || settings.muted[bus]) return 0
  return clamp01(settings.volume.master * settings.volume[bus])
}

export function setVolume(world: World, bus: Bus, v: number): void {
  const vol = { ...(world.blackboard.get('audioVolume') as Record<Bus, number>) }
  vol[bus] = clamp01(v)
  world.blackboard.set('audioVolume', vol)
  runtime(world).sink.setVolume(bus, vol[bus])
}

export function setMuted(world: World, bus: Bus, m: boolean): void {
  const muted = { ...(world.blackboard.get('audioMuted') as Record<Bus, boolean>) }
  muted[bus] = m
  world.blackboard.set('audioMuted', muted)
  runtime(world).sink.mute(bus, m)
}

/** 当前音量 / 静音（纯数据副本） */
export function audioSettings(world: World): AudioSettings {
  return { volume: { ...(world.blackboard.get('audioVolume') as Record<Bus, number>) }, muted: { ...(world.blackboard.get('audioMuted') as Record<Bus, boolean>) } }
}

/**
 * 音频系统（放在场景 systems 最后）：
 * - 解锁：首次任一按钮 / 指针按下（autoplay 策略：浏览器要求用户手势后才能出声）；`autoUnlock` 跳过
 * - 音效：队列里每条按 (key, bus) 的有效音量决定交给 sink 或丢弃（音量 0 / 未解锁 = 丢弃）
 * - bgm：变化时交给 sink（未解锁也记下，解锁后补发）
 */
export function audioSystem(opts: { autoUnlock?: boolean } = {}): System {
  return defineSystem('sim', 'audio', (world) => {
    const r = runtime(world)
    if (!world.blackboard.get('audioUnlocked')) {
      const inp = world.input
      const gesture = inp.pointers.some((p) => p.pressed) || (Object.keys(inp.pressed) as ButtonName[]).some((b) => inp.pressed[b])
      if (opts.autoUnlock || gesture) {
        world.blackboard.set('audioUnlocked', true)
        r.bgmDirty = world.blackboard.get('bgm') !== null
      }
    }
    const settings = audioSettings(world)
    let played = Number(world.blackboard.get('audioPlayed'))
    let dropped = Number(world.blackboard.get('audioDropped'))
    for (const req of r.queue) {
      if (world.blackboard.get('audioUnlocked') && effectiveVolume(settings, req.bus) > 0) {
        r.sink.play(req.key, req.bus)
        played++
      } else dropped++
    }
    r.queue.length = 0
    if (r.bgmDirty && world.blackboard.get('audioUnlocked')) {
      r.sink.bgm(world.blackboard.get('bgm') as string | null)
      r.bgmDirty = false
    }
    world.blackboard.set('audioPlayed', played)
    world.blackboard.set('audioDropped', dropped)
  })
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}
