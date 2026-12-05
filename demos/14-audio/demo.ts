import {
  BUSES, Position, SilentAudio, Text, UiRect, Visual, audioSettings, audioSinkOf, audioSystem, attachAudio, defineScene, defineSystem, requestBgm, requestSfx,
  setMuted, setVolume, type Bus, type ButtonName, type EntityId, type World,
} from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import type { ComponentDefBase } from '@neg/engine'
import { bots } from './bots'
import { probes } from './probes'
import { view } from './view'
import type { TuningData } from './content'

/**
 * 14-audio —— 声音板：节拍器每 metroEvery tick 请求 tick 音；三个触控板（空格 / C / V 或点击）触发 jump / coin / hit；X（按钮 b）切 bgm；Start 静音 sfx；↑↓ master、←→ music。
 * L0 只"请求"声音，audioSystem（最后一个系统）按解锁 / 音量 / 静音决定交给 sink（无头 = SilentAudio 日志，浏览器 = WebAudio）。
 * 每次请求同时发 `sfx` 事件 → probe 可断言 "sink 日志数 + 丢弃数 = sfx 事件数"。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

const KEY_PADS: Partial<Record<ButtonName, string>> = { a: 'jump', x: 'coin', y: 'hit' }

interface PadView {
  id: EntityId
  key: string
  flash: number
}

interface BoardState {
  pads: PadView[]
  metroId: EntityId
  bars: Record<Bus, { bg: EntityId; fill: EntityId; label: EntityId }>
  prevPlayed: number
}

const BGM_KEY = 'theme'

function state(world: World): BoardState {
  return world.blackboard.get('_board') as BoardState
}

/** 请求一个音效并记事件（事件数 = 请求数；sink 日志数 = 实际播放数） */
function request(world: World, key: string, bus: Bus = 'sfx'): void {
  requestSfx(world, key, bus)
  world.events.emit('sfx', { key, bus })
}

