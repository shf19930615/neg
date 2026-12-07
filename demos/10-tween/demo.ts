import { EASE_NAMES, Position, TweenManager, defineScene, defineSystem, sampleTween, tickToSec, tweenFinished, type TweenTrack, type World } from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { round3 } from '../_shared/kit'
import { bots } from './bots'
import { probes } from './probes'
import { view } from './view'
import type { TuningData } from './content'

/**
 * 10-tween —— 31 种缓动画廊（每行 8 个点从左到右循环）+ 黄点的 sequence（右 → 下 → 左）+ 粉点的 repeat+yoyo。
 * TweenManager 放 blackboard 私有键（闭包不进哈希）；被插值的是普通对象，每 tick 镜像进 Position（进哈希）。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

interface GalleryItem {
  id: number
  ease: string
  x0: number
  y: number
  state: { x: number }
}

export const scene = defineScene({
  name: 'tween',
  systems: [
    defineSystem('sim', 'tween', (world, dt) => {
      const m = manager(world)
      m.update(dt)
      const gallery = world.blackboard.get('_gallery') as GalleryItem[] | undefined
      if (gallery) {
        for (const g of gallery) {
          const p = world.get(g.id, Position)
          if (p) p.x = g.x0 + g.state.x
        }
      }
      const seq = world.blackboard.get('_seqState') as { x: number; y: number } | undefined
      const seqId = world.blackboard.get('_seqId') as number | undefined
      if (seq && seqId !== undefined) {
        const p = world.get(seqId, Position)
        if (p) {
          p.x = seq.x
          p.y = seq.y
        }
      }
      const yoyo = world.blackboard.get('_yoyoState') as { x: number } | undefined
      const yoyoId = world.blackboard.get('_yoyoId') as number | undefined
      if (yoyo && yoyoId !== undefined) {
        const p = world.get(yoyoId, Position)
        if (p) p.x = yoyo.x
      }
      world.blackboard.set('active', m.active)
      if (seq) world.blackboard.set('seq', [round3(seq.x), round3(seq.y)])
      if (yoyo) world.blackboard.set('yoyoX', round3(yoyo.x))
    }),
    // 跨存档的补间轨道：值完全由 (轨道, 距起点的时间) 决定 —— 起点在 blackboard（进存档），不需要任何实例状态
    defineSystem('sim', 'track', (world) => {
      const t = tuning(world)
      if (world.input.pressed.a) world.blackboard.set('trackStart', world.tick) // 按 A 重新起跳
      const start = Number(world.blackboard.get('trackStart') ?? 0)
      const track: TweenTrack = { from: t.track.from, to: t.track.to, duration: t.track.duration, repeat: t.track.repeat, yoyo: t.track.yoyo, ease: t.track.ease }
      const time = tickToSec((world.tick - start) % t.track.period)
      const v = sampleTween(track, time)
      const id = world.blackboard.get('_trackId') as number | undefined
      const p = id === undefined ? undefined : world.get(id, Position)
      if (p) p.y = t.track.y + v
      world.blackboard.set('trackValue', round3(v))
      world.blackboard.set('trackDone', tweenFinished(track, time))
    }),
  ],
  setup(world) {
    const t = tuning(world)
    const m = manager(world)
    const gallery: GalleryItem[] = []
    const perRow = Math.ceil(EASE_NAMES.length / t.gallery.rows)
    EASE_NAMES.forEach((ease, i) => {
      const row = Math.floor(i / perRow)
      const col = i % perRow
      const y = t.gallery.y0 + row * t.gallery.spacing
      const x0 = 20 + col * t.gallery.spacing
      const id = world.spawnFrom('dot', { Position: { x: x0, y } })
      const state = { x: 0 }
      m.to({ target: state, to: { x: t.gallery.spacing - 12 }, duration: t.gallery.duration, repeat: Number.POSITIVE_INFINITY, yoyo: true, ease })
      gallery.push({ id, ease, x0, y, state })
      world.spawnFrom('bar', { Position: { x: x0 + (t.gallery.spacing - 12) / 2, y }, Collider: { shape: 'aabb', w: t.gallery.spacing - 12, h: 2, layer: 0, mask: 0 } })
    })
    world.blackboard.set('_gallery', gallery)
    world.blackboard.set('eases', EASE_NAMES.length)
    // sequence：右 → 下 → 左
    const seq = { x: 60, y: 230 }
    const seqId = world.spawnFrom('seqDot', { Position: { x: seq.x, y: seq.y } })
    const step = t.demo.sequenceStep
    m.sequence(
      m.to({ target: seq, to: { x: 340 }, duration: step, ease: 'quadOut' }),
      m.to({ target: seq, to: { y: 280 }, duration: step, ease: 'backOut' }),
      ...m.parallel(m.to({ target: seq, to: { x: 60 }, duration: step, ease: 'quadInOut' })),
    )
    world.blackboard.set('_seqState', seq)
    world.blackboard.set('_seqId', seqId)
    // repeat + yoyo：来回
    const yoyo = { x: 20 }
    const yoyoId = world.spawnFrom('yoyoDot', { Position: { x: 20, y: 270 } })
    m.to({ target: yoyo, to: { x: 360 }, duration: t.demo.yoyoDuration, repeat: Number.POSITIVE_INFINITY, yoyo: true, ease: 'sineInOut' })
    world.blackboard.set('_yoyoState', yoyo)
    world.blackboard.set('_yoyoId', yoyoId)
    // 轨道点（sampleTween）：起点 tick 是公开键，随 save() 走
    const trackId = world.spawnFrom('trackDot', { Position: { x: t.track.x, y: t.track.y } })
    world.blackboard.set('_trackId', trackId)
    world.blackboard.set('trackStart', 0)
    world.blackboard.set('trackValue', 0)
    world.blackboard.set('trackDone', false)
  },
})

function manager(world: World): TweenManager {
  let m = world.blackboard.get('_tween') as TweenManager | undefined
  if (!m) {
    m = new TweenManager()
    world.blackboard.set('_tween', m)
  }
  return m
}

export const demo: DemoDef = {
  id: '10-tween',
  title: 'Tween：31 种缓动 / sequence·parallel / repeat·yoyo / 存档友好的轨道',
  modules: ['tween'],
  scene,
  view,
  viewSize: { w: 400, h: 300 },
  background: 0x0f1115,
  bots,
  probes,
  // 平衡闭环标准参数：design/constraints.ts 的区间以 runs 5 × 600 tick 的报告为依据
  // 页面验收指南（壳渲染"应看到 / 试一试"，功能验收一键跑 probes）
  guide: {
    shouldSee: ['31 个蓝点各用一种缓动在轨道上来回（repeat+yoyo）', '黄点走 sequence：右 → 下 → 左', '粉点 sineInOut 来回', 'HUD：active 恒 32（31 画廊 + yoyo）'],
    try: [
      {
        do: '看 2 秒',
        expect: 'backOut / elasticOut 过冲、bounceOut 弹跳，各点节奏不同',
      },
      {
        do: '等 sequence 走完（约 2 s）',
        expect: '黄点停在 (60, 280)，HUD active 降到 32',
      },
    ],
  },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 75, seed: 1 },
}
