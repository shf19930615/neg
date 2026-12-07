import { EASE_NAMES, Position, TweenManager, defineProbe, easings, linear, sampleTween, tickToSec, tweenFinished, type Probe, type TweenTrack, type Tween, type TweenSnapshot, type TweenSpec, type TweenState, type World } from '@neg/engine'
import { tuning } from './demo'

interface S {
  manager: TweenManager
}

const setup = (world: World): S => ({ manager: world.blackboard.get('_tween') as TweenManager })

export const probes: Probe<S>[] = [
  defineProbe({
    id: 'easing_endpoints',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      t.eq(EASE_NAMES.length, 31, '31 种缓动')
      t.eq(EASE_NAMES.slice(0, 4), ['linear', 'quadIn', 'quadOut', 'quadInOut'], '命名：family + In/Out/InOut')
      for (const name of EASE_NAMES) {
        const f = easings[name]!
        t.near(f(0), 0, 1e-9, `${name}(0) = 0`)
        t.near(f(1), 1, 1e-9, `${name}(1) = 1`)
      }
      t.eq(easings['linear'], linear, 'easings.linear 就是 linear')
      t.near(easings['quadInOut']!(0.5), 0.5, 1e-9, 'quadInOut(0.5) = 0.5')
      t.truthy(easings['backOut']!(0.5) > 1, 'backOut 过冲（> 1）')
      t.truthy(easings['bounceOut']!(0.3) > easings['linear']!(0.3), 'bounceOut 是 ease-out：前段快于线性')
      t.truthy(easings['bounceIn']!(0.3) < easings['linear']!(0.3), 'bounceIn 是 ease-in：前段慢于线性')
      t.lt(easings['expoIn']!(0.5), 0.05, 'expoIn 前段极慢')
    },
  }),
  defineProbe({
    id: 'gallery_motion',
    ticks: 60,
    setup,
    expect: (s, t) => {
      const tt = tuning(t.world)
      t.eq(t.world.blackboard.get('eases'), 31, 'HUD eases')
      t.gt(Number(t.world.blackboard.get('active')), 30, '画廊 + sequence + yoyo 全部活跃')
      const galleryEarly = t.world.blackboard.get('_gallery') as Array<{ ease: string; state: { x: number } }>
      t.gt(galleryEarly.filter((g) => g.state.x > 1).length, 20, '60 tick（1/2 时长）时多数点已离开左端')
      void tt.gallery
      // 线性点：repeat+yoyo 周期 4s，60 tick = 1s → 走到一半 x = 20 + 11 = 31
      const gallery = t.world.blackboard.get('_gallery') as Array<{ ease: string; state: { x: number } }>
      const lin = gallery.find((g) => g.ease === 'linear')!
      t.near(lin.state.x, (tt.gallery.spacing - 12) / 2, 0.1, 'linear 点 1s 走一半')
      t.eq(s.manager.active, Number(t.world.blackboard.get('active')), 'manager.active = HUD')
    },
  }),
  defineProbe({
    id: 'sequence_order',
    ticks: 200,
    setup,
    expect: (s, t) => {
      const seq = t.world.blackboard.get('_seqState') as { x: number; y: number }
      const tt = tuning(t.world)
      // sequenceStep 0.6s = 36 tick；3 步 ≈ 108 tick + 2 tick 接续间隔 → 200 tick 时全部完成
      t.eq([Math.round(seq.x), Math.round(seq.y)], [60, 280], 'sequence 全部完成：终点 (60, 280)')
      t.eq(s.manager.active, 32, '只剩画廊 31 + yoyo 1（sequence 已移除）')
      t.gt(tt.demo.sequenceStep, 0, 'tuning 可读')
    },
  }),
  defineProbe({
    id: 'manager_api',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const m = new TweenManager()
      const spec: TweenSpec = { target: { x: 0 }, to: { x: 10 }, duration: 1 }
      const tw: Tween = m.to(spec)
      t.eq(m.active, 1, 'to → active 1')
      t.near(tw.progress, 0, 1e-9, 'progress 0')
      m.update(0.25)
      t.near(tw.progress, 0.25, 1e-9, 'progress 0.25')
      t.eq(spec.target.x, 2.5, '线性插值')
      tw.pause()
      m.update(1)
      t.eq(spec.target.x, 2.5, 'pause 后不推进')
      tw.resume()
      m.update(0.75)
      t.truthy(tw.done, '完成')
      t.eq(m.active, 0, '完成后从管理器移除')
      const a = m.to({ target: { x: 0 }, to: { x: 1 }, duration: 1 })
      const b = m.to({ target: { x: 0 }, to: { x: 1 }, duration: 1 })
      const par = m.parallel(a, b)
      t.eq(par.length, 2, 'parallel 原样返回（默认即并行）')
      m.killAll()
      t.eq([m.active, a.done, b.done], [0, true, true], 'killAll')
      // gate：被阻塞的 tween 不推进
      const blocked = m.to({ target: { x: 0 }, to: { x: 5 }, duration: 1 })
      blocked.gate = () => false
      m.update(1)
      t.truthy(!blocked.done, 'gate 为 false 时不推进')
    },
  }),
  // 快照 / 回滚：TweenManager 的活动 tween 状态是纯数据 → world.restore() 之后不必"重建 + 逐步寻址"（lights-out 的绕法）
  defineProbe({
    id: 'snapshot_restore',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const m = new TweenManager()
      const target = { x: 0, y: 0 }
      m.to({ target, to: { x: 10 }, duration: 1, yoyo: true, repeat: 1 })
      m.update(0.75) // 第一遍走到 75% → x = 7.5
      const snap: TweenSnapshot = m.snapshot()
      t.eq([target.x, snap.tick, snap.tweens.length], [7.5, 1, 1], '0.75 s：x = 7.5，快照里有 1 个 tween')
      t.eq(JSON.parse(JSON.stringify(snap)).tweens[0]!.elapsed, 0.75, '快照是 JSON 可往返的纯数据')
      const st: TweenState = snap.tweens[0]!
      t.eq([st.started, st.done, st.paused, Object.keys(st.from)], [true, false, false, ['x']], 'TweenState：已捕获起点、未完成、未暂停')
      m.update(0.75) // yoyo：1.0 s 折返 → 1.5 s 时回到 x = 5
      t.near(target.x, 5, 1e-9, '继续推进到 1.5 s：折返回 x = 5')
      m.restore(snap)
      t.eq([target.x, m.active], [7.5, 1], 'restore：目标值与活动数回到快照时刻')
      m.update(0.75)
      t.near(target.x, 5, 1e-9, '回滚后重新推进 → 与第一次完全一致')
      // 已完成的 tween 被移出活动列表；restore 更早的快照要能把它找回来
      const done = m.to({ target: { x: 0 }, to: { x: 1 }, duration: 0.1 })
      const early = m.snapshot()
      m.update(0.2)
      t.truthy(done.done, '短 tween 完成')
      m.restore(early)
      t.eq([done.done, m.active], [false, 2], 'restore 更早的快照：已完成的 tween 从创建表按 id 找回并重新挂回')
    },
  }),

  // 跨存档的补间轨道：纯函数 sampleTween —— save() 出去的是 JSON，load() 回来接着算，与不存档的运行逐 tick 同哈希
  defineProbe({
    id: 'track_cross_save',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      const track: TweenTrack = { from: 0, to: -24, duration: 0.6, repeat: 1, yoyo: true, ease: 'quadOut' }
      t.eq([sampleTween(track, 0), sampleTween(track, 0.6), sampleTween(track, 1.2)], [0, -24, 0], '端点：0 → -24 → 折返回 0')
      t.near(sampleTween(track, 0.3), -24 * (1 - (1 - 0.5) * (1 - 0.5)), 1e-9, 'quadOut 中点：-18')
      t.eq([tweenFinished(track, 0), tweenFinished(track, 1.19), tweenFinished(track, 1.2), tweenFinished({ ...track, repeat: Infinity }, 1e9)], [false, false, true, false], 'tweenFinished：走完全部遍数才为 true；永远重复永远 false')
      t.eq([sampleTween({ ...track, delay: 0.5 }, 0.25), sampleTween({ ...track, delay: 0.5 }, 0.5)], [0, 0], 'delay 期间停在起点')
      t.near(sampleTween({ from: 10, to: 20, duration: 1, ease: 'sineIn' }, 0.5), 10 + 10 * (1 - Math.cos((Math.PI * 0.5) / 2)), 1e-9, '缓动名字生效（sineIn）')
      t.eq(sampleTween({ from: 10, to: 20, duration: 1, ease: 'nope' }, 0.5), 15, '未知缓动退回 linear')
      // 场景里的轨道点：值 = sampleTween(轨道, 距起点的时间)，起点在 blackboard
      const id = w.blackboard.get('_trackId') as number
      w.step(30)
      const v30 = Number(w.blackboard.get('trackValue'))
      t.near(v30, sampleTween(track, tickToSec(30)), 1e-3, '30 tick：轨道值与 sampleTween 一致')
      t.near(w.get(id, Position)!.y, 270 + sampleTween(track, tickToSec(30)), 1e-9, '轨道点的 y = 基准 + 轨道值')
      // 存档 → 继续 30 tick → 读档 → 再走 30 tick：轨道点在同一 tick 的值逐位一致，不需要回填任何对象。
      // （场景里 TweenManager 驱动的画廊 / 黄点 / 粉点不在世界快照里，读档后它们走自己的时间 —— 这正是轨道存在的理由）
      const saved: string = w.save()
      const h0 = w.hash()
      const v60Pre = stepTo60(w, id)
      w.load(saved)
      t.eq(w.hash(), h0, 'load 后哈希回到存档时刻')
      t.near(w.get(id, Position)!.y, 270 + sampleTween(track, tickToSec(30)), 1e-9, '读档瞬间：轨道点回到存档时刻的值')
      const v60Post = stepTo60(w, id)
      t.eq([v60Post.value, v60Post.y], [v60Pre.value, v60Pre.y], '读档后重新推进 30 tick：轨道值 / 轨道点 y 与不存档的运行逐位一致')
      t.truthy(saved.includes('trackStart'), '存档 JSON 里有轨道的起点 tick（公开键）')
      t.eq(w.blackboard.get('trackDone'), false, '60 tick = 1 s：yoyo 还没走完（1.2 s）')
      w.step(20)
      t.eq(w.blackboard.get('trackDone'), true, '80 tick ≈ 1.33 s… 按 period 120 取模后是 1.33 s > 1.2 s：走完')
      t.near(Number(w.blackboard.get('trackValue')), 0, 1e-9, '走完后停在 from')
    },
  }),
]

/** 推进 30 tick，返回末尾的轨道值与轨道点 y（track_cross_save 用） */
function stepTo60(w: World, id: number): { value: number; y: number } {
  w.step(30)
  return { value: Number(w.blackboard.get('trackValue')), y: w.get(id, Position)!.y }
}
