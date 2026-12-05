import {
  Position, Tag, Velocity, Visual, defineComponent, defineProbe, defineScene, defineSystem, isPlainData, runProbe, formatProbeReport,
  type SolidInfo, type World, type WorldSnapshot, type WorldStats,
} from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { findTagged, round3 } from '../_shared/kit'
import { bots } from './bots'
import { probes } from './probes'
import { view } from './view'
import type { TuningData } from './content'

/**
 * 02-world —— 实体沙盒：blob 按寿命生灭；每 20 tick 快照一次，第 200 tick 回滚（倒带肉眼可见）；
 * 一堵静态墙 + 一个探测器：探测器用 querySolids 当传感器（前方 16 px、只查静态层），碰到墙就变白折返，在左边缘与墙之间巡逻；
 * HUD 读 stats / dump / eventCounts / 探测次数。
 */

export const Lifetime = defineComponent<{ ticks: number }>('Lifetime', (i) => ({ ticks: 120, ...i }))
export const components = [Lifetime]

/** 快照句柄放在 blackboard 的 `_` 私有键里：不进哈希 / 快照，restore 时按引用保留 */
export const snapshotKey = '_snapshot'
export const rewindCountKey = 'rewinds'

/** 嵌套 probe：在系统里跑一个 1 tick 的 probe 并格式化报告（probe DSL 自身也是被 demo 的 API） */
export const nestedProbe = defineProbe({
  id: 'nested',
  ticks: 1,
  setup: (world) => world.count(Position),
  expect: (n, t) => {
    t.gte(n, 0, 'nested: 实体数 ≥ 0')
  },
})

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

export const scene = defineScene({
  name: 'world',
  systems: [
    defineSystem('pre', 'rewind', (world) => {
      const t = tuning(world)
      if (world.tick > 0 && world.tick % t.snapshotEvery === 0) world.blackboard.set(snapshotKey, world.snapshot())
      if (world.tick === t.rewindAt && ((world.blackboard.get(rewindCountKey) as number | undefined) ?? 0) < 1) {
        const snap = world.blackboard.get(snapshotKey) as WorldSnapshot | undefined
        if (snap) {
          world.restore(snap)
          world.blackboard.set(snapshotKey, snap) // restore 清掉了非纯数据的键？不会：非纯数据按引用保留
          world.blackboard.set(rewindCountKey, ((world.blackboard.get(rewindCountKey) as number | undefined) ?? 0) + 1)
        }
      }
    }),
    defineSystem('sim', 'spawn', (world) => {
      const t = tuning(world)
      if (world.tick % t.spawnEvery !== 0) return
      const r = world.rng.stream('spawn')
      const id = world.spawnFrom('blob', { Position: { x: r.range(20, 280), y: r.range(240, 290) }, Velocity: { vx: r.range(-15, 15), vy: r.range(-40, -15) }, Lifetime: { ticks: t.lifetime } })
      world.events.emit('spawn', id)
    }),
    defineSystem('sim', 'sensor', (world) => {
      // 探测器：querySolids(前方矩形, 静态层) 当传感器 —— 查到静态体就折返并变白 12 tick；左边缘再折回
      const id = findTagged(world, 'probe')
      const p = world.get(id, Position)
      const v = world.get(id, Velocity)
      const vis = world.get(id, Visual)
      if (!p || !v || !vis) return
      const ahead = { x: v.vx >= 0 ? p.x + 6 : p.x - 22, y: p.y - 10, w: 16, h: 20 }
      const hits = world.querySolids(ahead, 1).filter((s) => s.static)
      if (hits.length > 0) v.vx = -Math.sign(v.vx || 1) * 80
      else if (p.x < 24 && v.vx < 0) v.vx = 80
      if (hits.length > 0) world.blackboard.set('_hotUntil', world.tick + 12)
      vis.key = world.tick < Number(world.blackboard.get('_hotUntil') ?? -1) ? 'probeHot' : 'probe'
      world.blackboard.set('detects', Number(world.blackboard.get('detects') ?? 0) + hits.length)
    }),
    defineSystem('sim', 'move', (world, dt) => {
      world.query(Position, Velocity, (_id, p, v) => {
        p.x += v.vx * dt
        p.y += v.vy * dt
      })
    }),
    defineSystem('post', 'expire', (world) => {
      const dead: number[] = []
      world.query(Lifetime, (id, l) => {
        l.ticks -= 1
        if (l.ticks <= 0) dead.push(id)
      })
      for (const id of dead) world.despawn(id)
      world.blackboard.set('dying', dead.length) // alive() 已为 false，组件在 tick 末 flush
    }),
    defineSystem('cleanup', 'stats', (world) => {
      const t = tuning(world)
      const stats: WorldStats = world.stats()
      world.blackboard.set('entities', stats.entities)
      world.blackboard.set('blobs', world.count(Position))
      world.blackboard.set('probeX', round3(world.get(findTagged(world, 'probe'), Position)?.x ?? 0))
      world.blackboard.set('detects', Number(world.blackboard.get('detects') ?? 0))
      const solids: SolidInfo[] = world.querySolids({ x: 0, y: 0, w: t.view.w, h: t.view.h })
      world.blackboard.set('solids', solids.length)
      world.blackboard.set('solidsMasked', world.querySolids({ x: 0, y: 0, w: t.view.w, h: t.view.h }, 2).length)
      const rows = world.dump([Position.name, Tag.name], 3)
      world.blackboard.set('dumpRows', rows.length)
      world.blackboard.set('events', Object.keys(world.eventCounts()).length)
      world.blackboard.set('plain', isPlainData(world.blackboard.get('blobs')))
      world.blackboard.set('probeReport', formatProbeReport(runProbe(nestedProbe, { scene: { name: 'nested', systems: [] }, data: world.data.toJSON(), components: [Lifetime] })))
    }),
  ],
  setup(world) {
    const t = tuning(world)
    world.blackboard.set(rewindCountKey, 0)
    world.spawnFrom('wall', { Position: { x: t.wall.x + t.wall.w / 2, y: t.wall.y + t.wall.h / 2 }, Collider: { w: t.wall.w, h: t.wall.h } })
    world.spawnFrom('probe', { Position: { x: 20, y: 150 } })
  },
})

export const demo: DemoDef = {
  id: '02-world',
  title: 'World：ECS / 阶段管线 / 快照回滚 / 存档 / querySolids + probe DSL',
  modules: ['world', 'probe'],
  includes: ['../_shared/kit.ts'],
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
    shouldSee: ['蓝色 blob 按寿命生灭（entities 有界）', '右侧灰色静态墙；粉色探测器在左边缘与墙之间来回巡逻', '探测器到墙前变白并折返（querySolids 当传感器）', 'HUD：entities / dying / probe x / probe detects / solids / rewinds'],
    try: [
      {
        do: '盯着粉色探测器',
        expect: '约 3 s 后到墙前变白折返，HUD probe detects +1；回到左边缘再折回',
      },
      {
        do: '等到第 200 tick（约 3.3 s）',
        expect: '方块们「倒带」一次（snapshot → restore），HUD rewinds = 1',
      },
      {
        do: '看 HUD 的 probeReport',
        expect: 'demo 内嵌的 world 方法逐条断言全部 PASS',
      },
      {
        do: '点「运行 probe」',
        expect: '每个 World 方法一条断言；snapshot→改→restore 哈希相同；save→load 哈希相同',
      },
    ],
  },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 150, seed: 1 },
}