export const scene = defineScene({
  name: '14-audio',
  systems: [
    defineSystem('sim', 'board', (world) => {
      const t = tuning(world)
      const st = state(world)
      const inp = world.input
      // 节拍器
      if (world.tick % t.audio.metroEvery === 0) request(world, 'tick')
      // 按键 → 触控板
      for (const btn of Object.keys(KEY_PADS) as ButtonName[]) {
        if (inp.pressed[btn]) hit(world, KEY_PADS[btn]!)
      }
      // 指针 → 触控板
      for (const p of inp.pointers) {
        if (!p.pressed) continue
        const pad = t.pads.find((r) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h)
        if (pad) hit(world, pad.key)
      }
      // 音量 / 静音 / bgm
      const s = audioSettings(world)
      if (inp.pressed.up) setVolume(world, 'master', s.volume.master + t.audio.step)
      if (inp.pressed.down) setVolume(world, 'master', s.volume.master - t.audio.step)
      if (inp.pressed.right) setVolume(world, 'music', s.volume.music + t.audio.step)
      if (inp.pressed.left) setVolume(world, 'music', s.volume.music - t.audio.step)
      if (inp.pressed.start) setMuted(world, 'sfx', !s.muted.sfx)
      if (inp.pressed.b) requestBgm(world, world.blackboard.get('bgm') === BGM_KEY ? null : BGM_KEY)
      // 视觉镜像（上一 tick 的音频结果：audioSystem 在本系统之后）
      const played = Number(world.blackboard.get('audioPlayed'))
      const metro = world.get(st.metroId, Visual)!
      if (played > st.prevPlayed) metro.scale = 1.8
      st.prevPlayed = played
      metro.scale = Math.max(1, metro.scale * 0.8)
      for (const pad of st.pads) {
        pad.flash = Math.max(0, pad.flash - 0.08)
        const v = world.get(pad.id, Visual)
        if (v) v.scale = 1 + pad.flash
      }
      // 音量条：填充宽度 = 音量 × maxW；静音变红
      const after = audioSettings(world)
      for (const bus of BUSES) {
        const bar = st.bars[bus]
        const muted = after.muted.master || after.muted[bus]
        const fillW = Math.round(after.volume[bus] * t.bars.maxW)
        const fill = world.get(bar.fill, UiRect)
        if (fill) fill.w = Math.max(1, fillW)
        const fp = world.get(bar.fill, Position)
        if (fp) fp.x = t.bars.x + Math.max(1, fillW) / 2 // 左对齐：中心随宽度移动
        const fv = world.get(bar.fill, Visual)
        if (fv) fv.key = muted ? 'barMuted' : 'barFill'
        const label = world.get(bar.label, Text)
        if (label) label.text = `${bus.padEnd(6)} ${after.volume[bus].toFixed(2)}${muted ? '  [muted]' : ''}${bus === 'music' && world.blackboard.get('bgm') ? '  ♪' : ''}`
      }
      // HUD 镜像（sink 名是表现层信息：放私有键，不影响哈希 —— 浏览器是 WebAudio、无头是 SilentAudio）
      world.blackboard.set('_sink', audioSinkOf(world).constructor.name)
      world.blackboard.set('volMaster', after.volume.master)
      world.blackboard.set('volSfx', after.volume.sfx)
      world.blackboard.set('volMusic', after.volume.music)
      world.blackboard.set('mutedSfx', after.muted.sfx)
    }),
    audioSystem(),
  ],
  setup(world) {
    const t = tuning(world)
    const sink = new SilentAudio()
    attachAudio(world, sink, { volume: t.audio.volume })
    const metroId = world.spawnFrom('metro', { Position: { x: 20, y: 20 } })
    world.spawnFrom('label', {
      Position: { x: 32, y: 20 },
      Visual: { key: 'caption', z: 5 },
      Text: { text: 'metronome (plays only when unlocked & audible)', size: 9, color: 0x94a3b8, dx: 0, dy: 0 },
    })
    const pads = t.pads.map((p) => ({ id: world.spawnFrom('pad', { Position: { x: p.x + p.w / 2, y: p.y + p.h / 2 }, Visual: { key: `pad_${p.key}` }, UiRect: { interactive: false, ax: 0.5, ay: 0.5, ox: 0, oy: 0, w: p.w, h: p.h, disabled: false } }), key: p.key, flash: 0 }))
    for (const p of t.pads) {
      world.spawnFrom('label', { Position: { x: p.x + p.w / 2, y: p.y + p.h + 8 }, Text: { text: p.key, size: 10, color: 0xcbd5e1, dx: 0, dy: 0 } })
    }
    const bars = {} as BoardState['bars']
    BUSES.forEach((bus, i) => {
      const y = t.bars.y0 + i * t.bars.gap
      const bg = world.spawnFrom('bar', { Position: { x: t.bars.x + t.bars.maxW / 2, y }, Visual: { key: 'barBg' }, UiRect: { interactive: false, ax: 0.5, ay: 0.5, ox: 0, oy: 0, w: t.bars.maxW, h: t.bars.h, disabled: false } })
      const fill = world.spawnFrom('bar', { Position: { x: t.bars.x + 1, y }, Visual: { key: 'barFill', z: 2 }, UiRect: { interactive: false, ax: 0.5, ay: 0.5, ox: 0, oy: 0, w: 1, h: t.bars.h - 2, disabled: false } })
      const label = world.spawnFrom('label', { Position: { x: t.bars.x + t.bars.maxW + 8, y }, Text: { text: bus, size: 10, color: 0xcbd5e1, dx: 0, dy: 0 } })
      bars[bus] = { bg, fill, label }
    })
    world.blackboard.set('_board', { pads, metroId, bars, prevPlayed: 0 } satisfies BoardState)
    world.blackboard.set('pads', pads.length)
  },
})

function hit(world: World, key: string): void {
  request(world, key)
  const st = state(world)
  const pad = st.pads.find((p) => p.key === key)
  if (pad) pad.flash = 0.5
}

export const components: ComponentDefBase[] = [] // Text / UiRect 是内置组件

export const demo: DemoDef = {
  id: '14-audio',
  title: 'Audio：三总线 / 静音 / 手势解锁 / SilentAudio 日志',
  modules: ['audio', '@neg/platform'],
  components,
  scene,
  view,
  viewSize: { w: 400, h: 300 },
  background: 0x0f1115,
  bots,
  probes,
  // 平衡闭环标准参数：design/constraints.ts 的区间以 runs 5 × 600 tick 的报告为依据
  // 页面验收指南（壳渲染"应看到 / 试一试"，功能验收一键跑 probes）
  guide: {
    shouldSee: ['左上节拍器圆点；三条音量条 master / sfx / music；四个触控板 jump / coin / hit / blip', '未按任何键前节拍器不闪、无声（autoplay 策略：未解锁）'],
    try: [
      {
        do: '按任意键',
        expect: '解锁：节拍器每 15 tick 闪一下并有声音，HUD played 递增',
      },
      {
        do: '空格 / C / V（按钮 a / x / y）或点触控板',
        expect: '对应音效',
      },
      {
        do: 'X（按钮 b）切 bgm',
        expect: '切 bgm（music 条标签出现 ♪）',
      },
      {
        do: 'Esc 或 P（按钮 start）静音 sfx',
        expect: '静音 sfx：sfx 条变红，节拍器停闪',
      },
      {
        do: '↑↓ / ←→',
        expect: 'master / music 音量条变化',
      },
    ],
  },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 42, bot: 'drummer', seed: 1 },
}
