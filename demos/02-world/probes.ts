import {
  Collider, DataStore, Position, STAGES, Tag, UiRect, Velocity, Visual, World, componentByName, createWorld, defineComponent, defineProbe,
  defineScene, defineSystem, isPlainData, registeredComponents, runProbe, runProbeTwice, formatProbeReport,
  type AnyComponentFactory, type ComponentDef, type ComponentDefBase, type ComponentDefWithDefaults, type ComponentInstance, type EntityTemplate, type Probe, type ProbeContext, type SceneDef,
  type AssertTools, type Assertion, type ColliderData, type ColliderShape, type PositionData, type ProbeResult, type ProbeTwiceResult, type ScriptedInput, type SolidInfo, type Stage, type Store, type System, type TagData, type VelocityData, type VisualData, type VisualSpace, type WorldOptions, type WorldSnapshot, type WorldStats,
} from '@neg/engine'
import { findTagged } from '../_shared/kit'
import { Lifetime, rewindCountKey, scene, tuning } from './demo'

interface S {
  world: World
}

const setup = (world: World): S => ({ world })

/** 每个 World / DataStore / probe DSL 导出一条带数字的断言 */
export const probes: Probe<S>[] = [
  defineProbe({
    id: 'entities',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = createWorld(defineScene({ name: 'api', systems: [] }), { components: [Lifetime] })
      const a = w.spawn(Position({ x: 1, y: 2 }), Velocity({ vx: 3, vy: 0 }))
      const b = w.spawn(Position({ x: 5, y: 5 }), Tag({ value: 'coin' }))
      t.eq([a, b], [1, 2], 'id 单调递增')
      const pd: PositionData | undefined = w.get(a, Position)
      t.eq(pd?.x, 1, 'get → PositionData')
      t.truthy(w.has(a, Position, Velocity) && !w.has(a, Tag), 'has')
      t.eq(w.count(Position), 2, 'count')
      t.eq(w.ids(), [1, 2], 'ids 升序')
      w.add(a, Tag({ value: 'player' }))
      t.truthy(w.has(a, Tag), 'add')
      w.remove(a, Velocity)
      t.falsy(w.has(a, Velocity), 'remove')
      w.despawn(b)
      t.falsy(w.alive(b), 'despawn 延迟：alive 立即为 false')
      t.truthy(w.has(b, Position), '组件在 tick 末 flush 前仍可读')
      w.step()
      t.falsy(w.has(b, Position), 'flush 后组件消失')
      t.eq(w.spawn(Position()), 3, 'id 不回收')
      t.eq(w.tick, 1, 'step 推进 tick')
      const comp: ComponentDefWithDefaults<{ hp: number }> = defineComponent('Hp', (i) => ({ hp: 1, ...i }))
      const vd: VelocityData = { vx: 1, vy: 2 }
      const cd: ColliderData = Collider({ shape: 'aabb' }).data
      const shape: ColliderShape = cd.shape
      const td: TagData = { value: 'x' }
      const vis: VisualData = Visual({ key: 'k' }).data
      const space: VisualSpace = vis.space
      const stage: Stage = 'sim'
      t.eq([vd.vy, shape, td.value, space, stage], [2, 'aabb', 'x', 'world', 'sim'], '内置数据类型')
      const inst: ComponentInstance<{ hp: number }> = comp({ hp: 9 })
      t.eq(inst.data.hp, 9, 'ComponentDefWithDefaults 工厂')
      t.eq(inst.def.name, 'Hp', 'ComponentDefBase.name')
      const full: ComponentDef<{ x: number }> = defineComponent<{ x: number }>('FullX')
      t.eq(full({ x: 1 }).data.x, 1, 'ComponentDef（全量）')
      t.eq(componentByName('FullX')?.name, 'FullX', 'componentByName')
      t.truthy(registeredComponents().some((d: ComponentDefBase) => d.name === 'Lifetime'), 'registeredComponents 含 Lifetime')
      void (null as unknown as AnyComponentFactory)
      t.noErrors()
    },
  }),
  defineProbe({
    id: 'query_overloads',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = createWorld(defineScene({ name: 'q', systems: [] }), { components: [Lifetime] })
      w.spawn(Position(), Velocity(), Tag({ value: 'a' }), Visual({ key: 'a' }))
      w.spawn(Position(), Velocity(), Tag({ value: 'b' }))
      w.spawn(Position(), Tag({ value: 'c' }))
      w.spawn(Velocity())
      const one: number[] = []
      w.query(Position, (_id, p) => one.push(p.x))
      t.eq(one.length, 3, 'query(A)')
      const two: string[] = []
      w.query(Velocity, Position, (_id, v, p) => two.push(`${v.vx}:${p.x}`))
      t.eq(two.length, 2, 'query(A,B)')
      const three: string[] = []
      w.query(Position, Velocity, Tag, (_id, _p, _v, tg) => three.push(tg.value))
      t.eq(three, ['a', 'b'], 'query(A,B,C)')
      const four: string[] = []
      w.query(Tag, Position, Velocity, Visual, (_id, tg) => four.push(tg.value))
      t.eq(four, ['a'], 'query(A,B,C,D)')
      const raw: string[] = []
      w.queryRaw(['Tag', 'Position'], (id, tg) => raw.push(`${id}:${(tg as { value: string }).value}`))
      t.eq(raw, ['1:a', '2:b', '3:c'], 'queryRaw')
      const all: number[] = []
      w.queryRaw([], (id) => all.push(id))
      t.eq(all, [1, 2, 3, 4], 'queryRaw([]) 遍历全部')
      const none: number[] = []
      w.queryRaw(['Nope'], (id) => none.push(id))
      t.eq(none, [], 'queryRaw 未知组件 → 空')
    },
  }),
  defineProbe({
    id: 'snapshot_restore_save_load',
    ticks: 30,
    setup,
    expect: (_s, t) => {
      const w = t.world
      w.step(20)
      const snap: WorldSnapshot = w.snapshot()
      const h = w.hash()
      const tick = w.tick
      w.step(25)
      w.spawn(Position({ x: 99, y: 99 }))
      t.truthy(w.hash() !== h, '继续跑后哈希变化')
      let restored = 0
      w.events.on('snapshot:restored', () => restored++)
      w.restore(snap)
      t.eq(w.hash(), h, 'restore 回到快照哈希')
      t.eq(w.tick, tick, 'restore tick')
      w.step()
      t.eq(restored, 1, 'restore 后下一次 flush 派发 snapshot:restored')
      const afterStep = w.hash()
      const json = w.save()
      const w2 = createWorld(scene, { seed: 7, data: w.data.toJSON(), components: [Lifetime] })
      w2.load(json)
      t.eq(w2.hash(), afterStep, 'save → load 跨世界一致（存的是 step 之后的状态）')
      t.eq(w2.seed, 7, 'seed 是配置，不随存档')
      t.truthy(isPlainData({ a: [1, 'x', true, null] }) && !isPlainData(new Map()) && !isPlainData(NaN) && !isPlainData(() => 1), 'isPlainData')
      const st: WorldStats = w.stats()
      t.eq(st.tick, tick + 1, 'stats.tick')
      t.eq(w.plainBlackboard().rewinds, 0, 'rewinds 是公开键（进哈希）')
    },
  }),
  defineProbe({
    id: 'spawn_from_and_solids',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      const tpl = w.data.get<Record<string, EntityTemplate>>('entities')
      t.eq(Object.keys(tpl).sort(), ['beam', 'blob', 'probe', 'wall'], 'EntityTemplate 列表')
      const id = w.spawnFrom('blob', { Position: { x: 7 }, Lifetime: { ticks: 5 } })
      t.eq(w.get(id, Position)?.x, 7, 'spawnFrom 覆盖 Position')
      t.eq(w.get(id, Lifetime)?.ticks, 5, 'spawnFrom 覆盖 Lifetime')
      t.eq(w.get(id, Velocity)?.vy, -20, 'spawnFrom 保留模板其余字段')
      let threw = false
      try {
        w.spawnFrom('nope')
      } catch {
        threw = true
      }
      t.truthy(threw, '未知模板抛错')
      const solids: SolidInfo[] = w.querySolids({ x: 0, y: 0, w: 400, h: 300 })
      t.eq(solids.length, 2, '静态墙 + 探测器')
      t.eq(w.querySolids({ x: 0, y: 0, w: 400, h: 300 }, 2).length, 1, '按层掩码过滤（layer 2 = 探测器）')
      t.eq(w.querySolids({ x: 0, y: 0, w: 100, h: 100 }, 4).length, 0, '不相交 → 空')
      const wall = solids.find((s) => s.static)
      t.truthy(wall !== undefined && wall.shape === 'aabb' && wall.w === 40, 'SolidInfo 字段')
      t.eq(Collider({ shape: 'aabb', w: 4, h: 2 }).data.w, 4, 'Collider 工厂默认值')
    },
  }),
  defineProbe({
    id: 'datastore_and_options',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const d = new DataStore({ b: 2, a: 1 })
      t.eq(d.keys(), ['a', 'b'], 'DataStore.keys 排序')
      t.eq(d.get('a'), 1, 'DataStore.get')
      d.replace({ c: 3 })
      t.truthy(!d.has('a') && d.has('c'), 'DataStore.replace')
      t.eq(d.toJSON(), { c: 3 }, 'DataStore.toJSON')
      const opts: WorldOptions = { seed: 3, fixedDt: 1 / 30, systems: [], data: { k: 1 }, eventLogSize: 8, maxEventsPerTick: 50, components: [Lifetime] }
      const w = createWorld(defineScene({ name: 'o', systems: [], setup: (x) => x.spawn(Position()) }), opts)
      t.eq(w.fixedDt, 1 / 30, 'WorldOptions.fixedDt')
      t.eq(w.seed, 3, 'WorldOptions.seed')
      t.eq(w.data.get('k'), 1, 'WorldOptions.data')
      t.eq(w.stats().entities, 1, 'setup 执行')
      w.reload({ k: 2 })
      t.eq(w.data.get('k'), 2, 'reload 热重载')
      t.eq(w.recentEvents(5).length, 0, 'recentEvents')
      t.eq(w.eventCounts(), {}, 'eventCounts')
      t.eq(w.systems().sim.length, 0, 'systems()')
      t.eq(World.stages, [...STAGES], 'World.stages / STAGES')
      const sys: System = defineSystem('pre', 'noop', () => {})
      const sc: SceneDef = defineScene({ name: 's', systems: [sys] })
      t.eq(sc.systems[0]?.stage, 'pre', 'defineSystem / defineScene')
      t.eq(w.dump([Position.name], 10).length, 1, 'dump')
      t.eq(w.dump([Position.name], 0).length, 1, 'dump 超限 → truncated 行')
      void (null as unknown as Store)
    },
  }),
  defineProbe({
    id: 'probe_dsl',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const ctx: ProbeContext = { scene: { name: 'inner', systems: [defineSystem('sim', 'noop', () => {})] }, seed: 3, components: [Lifetime] }
      const inner: Probe<number> = defineProbe({ id: 'inner', ticks: 5, setup: (w) => w.spawn(Position()), expect: (id, tt) => tt.gt(id, 0, 'inner spawned') })
      const r: ProbeResult = runProbe(inner, ctx)
      const assertions: Assertion[] = r.assertions
      const si: ScriptedInput = { f: 1, type: 'key', button: 'a', phase: 'down' }
      t.eq([si.f, si.type, si.phase], [1, 'key', 'down'], 'ScriptedInput')
      void assertions
      t.truthy(r.ok && r.ticks === 5 && r.hash.length === 16, 'runProbe：ok / ticks / hash')
      t.eq(r.assertions[0]?.label, 'inner spawned', 'ProbeResult.assertions')
      const twice: ProbeTwiceResult = runProbeTwice(inner, ctx)
      const tools: AssertTools = t
      t.eq(typeof tools.eventCount, 'function', 'AssertTools')
      t.truthy(twice.deterministic && twice.a.hash === twice.b.hash, 'runProbeTwice 确定性')
      t.truthy(formatProbeReport(r).startsWith('✓ PASS  inner'), 'formatProbeReport')
      t.truthy(t.events.length >= 0 && typeof t.collisionPairCount('a', 'b') === 'number', 'AssertTools.events / collisionPairCount')
      t.countAtLeast('spawn', 0, 'countAtLeast')
      t.countAtMost('nope', 0, 'countAtMost')
      t.hashEquals(t.world.hash(), t.world.hash(), 'hashEquals')
    },
  }),
  defineProbe({
    id: 'rewind_and_pipeline',
    ticks: 230,
    setup,
    expect: (s, t) => {
      const w = s.world
      const tt = tuning(w)
      t.eq(w.blackboard.get(rewindCountKey), 1, `第 ${tt.rewindAt} tick 回滚一次`)
      t.eq(w.blackboard.get('rewinds'), 1, 'rewinds（公开键）')
      t.gte(Number(w.blackboard.get('entities')), 3, '回滚后世界继续运行：墙 + 探测器 + blob')
      t.eq(w.blackboard.get('solids'), 2, 'HUD solids')
      t.eq(w.blackboard.get('solidsMasked'), 1, 'HUD solidsMasked')
      t.lt(Number(w.blackboard.get('probeX')), 300, '探测器被墙挡回来了（x < 墙左缘 300）')
      t.between(Number(w.blackboard.get('detects')), 1, 2, '检测到墙 ≥ 1 次（回滚会倒带计数，回滚后再检测一次）')
      t.eq(w.blackboard.get('plain'), true, 'isPlainData(blobs)')
      t.truthy(String(w.blackboard.get('probeReport')).startsWith('✓ PASS  nested'), '嵌套 probe 报告')
      t.countAtLeast('spawn', 10, 'spawn 事件')
      t.truthy(w.get(w.ids()[0]!, Position) !== undefined, '实体有 Position')
      t.noErrors()
    },
  }),
  defineProbe({
    id: 'sensor_turns_around',
    ticks: 40, // 检测在头几 tick，高亮 30 tick：40 tick 后应恢复
    setup: (world) => {
      // 把探测器放在墙前 20 px：传感器范围 16 px → 几 tick 内就该折返
      world.get(findTagged(world, 'probe'), Position)!.x = 272
      return { world }
    },
    expect: (_s, t) => {
      const id = findTagged(t.world, 'probe')
      const v = t.world.get(id, Velocity)!
      const vis = t.world.get(id, Visual)!
      t.gte(Number(t.world.blackboard.get('detects')), 1, 'querySolids 传感器查到静态墙')
      t.lt(v.vx, 0, '折返：vx 变为负')
      t.lt(t.world.get(id, Position)!.x, 300, '从未进入墙内')
      t.eq(vis.key, 'probe', '40 tick 后（> 30 tick 高亮期已过）恢复普通外观')
      // 光束先碰到墙，方块没碰到：边缘到墙仍有 range 的距离
      const d = t.world.blackboard.get('_lastDetect') as { edge: number; beamEnd: number }
      const range = tuning(t.world).sensor.range
      t.lt(d.edge, 300, `折返时方块右缘 ${d.edge} 还没到墙（300）`)
      t.gte(d.beamEnd, 300, `光束末端 ${d.beamEnd} 已经碰到墙`)
      t.near(d.beamEnd - d.edge, range, 1e-6, `光束长度 = sensor.range ${range}`)
      t.eq(t.world.get(findTagged(t.world, 'beam'), Visual)!.key, 'beam', '光束恢复暗粉')
      t.eq(t.world.get(findTagged(t.world, 'beam'), UiRect)!.w, range, '光束宽度 = sensor.range')
    },
  }),

]

