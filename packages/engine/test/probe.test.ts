import { describe, expect, it } from 'vitest'
import { defineProbe, runProbe, runProbeTwice, formatProbeReport, type Probe } from '../src/probe'
import { defineScene, defineSystem, Position, Tag, Velocity, type World } from '../src/world'

interface S {
  player: number
  trace: number[]
}

function scene(log?: string[]): ReturnType<typeof defineScene> {
  return defineScene({
    name: 'probe-test',
    systems: [
      defineSystem('sim', 'move', (world, dt) => {
        world.query(Position, Velocity, (_id, p, v) => {
          p.x += v.vx * dt
        })
      }),
      defineSystem('cleanup', 'log', (world) => {
        log?.push(`t${world.tick}`)
      }),
    ],
    setup(world) {
      world.spawn(Position({ x: 0, y: 0 }), Velocity({ vx: 60, vy: 0 }), Tag({ value: 'player' }))
    },
  })
}

const jumpProbe: Probe<S> = defineProbe({
  id: 'jump',
  ticks: 60,
  inputs: [{ f: 10, type: 'key', button: 'a', phase: 'down' }],
  setup: (world) => {
    const player = world.ids()[0]!
    return { player, trace: [world.get(player, Position)!.x] }
  },
  expect: (s, t) => {
    t.near(t.world.get(s.player, Position)!.x, 60, 1e-9, '60 tick 走 60 单位（vx 60/s）')
    t.between(5, 1, 10, 'between')
    t.eq(t.world.tick, 60, '跑到 60 tick')
    t.eq(t.eventCount('nope'), 0, '无事件')
    t.hashEquals(t.world.hash(), t.world.hash(), 'hash 稳定')
    t.noErrors()
  },
})

