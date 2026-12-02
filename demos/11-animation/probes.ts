import { ANIM_END_EVENT, Animator, Visual, advanceAnimator, clipDuration, defineProbe, playAnimator, type AnimatorData, type Clip, type Probe, type World } from '@neg/engine'
import { tuning } from './demo'
import type { AnimationsData } from './content'

interface S {
  heroId: number
  dummyId: number
}

const setup = (world: World): S => {
  let heroId = -1
  let dummyId = -1
  world.query(Animator, (id, a) => {
    if (a.clip === 'idle') heroId = id
    if (a.clip === 'hit') dummyId = id
  })
  return { heroId, dummyId }
}

/** trace 里帧变化的 tick 序号（1-based） */
function changes(trace: number[]): number[] {
  const out: number[] = []
  for (let i = 1; i < trace.length; i++) if (trace[i] !== trace[i - 1]) out.push(i + 1)
  return out
}

export const probes: Probe<S>[] = [
  defineProbe({
    id: 'frame_sequence_exact',
    ticks: 60,
    setup,
    inputs: [{ f: 1, type: 'key', button: 'x', phase: 'down' }],
    expect: (s, t) => {
      const clips = t.world.data.get<AnimationsData>('animations')
      const trace = t.world.blackboard.get('_trace') as number[]
      t.eq(trace.length, 60, '60 tick 每 tick 记一次 hero 帧')
      // 第 1 tick：animationSystem 先推进 idle，animView 再切到 walk（t=0）→ walk 从第 2 tick 起每 5 tick 换帧
      t.eq(trace.slice(0, 6), [0, 0, 0, 0, 0, 1], 'walk fps 12：第 6 tick 从 0 → 1（5 tick / 帧，累加误差不漂移）')
      const ch = changes(trace)
      t.eq(ch.length, 11, '60 tick 内换帧 11 次')
      t.truthy(ch.every((tick, k) => tick === 6 + 5 * k), `每次换帧恰在 6+5k tick：${ch.join(',')}`)
      t.eq([trace[29], trace[30]], [5, 0], '第 30 → 31 tick：6 帧循环 5 → 0')
      t.eq(trace[59], 5, '第 60 tick：frame 5')
      t.truthy(trace.every((f) => f >= 0 && f < clips['walk']!.frames), '帧索引始终在 [0, frames) 内')
      t.eq(t.world.blackboard.get('heroClip'), 'walk', 'HUD heroClip')
      t.eq(t.world.blackboard.get('heroSpeed'), 1, '默认 speedScale 1')
      const hero = t.world.get(s.heroId, Animator)!
      t.eq([hero.clip, hero.frame, hero.playing, hero.done], ['walk', 5, true, false], 'Animator 组件状态')
      const rows = t.world.blackboard.get('_slots') as Map<number, number[]>
      const row = rows.get(s.heroId)!
      t.eq(row.length, 6, 'hero 下方 6 个帧槽 = walk.frames（切换时重建）')
      t.eq(rows.get(s.dummyId)!.length, 3, '木桩 3 个槽 = hit.frames')
      const highlighted = row.filter((sid) => t.world.get(sid, Visual)!.key === 'slotOn')
      t.eq([highlighted.length, highlighted[0]], [1, row[5]], '恰一个槽高亮，且是第 6 槽')
      let slotCount = 0
      for (const r of rows.values()) for (const sid of r) if (t.world.alive(sid)) slotCount++
      t.eq(slotCount, 6 + 6 + 8 + 3, '帧槽实体总数 = 各角色当前 clip 帧数之和（旧槽已销毁）')
    },
  }),
  defineProbe({
    id: 'nonloop_once',
    ticks: 50,
    setup,
    inputs: [{ f: 1, type: 'key', button: 'a', phase: 'down' }],
    expect: (s, t) => {
      const clips = t.world.data.get<AnimationsData>('animations')
      const d = t.world.get(s.dummyId, Animator)!
      t.eq([d.frame, d.done, d.playing, d.t], [2, true, false, 2], 'hit（3 帧 fps 6）在第 30 tick 播完：停末帧 2')
      t.eq(t.world.blackboard.get('hitEnds'), 1, '结束边沿计数 1 次')
      t.eq(t.events.filter((e) => e.type === ANIM_END_EVENT).length, 1, 'anim:end 事件恰好 1 次（不每 tick 重发）')
      t.eq(t.events.filter((e) => e.type === ANIM_END_EVENT)[0]!.tick, 30, '事件在第 30 tick')
      t.eq(t.world.blackboard.get('hitDone'), true, 'HUD hitDone')
      t.eq(t.world.blackboard.get('replays'), 0, '50 tick 内未到自动重播')
      t.near(clipDuration(clips['hit']!), 0.5, 1e-9, 'clipDuration(hit) = 3/6 = 0.5 s = 30 tick')
      t.eq(clipDuration({ frames: 5, fps: 0, loop: true }), 0, 'fps 0 → 时长 0')
    },
  }),
  defineProbe({
    id: 'auto_replay',
    ticks: 101,
    setup,
    inputs: [{ f: 1, type: 'key', button: 'a', phase: 'down' }],
    expect: (s, t) => {
      const tt = tuning(t.world)
      const d = t.world.get(s.dummyId, Animator)!
      t.eq([t.world.blackboard.get('hitEnds'), t.world.blackboard.get('replays')], [1, 1], '播完 60 tick 后自动重播一次')
      t.eq([d.done, d.playing, d.frame], [false, true, 1], '重播后 10 次推进：frame 1（fps 6）')
      t.eq(tt.demo.replayAfter, 60, 'tuning replayAfter')
      t.eq(t.events.filter((e) => e.type === ANIM_END_EVENT).length, 1, 'anim:end 仍只有第一次的 1 次')
    },
  }),
  defineProbe({
    id: 'speed_scale',
    ticks: 11,
    setup,
    inputs: [
      { f: 1, type: 'key', button: 'x', phase: 'down' },
      { f: 1, type: 'key', button: 'b', phase: 'down' },
      { f: 2, type: 'key', button: 'b', phase: 'up' },
    ],
    expect: (s, t) => {
      const hero = t.world.get(s.heroId, Animator)!
      t.eq(hero.speed, 2, 'b 一次：speed 1 → 2')
      t.eq(hero.frame, 4, '×2：10 次推进 × 0.4 帧 = 4 → frame 4（×1 时是 frame 2）')
      t.eq(t.world.blackboard.get('heroSpeed'), 2, 'HUD heroSpeed')
      t.gt(Number(t.world.blackboard.get('heroX')), 80, 'walk 中 hero 向右移动')
      t.eq(t.world.blackboard.get('heroClip'), 'walk', 'HUD clip')
      t.eq(t.world.blackboard.get('hitEnds'), 0, '未触发 hit 时初始 done 不计数')
    },
  }),
  defineProbe({
    id: 'animator_api',
    ticks: 1,
    setup,
    expect: (s, t) => {
      const clips = t.world.data.get<AnimationsData>('animations')
      const a: AnimatorData = Animator({ clip: 'spin', speed: 0.5 }).data
      t.eq([a.clip, a.frame, a.t, a.playing, a.speed, a.done], ['spin', 0, 0, true, 0.5, false], 'Animator 工厂默认值')
      const spin: Clip = { ...clips['spin']!, fps: 16 }
      t.truthy(advanceAnimator(a, spin, 0.25), '×0.5 fps 16：0.25 s 推 2 帧 → 有变化')
      t.eq(a.frame, 2, 'frame 2')
      a.playing = false
      t.falsy(advanceAnimator(a, clips['spin']!, 1), '暂停不推进')
      playAnimator(a, 'walk')
      t.eq([a.clip, a.frame, a.t, a.playing, a.done], ['walk', 0, 0, true, false], 'playAnimator 复位并切换')
      const idle = t.world.get(s.heroId, Animator)!
      t.eq([idle.clip, idle.frame], ['idle', 0], 'hero 初始 idle：fps 4，第 1 tick 还在 frame 0')
      t.eq(t.world.blackboard.get('clipCount'), 4, '4 个 clip')
      t.eq(Object.keys(clips).sort(), ['hit', 'idle', 'spin', 'walk'], 'clip 表来自 animations.yaml')
      t.eq(t.world.blackboard.get('hitEnds'), 0, '未触发 hit')
      t.eq(t.world.blackboard.get('hitFrame'), 0, '木桩停在 frame 0')
    },
  }),
]
