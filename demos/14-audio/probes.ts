import {
  BUSES, SilentAudio, audioSettings, audioSinkOf, attachAudio, defaultAudioSettings, defineProbe, effectiveVolume, requestBgm, setMuted, setVolume,
  Text, UiRect, Visual,
  type AudioLogEntry, type AudioOp, type AudioSettings, type AudioBridge, type Bus, type PartialAudioSettings, type Probe, type World,
} from '@neg/engine'
import { tuning } from './demo'

interface S {
  sink: SilentAudio
  metroId: number
}

const setup = (world: World): S => {
  const sink = audioSinkOf(world)
  if (!(sink instanceof SilentAudio)) throw new Error('headless demo must use SilentAudio')
  const board = world.blackboard.get('_board') as { metroId: number }
  return { sink, metroId: board.metroId }
}

/** 本 probe 运行期间新增的日志条数（setup 时记下的基线 = 0，因为每个 probe 是全新世界） */
const key = (down: boolean, button: 'a' | 'b' | 'x' | 'y' | 'start' | 'up' | 'down' | 'left' | 'right', f: number) => ({ f, type: 'key' as const, button, phase: (down ? 'down' : 'up') as 'down' | 'up' })

export const probes: Probe<S>[] = [
  defineProbe({
    id: 'locked_until_gesture',
    ticks: 20,
    setup,
    expect: (s, t) => {
      const tt = tuning(t.world)
      t.falsy(t.world.blackboard.get('audioUnlocked'), '没有任何手势 → 未解锁（autoplay 策略）')
      const requests = t.eventCount('sfx')
      t.eq(requests, Math.ceil(20 / tt.audio.metroEvery), '节拍器每 15 tick 请求一次：20 tick 内 2 次')
      t.eq(Number(t.world.blackboard.get('audioDropped')), requests, '未解锁 → 全部丢弃')
      t.eq(Number(t.world.blackboard.get('audioPlayed')), 0, '播放数 0')
      t.eq(s.sink.plays(), 0, 'sink 没有收到任何 play')
      t.eq(s.sink.log.length, 6, 'attachAudio 同步了 3 条总线的 volume + mute')
      t.eq(t.world.blackboard.get('_sink'), 'SilentAudio', 'HUD sink 名（私有键，不进哈希）')
      t.eq(t.world.blackboard.get('bgm'), null, '没有 bgm')
    },
  }),
  defineProbe({
    id: 'unlock_and_play',
    ticks: 30,
    setup,
    inputs: [key(true, 'a', 3), key(false, 'a', 4)],
    expect: (s, t) => {
      t.truthy(t.world.blackboard.get('audioUnlocked'), '第一次按键 = 手势 → 解锁')
      const requests = t.eventCount('sfx')
      const played = Number(t.world.blackboard.get('audioPlayed'))
      const dropped = Number(t.world.blackboard.get('audioDropped'))
      t.eq(requests, 3, '请求：tick(step 1) + jump(step 3) + tick(step 16)')
      t.eq([played, dropped], [2, 1], '解锁后的 2 次播放，解锁前的 1 次丢弃')
      t.eq(s.sink.plays(), played, 'SilentAudio 日志数 = 播放数')
      t.eq(requests, played + dropped, 'sfx 事件数 = 播放 + 丢弃')
      t.eq([s.sink.plays('jump'), s.sink.plays('tick')], [1, 1], 'jump 与 tick 各一次')
      t.eq(s.sink.log.filter((e) => e.op === 'play').map((e) => e.bus), ['sfx', 'sfx'], '都走 sfx 总线')
      t.eq(t.world.blackboard.get('volSfx'), 0.8, 'sfx 音量来自 tuning')
      const padRow = t.world.blackboard.get('_board') as { pads: Array<{ key: string; flash: number }> }
      t.eq(padRow.pads.map((p) => p.key), ['jump', 'coin', 'hit', 'blip'], '四个触控板')
      t.eq(t.world.blackboard.get('pads'), 4, 'HUD pads')
      const metro = t.world.get(s.metroId, Visual)!
      t.gte(metro.scale, 1, '节拍器脉冲已回落到 1')
    },
  }),
  defineProbe({
    id: 'mute_volume_bgm',
    ticks: 40,
    setup,
    inputs: [key(true, 'start', 2), key(false, 'start', 3), key(true, 'y', 4), key(false, 'y', 5), key(true, 'b', 6), key(false, 'b', 7), key(true, 'up', 10), key(false, 'up', 11), key(true, 'left', 13), key(false, 'left', 14), key(false, 'start', 35), key(true, 'start', 35), key(true, 'a', 37), key(false, 'a', 38)],
    expect: (s, t) => {
      const tt = tuning(t.world)
      t.truthy(t.world.blackboard.get('audioUnlocked'), 'Start 键也是手势 → 解锁')
      // 静音 sfx 期间：tick ×2、hit 全部丢弃，sink 无 play 日志
      t.eq(s.sink.log.filter((e) => e.op === 'play').length, 1, '只有解除静音后的 jump 播放过一次')
      t.eq(s.sink.plays('jump'), 1, '静音解除后 a → jump')
      t.eq([s.sink.plays('tick'), s.sink.plays('hit')], [0, 0], '静音后无日志')
      t.falsy(t.world.blackboard.get('mutedSfx'), 'HUD mutedSfx（已解除）')
      t.eq(s.sink.entries('mute').filter((e) => e.bus === 'sfx').map((e) => e.value), [false, true, false], 'sink 收到 sfx 静音 true 再 false')
      const requests = t.eventCount('sfx')
      const played = Number(t.world.blackboard.get('audioPlayed'))
      t.eq(requests, played + Number(t.world.blackboard.get('audioDropped')), 'sfx 事件数 = 播放 + 丢弃')
      t.eq(requests, 3 + 1 + 1, 'tick(step 1/16/31) + hit(step 4) + jump(step 37)')
      // 音量：↑ master 0.8 → 0.9；← music 0.5 → 0.4
      const v = audioSettings(t.world)
      t.near(v.volume.master, tt.audio.volume.master + tt.audio.step, 1e-9, 'master +0.1')
      t.near(v.volume.music, tt.audio.volume.music - tt.audio.step, 1e-9, 'music -0.1')
      t.near(Number(t.world.blackboard.get('volMaster')), v.volume.master, 1e-9, 'HUD volMaster')
      t.eq(v.muted.sfx, false, '静音标志')
      // bgm：解锁后 B → 交给 sink；music 标签带 ♪
      t.eq(t.world.blackboard.get('bgm'), 'theme', 'HUD bgm')
      t.eq(s.sink.entries('bgm').map((e) => e.key), ['theme'], 'sink 收到一次 bgm')
      const board = t.world.blackboard.get('_board') as { bars: Record<Bus, { label: number; fill: number }> }
      t.truthy(t.world.get(board.bars.music.label, Text)!.text.includes('♪'), 'music 条标签显示 ♪')
      t.truthy(t.world.get(board.bars.sfx.label, Text)!.text.includes('0.80'), 'sfx 条标签显示音量')
      t.eq(t.world.get(board.bars.master.fill, UiRect)!.w, Math.round(v.volume.master * tt.bars.maxW), '条宽 = 音量 × maxW')
    },
  }),
  defineProbe({
    id: 'audio_api',
    ticks: 1,
    setup,
    expect: (s, t) => {
      const tt = tuning(t.world)
      const bus: Bus = 'music'
      t.eq(BUSES, ['master', 'sfx', 'music'], '三条总线')
      t.eq(defaultAudioSettings(), { volume: { master: 1, sfx: 0.8, music: 0.5 }, muted: { master: false, sfx: false, music: false } }, '默认设置')
      const settings: AudioSettings = audioSettings(t.world)
      t.eq(settings.volume, tt.audio.volume, 'demo 设置来自 tuning')
      t.near(effectiveVolume(settings, 'sfx'), tt.audio.volume.master * tt.audio.volume.sfx, 1e-9, '有效音量 = master × bus')
      t.near(effectiveVolume(settings, bus), tt.audio.volume.master * tt.audio.volume.music, 1e-9, 'music 有效音量')
      const sink: AudioBridge = audioSinkOf(t.world)
      t.truthy(sink instanceof SilentAudio, '默认 sink 是 SilentAudio')
      t.eq(s.sink.entries('volume').map((e) => [e.bus, e.value]), [['master', tt.audio.volume.master], ['sfx', tt.audio.volume.sfx], ['music', tt.audio.volume.music]], 'attach 时把音量同步给 sink')
      t.eq(s.sink.entries('mute').length, 3, 'attach 时把静音同步给 sink')
      setVolume(t.world, 'master', 2)
      t.eq(audioSettings(t.world).volume.master, 1, '音量钳位到 1')
      setVolume(t.world, 'master', -1)
      t.eq([audioSettings(t.world).volume.master, effectiveVolume(audioSettings(t.world), 'sfx')], [0, 0], '音量钳位到 0，有效音量 0')
      setVolume(t.world, 'master', tt.audio.volume.master)
      setMuted(t.world, 'music', true)
      const last: AudioLogEntry = s.sink.log[s.sink.log.length - 1]!
      t.eq([last.op, last.bus, last.value], ['mute', 'music', true], 'setMuted 交给 sink')
      t.eq(effectiveVolume(audioSettings(t.world), 'music'), 0, 'music 静音 → 0')
      setMuted(t.world, 'music', false)
      // bgm 未解锁：只记请求，不交给 sink
      requestBgm(t.world, 'x')
      t.world.step()
      t.eq([t.world.blackboard.get('bgm'), s.sink.entries('bgm').length], ['x', 0], '未解锁：bgm 请求已记但未交付')
      requestBgm(t.world, null)
      // 全新 SilentAudio 的方法
      const fresh = new SilentAudio()
      fresh.play('k', 'music')
      fresh.bgm(null)
      fresh.setVolume('master', 1)
      fresh.mute('sfx', false)
      const ops: AudioOp[] = fresh.log.map((e) => e.op)
      t.eq(ops, ['play', 'bgm', 'volume', 'mute'], '日志四种操作')
      t.eq([fresh.plays('k'), fresh.plays('nope')], [1, 0], 'plays(key) / plays(未知)')
      t.eq(fresh.entries('bgm'), [{ op: 'bgm' }], 'entries(op)；bgm(null) 记为没有 key 字段（= 停止）')
      t.eq(Object.keys(fresh.entries('play')[0]!), ['op', 'key', 'bus'], 'play 日志字段')
      fresh.clear()
      t.eq(fresh.log.length, 0, 'clear')
      // attachAudio 换 sink 并重置为默认设置
      const another = new SilentAudio()
      const initial: PartialAudioSettings = { volume: { music: 0.1 } }
      attachAudio(t.world, another, initial)
      t.truthy(audioSinkOf(t.world) === another, 'attachAudio 换 sink')
      t.eq([audioSettings(t.world).volume.master, audioSettings(t.world).volume.music], [1, 0.1], '设置重置为默认 + 覆盖')
      t.eq(another.log.length, 6, '新 sink 同步 3 volume + 3 mute')
    },
  }),
]
