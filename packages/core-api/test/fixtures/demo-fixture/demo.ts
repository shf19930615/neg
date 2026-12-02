import { defineProbe, defineScene, defineSystem, Position, Tag, Velocity } from '@neg/engine'
import type { SchemaMap } from '@neg/content'
import { defineConstraints, type Bot, type DemoDef } from '../../../src'

/** 测试夹具：一个最小 demo（场景 + bot + probe + 约束 + 数据 schema） */

const Tuning = { speed: 60, jumpEvery: 30 }

export const schemas = {
  tuning: {
    safeParse(v: unknown) {
      const o = v as { speed?: number; jumpEvery?: number }
      if (typeof o?.speed === 'number' && typeof o.jumpEvery === 'number') return { success: true, data: o }
      return { success: false, error: { issues: [{ path: ['speed'], message: 'expected numbers' }] } }
    },
  },
} as unknown as SchemaMap

export const scene = defineScene({
  name: 'fixture',
  systems: [
    defineSystem('sim', 'move', (world, dt) => {
      const boost = world.input.buttons.b ? 60 : 0 // 对输入有反应，回放篡改才可观测
      world.query(Position, Velocity, (_id, p, v) => {
        p.x += (v.vx + boost) * dt
        p.y += v.vy * dt
      })
    }),
    defineSystem('cleanup', 'stats', (world) => {
      world.query(Tag, (id, t) => {
        if (t.value === 'player') world.blackboard.set('x', world.get(id, Position)?.x ?? 0)
      })
    }),
  ],
  isOver: (world) => (world.blackboard.get('x') as number | undefined ?? 0) > 100,
  setup(world) {
    const t = world.data.get<typeof Tuning>('tuning')
    world.spawn(Position({ x: 0, y: 0 }), Velocity({ vx: t.speed, vy: 0 }), Tag({ value: 'player' }))
  },
})

export const bots: Record<string, Bot> = {
  runner: {
    name: 'runner',
    skill: 1,
    decide: (_world, _self, ctx) => ({ buttons: ctx.tick % 30 === 0 ? { a: true } : {} }),
    reset() {},
  },
  lazy: {
    name: 'lazy',
    skill: 0.1,
    decide: () => ({}),
  },
}

export const probes = [
  defineProbe({
    id: 'moves',
    ticks: 60,
    setup: (world) => world.ids()[0]!,
    expect: (id, t) => {
      t.near(t.world.get(id, Position)!.x, Tuning.speed, 1e-9, '60 tick 走 speed 单位')
      t.eq(t.world.data.get<typeof Tuning>('tuning').speed, Tuning.speed, 'tuning 已加载')
    },
  }),
]

export const constraints = defineConstraints('fixture', (c) => {
  c('x_mean', { bot: 'runner' }).above(0)
  c('ticks_p50', { bot: 'runner' }).below(18000)
})

export const demo: DemoDef = {
  id: 'fixture',
  title: 'Fixture',
  modules: ['world'],
  scene,
  bots,
  probes,
  constraints,
}
