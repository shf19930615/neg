import {
  ALL_LAYERS, Accumulator, EventBus, FIXED_DT, HashState, Rng, RngStreams, TAU, add, approxEq, clamp, damp, defineProbe, dist, dot, hashString,
  hashString64, layer, len, lerp, masksMatch, rectContains, rectFromCenter, rectsOverlap, scale, secToTick, sign, stableStringify, sub,
  tickToSec, v2, Position, type EventHandler, type GameEvent, type Layered, type Probe, type Rect, type Vec2, type World,
} from '@neg/engine'
import { findTagged } from '../_shared/kit'
import { Orbit, fieldRect, tuning } from './demo'

interface S {
  ring0: number
  follower: number
}

const setup = (world: World): S => ({ ring0: findTagged(world, 'ring0'), follower: findTagged(world, 'follower') })

/** core 语义逐项验收（ege 00 风格：每个 API 一条带数字的断言） */
export const probes: Probe<S>[] = [
  defineProbe({
    id: 'rng_and_streams',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const a = new Rng(42)
      const b = new Rng(42)
      const seq = [a.next(), a.next(), a.next()]
      t.eq([b.next(), b.next(), b.next()], seq, '同 seed 同序列')
      const fork = a.fork()
      t.truthy(fork.next() !== a.next(), 'fork 派生独立流')
      t.between(a.int(3, 5), 3, 5, 'int 闭区间')
      t.truthy(a.range(10, 20) < 20, 'range 半开')
      t.eq([-1, 1].includes(a.sign()), true, 'sign 二值')
      const pk = new Rng(123).pick(['x', 'y'])
      t.eq(new Rng(123).pick(['x', 'y']), pk, 'pick 同 seed 同结果')
      const saved = a.state
      const nxt = a.next()
      a.state = saved
      t.eq(a.next(), nxt, 'state 读写复现')
      const s1 = new RngStreams(7)
      const s2 = new RngStreams(7)
      const x1 = s1.stream('spawn').next()
      s2.stream('other').next()
      t.eq(s2.stream('spawn').next(), x1, '命名流互不干扰')
      s1.stream('other').next()
      const snap = s1.snapshot()
      t.eq(Object.keys(snap), ['other', 'spawn'], 'snapshot 按名排序')
      const after = s1.stream('other').next()
      s1.restore(snap)
      t.eq(s1.stream('other').next(), after, 'restore 回到快照序列')
      t.eq(hashString('core'), hashString('core'), 'hashString 稳定')
    },
  }),
  defineProbe({
    id: 'event_bus',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      let tick = 0
      const bus = new EventBus(() => tick, 3, 5)
      const seen: string[] = []
      const onPulse: EventHandler<number> = (e) => {
        seen.push(`pulse@${e.tick}:${e.payload}`)
        bus.emit('echo', e.payload + 1)
      }
      const off = bus.on<number>('pulse', onPulse)
      bus.on<number>('echo', (e: GameEvent<number>) => seen.push(`echo@${e.tick}:${e.payload}`))
      bus.emit('pulse', 1)
      t.eq(seen.length, 0, 'emit 只入队')
      t.eq(bus.pending, 1, 'pending 计数')
      tick = 1
      t.eq(bus.flush(), 2, 'flush 派发含派发期间再发出的事件')
      t.eq(seen, ['pulse@0:1', 'echo@1:2'], '按序派发，tick 戳为 flush 时刻')
      off()
      bus.emit('pulse', 2)
      bus.flush()
      t.eq(seen.length, 2, '退订后不再触发')
      bus.emit('x', 0)
      bus.emit('y', 0)
      bus.flush()
      t.eq(bus.recent(10).length, 3, 'ring log 上限 3，旧事件被淘汰')
      t.eq(bus.counts(), { pulse: 1, x: 1, y: 1 }, 'counts 基于 ring log（echo 已被淘汰，第二次 pulse 仍在）')
      bus.clearLog()
      t.eq(bus.recent(10).length, 0, 'clearLog')
      const storm = new EventBus(() => 0, 10, 5)
      for (let i = 0; i < 6; i++) storm.emit('q', i)
      let threw = false
      try {
        storm.flush()
      } catch {
        threw = true
      }
      t.truthy(threw, '事件风暴超过 maxPerTick 抛错')
    },
  }),
  defineProbe({
    id: 'hash_and_state',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      t.eq(stableStringify({ b: 1, a: [2, 3] }), '{"a":[2,3],"b":1}', 'stableStringify 键排序')
      t.eq(stableStringify(NaN), 'NaN', 'NaN 保留')
      t.eq(stableStringify(-0), '0', '-0 = 0（哈希域是 JSON 可往返的纯数据：快照走 JSON，restore 后 -0 会变 0）')
      t.eq(hashString64('abc'), hashString64('abc'), 'hashString64 稳定')
      t.truthy(hashString64('abc') !== hashString64('ABC'), 'hashString64 区分大小写')
      t.eq(new HashState().update(12).update(3).digest() !== new HashState().update(1).update(23).digest(), true, 'HashState 顺序敏感')
      t.eq(new HashState().update(12).update(3).digest(), new HashState().update(12).update(3).digest(), 'HashState 可复现')
      t.eq(t.world.hash().length, 16, 'world.hash 16 hex')
    },
  }),
  defineProbe({
    id: 'time_and_accumulator',
    ticks: 60,
    setup,
    expect: (_s, t) => {
      t.eq(FIXED_DT, 1 / 60, 'FIXED_DT')
      t.eq(tickToSec(60), 1, 'tickToSec')
      t.eq(secToTick(2), 120, 'secToTick')
      t.eq(t.world.tick, 60, '跑满 60 tick')
      const acc = new Accumulator(FIXED_DT, 5)
      t.eq(acc.push(FIXED_DT * 3), 3, '一帧三步')
      t.eq(acc.push(FIXED_DT * 0.5), 0, '半步不前进')
      t.near(acc.alpha, 0.5, 1e-9, 'alpha 为余量比例')
      t.eq(acc.push(10), 5, '追帧上限 5')
      t.eq(acc.alpha, 0, '超限后余量丢弃')
      t.eq(acc.push(16.7 / 1000), 1, '16.7ms 抖动帧也走一步（epsilon）')
      t.eq(t.world.blackboard.get('pulses'), 1, '60 tick 内 pulse 一次（tick 0）')
    },
  }),
  defineProbe({
    id: 'math_and_layers',
    ticks: 1,
    setup,
    expect: (s, t) => {
      const a = v2(1, 2)
      const b = v2(4, 6)
      t.eq(add(a, b), { x: 5, y: 8 }, 'add')
      t.eq(sub(b, a), { x: 3, y: 4 }, 'sub')
      t.eq(scale(a, 3), { x: 3, y: 6 }, 'scale')
      t.eq(len(sub(b, a)), 5, 'len')
      t.eq(dot(a, b), 16, 'dot')
      t.eq(dist(a, b), 5, 'dist')
      t.eq(clamp(5, 0, 3), 3, 'clamp')
      t.eq(lerp(0, 10, 0.25), 2.5, 'lerp')
      t.eq(sign(-3), -1, 'sign')
      t.truthy(approxEq(0.1 + 0.2, 0.3, 1e-9), 'approxEq')
      t.truthy(Math.abs(damp(0, 100, 8, 1 / 60) - damp(damp(0, 100, 8, 1 / 120), 100, 8, 1 / 120)) < 1e-9, 'damp 帧率无关')
      t.eq(TAU, Math.PI * 2, 'TAU')
      const r: Rect = rectFromCenter(10, 10, 20, 10)
      t.eq(r, { x: 0, y: 5, w: 20, h: 10 }, 'rectFromCenter')
      t.truthy(rectContains(r, 10, 10) && !rectContains(r, 11, 16), 'rectContains')
      t.truthy(rectsOverlap(r, { x: 19, y: 6, w: 5, h: 5 }) && !rectsOverlap(r, { x: 20, y: 6, w: 5, h: 5 }), 'rectsOverlap')
      t.eq(layer(0), 1, 'layer(0)')
      t.eq(layer(3), 8, 'layer(3)')
      t.eq(ALL_LAYERS, 0xffffffff, 'ALL_LAYERS')
      const player: Layered = { layer: layer(0), mask: layer(1) | layer(2) }
      const ball: Layered = { layer: layer(1), mask: ALL_LAYERS }
      const wall: Layered = { layer: layer(2), mask: layer(0) }
      const ghost: Layered = { layer: layer(3), mask: ALL_LAYERS }
      t.truthy(masksMatch(player, ball) && masksMatch(ball, player), 'masksMatch 双向')
      t.truthy(masksMatch(player, wall), 'player 看得见 wall')
      t.falsy(masksMatch(player, ghost), 'player 看不见 ghost')
      void s
      const vec: Vec2 = { x: 1, y: 1 }
      t.eq(len(vec) > 1, true, 'Vec2 类型')
    },
  }),
  defineProbe({
    id: 'orbits_run',
    ticks: 120,
    setup,
    expect: (s, t) => {
      const w = t.world
      const tt = tuning(w)
      void Orbit
      const p = w.get(s.ring0, Position)!
      const r = len(sub(p, { x: tt.center.x, y: tt.center.y }))
      t.near(r, tt.rings[0]!.radius, 1e-6, 'ring0 始终在半径 60 的轨道上')
      t.near(Number(w.blackboard.get('ring0Radius')), 60, 1e-6, 'HUD ring0Radius')
      t.eq(w.count(Position), 6 + 10 + 14 + 1, '三环 + 跟随者 = 31 实体')
      t.eq(w.blackboard.get('pulses'), 2, '120 tick 两次 pulse（tick 0、60）')
      t.eq(w.blackboard.get('lastPulse'), 60, 'lastPulse 由 handler 写入')
      t.truthy((w.blackboard.get('followerDist') as number) < 30, 'damp 跟随者在 120 tick 内贴近目标')
      t.eq(w.blackboard.get('inside'), true, '跟随者在场地内')
      t.truthy(rectContains(fieldRect(tt), p.x, p.y), 'ring0 在场地内')
      t.eq((w.blackboard.get('hashSample') as string).length, 16, 'HashState 摘要 16 hex')
      t.eq(w.eventCounts()['pulse'], 2, 'eventCounts：两次 pulse 都在 ring log 里')
      t.noErrors()
    },
  }),
]