describe('runProbe', () => {
  it('通过路径：setup → 注入输入 → 逐步推进 → 断言', () => {
    const log: string[] = []
    const r = runProbe(jumpProbe, { scene: scene(log) })
    expect(r.ok).toBe(true)
    expect(r.errors).toEqual([])
    expect(r.ticks).toBe(60)
    expect(r.assertions.every((a) => a.ok)).toBe(true)
    expect(r.assertions).toHaveLength(6)
    expect(r.hash).toHaveLength(16)
    expect(log).toHaveLength(60)
  })

  it('失败路径：断言失败带 detail；系统抛错被记录并停止', () => {
    const failing: Probe<S> = { ...jumpProbe, expect: (s, t) => t.gt(t.world.get(s.player, Position)!.x, 100, 'x 应 > 100') }
    const r = runProbe(failing, { scene: scene() })
    expect(r.ok).toBe(false)
    expect(r.assertions[0]).toMatchObject({ ok: false, label: 'x 应 > 100' })
    expect(r.assertions[0]?.detail).toContain('got 60')

    const boom = defineScene({
      name: 'boom',
      systems: [defineSystem('sim', 'boom', () => { throw new Error('kaboom') })],
    })
    const r2 = runProbe({ ...jumpProbe, setup: () => ({ player: 0, trace: [] }), expect: () => {} }, { scene: boom })
    expect(r2.ok).toBe(false)
    expect(r2.errors[0]).toMatch(/^tick 1: kaboom$/)
    expect(r2.ticks).toBe(0)
  })

  it('脚本化指针：down / move / up 经 InputState 可见；stopWhen 提前停止', () => {
    const seen: string[] = []
    const sc = defineScene({
      name: 'ptr',
      systems: [defineSystem('sim', 'watch', (world) => {
        for (const p of world.input.pointers) seen.push(`${world.tick}:${p.id}:${p.down ? 1 : 0}:${p.pressed ? 'P' : ''}${p.released ? 'R' : ''}@${p.x}`)
      })],
    })
    const r = runProbe(
      {
        id: 'ptr',
        ticks: 10,
        inputs: [
          { f: 2, type: 'pointer', id: 1, phase: 'down', x: 5, y: 5 },
          { f: 4, type: 'pointer', id: 1, phase: 'move', x: 8, y: 5 },
          { f: 6, type: 'pointer', id: 1, phase: 'up', x: 8, y: 5 },
        ],
        setup: () => null,
        expect: (_s, t) => {
          t.eq(seen.join(','), '1:1:1:P@5,2:1:1:@5,3:1:1:@8,4:1:1:@8,5:1:0:R@8', '指针轨迹（系统在第 f 步内看到 world.tick = f-1）')
          t.truthy(true, 'ok')
        },
      },
      { scene: sc, stopWhen: (w: World) => w.tick >= 7 },
    )
    expect(r.ok).toBe(true)
    expect(r.ticks).toBe(7)
    expect(r.stoppedEarly).toBe(true)
  })

  it('inputs 可以是函数：setup 之后按世界（tuning / 关卡）求值；setup 抛错也被记录', () => {
    const sc = defineScene({
      name: 'late',
      systems: [],
      setup: (world) => {
        world.data.replace({ ...world.data.toJSON(), target: { buttonX: 123 } })
      },
    })
    const probe = defineProbe({
      id: 'late',
      ticks: 3,
      // 坐标来自 world.data（setup 之前拿不到）：曾是静态数组 → 这类探针没法用 ScriptedInput（三游戏适合度测试抓到）
      inputs: (world) => [{ f: 2, type: 'pointer', id: 1, phase: 'down', x: (world.data.get<{ buttonX: number }>('target')).buttonX, y: 0 }],
      setup: () => null,
      expect: (_s, t) => {
        const p = t.world.input.pointers[0]
        t.eq([p?.x, p?.down], [123, true], '指针位置来自 setup 之后的世界数据')
        t.truthy(true, 'ok')
      },
    })
    const r = runProbe(probe, { scene: sc, data: { target: { buttonX: 0 } } })
    expect(r.ok, JSON.stringify(r.assertions)).toBe(true)
    const twice = runProbeTwice(probe, { scene: sc, data: { target: { buttonX: 0 } } })
    expect([twice.a.ok, twice.deterministic]).toEqual([true, true])
    const broken = runProbe({ ...probe, inputs: () => { throw new Error('算不出坐标') } }, { scene: sc, data: { target: { buttonX: 0 } } })
    expect([broken.ok, broken.errors[0]]).toEqual([false, 'setup: 算不出坐标'])
  })

  it('eventCount / countAtLeast / collisionPairCount', () => {
    const sc = defineScene({
      name: 'ev',
      systems: [
        defineSystem('sim', 'hit', (world) => {
          const [a, b, c] = world.ids()
          if (world.tick === 1) {
            world.events.emit('hit', 1)
            world.events.emit('Collision', { a, b, phase: 'begin' })
          }
          if (world.tick === 2) {
            world.events.emit('Collision', { a, b, phase: 'stay' })
            world.events.emit('Collision', { a, b: c, phase: 'begin' })
            world.events.emit('hit', 2)
          }
        }),
      ],
      setup(world) {
        world.spawn(Tag({ value: 'player' }))
        world.spawn(Tag({ value: 'ball' }))
        world.spawn(Tag({ value: 'wall' }))
      },
    })
    const r = runProbe(
      {
        id: 'ev',
        ticks: 3,
        setup: () => null,
        expect: (_s, t) => {
          t.eq(t.eventCount('hit'), 2, 'hit ×2')
          t.eq(t.eventCount('hit', (e) => e.payload === 2), 1, 'hit(payload 2) ×1')
          t.countAtLeast('Collision', 2, '碰撞事件 ≥ 2')
          t.countAtMost('hit', 2, 'hit ≤ 2')
          t.eq(t.collisionPairCount('ball', 'player'), 1, 'player×ball begin 一次（stay 不计）')
          t.eq(t.collisionPairCount('player', 'wall'), 1, 'player×wall 一次')
          t.eq(t.collisionPairCount('ball', 'wall'), 0, 'ball×wall 零次')
          t.gte(t.events.length, 5, '收集全部事件')
          t.lt(1, 2, 'lt')
          t.lte(2, 2, 'lte')
          t.falsy(0, 'falsy')
        },
      },
      { scene: sc },
    )
    expect(r.ok).toBe(true)
    expect(r.errors).toEqual([])
  })

  it('runProbeTwice：确定性', () => {
    const r = runProbeTwice(jumpProbe, { scene: scene() })
    expect(r.deterministic).toBe(true)
    expect(r.a.hash).toBe(r.b.hash)
    const text = formatProbeReport(r.a)
    expect(text).toMatch(/^✓ PASS\s+jump\s+\(60 ticks, seed 0, hash [0-9a-f]{16}\)/)
    expect(text).toContain('✓ 60 tick 走 60 单位')
    const f = runProbe({ ...jumpProbe, expect: (_s, t) => t.eq(1, 2, '必败') }, { scene: scene() })
    expect(formatProbeReport(f)).toContain('✗ 必败  — expected 2, got 1')
  })
})
