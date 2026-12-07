import { describe, expect, it } from 'vitest'
import { defineSystem, defineScene, createWorld } from '../src/world/scene'
import { defineComponent, componentByName, registeredComponents, type ComponentDefWithDefaults } from '../src/world/component'
import { Collider, DataStore, Position, Tag, Velocity, Visual, World, isPlainData } from '../src/world'
import type { SceneDef, System } from '../src/world'

const Health = defineComponent<{ hp: number }>('Health', (i) => ({ hp: 100, ...i }))

function makeScene(extra: System[] = [], setup?: SceneDef['setup']): SceneDef {
  return defineScene({ name: 'test', systems: extra, setup })
}

describe('component registry', () => {
  it('defineComponent 带默认值与全量两种形态；内置名保留', () => {
    const Full = defineComponent<{ x: number }>('Full')
    expect(Full({ x: 1 }).data).toEqual({ x: 1 })
    expect(Health({ hp: 5 }).data).toEqual({ hp: 5 })
    expect(Health().data).toEqual({ hp: 100 })
    expect(() => defineComponent('Position', () => ({}))).toThrow(/reserved/)
    expect(componentByName('Health')?.name).toBe('Health')
    expect(componentByName('nope')).toBeUndefined()
    expect(registeredComponents().map((d) => d.name)).toEqual(expect.arrayContaining(['Position', 'Health', 'Full']))
  })

  it('同名后定义覆盖（热重载语义），World 创建时拷贝注册表', () => {
    defineComponent<{ v: number }>('Dup', () => ({ v: 1 }))
    defineComponent<{ v: number }>('Dup', () => ({ v: 2 }))
    expect(componentByName('Dup')).toBeTypeOf('function')
    const w = createWorld(makeScene())
    const def = componentByName('Dup') as ComponentDefWithDefaults<{ v: number }>
    const id = w.spawn(def())
    expect(w.get(id, def)).toEqual({ v: 2 })
  })
})

describe('World entities', () => {
  it('spawn 立即生效；get/has/count/ids；add/remove', () => {
    const w = createWorld(makeScene())
    const a = w.spawn(Position({ x: 1, y: 2 }), Velocity({ vx: 3, vy: 0 }))
    const b = w.spawn(Position({ x: 5, y: 5 }), Tag({ value: 'coin' }))
    expect(a).toBe(1)
    expect(b).toBe(2)
    expect(w.get(a, Position)?.x).toBe(1)
    expect(w.get(a, Position)?.px).toBe(1) // px 默认 = x
    expect(w.has(a, Position, Velocity)).toBe(true)
    expect(w.has(a, Tag)).toBe(false)
    expect(w.count(Position)).toBe(2)
    expect(w.ids()).toEqual([1, 2])
    w.add(a, Tag({ value: 'player' }), Health())
    expect(w.has(a, Tag)).toBe(true)
    expect(w.get(a, Health)?.hp).toBe(100)
    w.remove(a, Health)
    expect(w.has(a, Health)).toBe(false)
    expect(() => w.add(999, Health())).toThrow(/not alive/)
  })

  it('despawn 延迟到 tick 末：立即 alive=false，但组件在 flush 前仍可读', () => {
    const w = createWorld(makeScene())
    const a = w.spawn(Position(), Tag({ value: 'a' }))
    const seen: string[] = []
    const s = defineSystem('cleanup', 'look', (world) => {
      seen.push(`alive=${world.alive(a)} hasPos=${world.has(a, Position)}`)
    })
    const w2 = createWorld(makeScene([s]))
    const b = w2.spawn(Position(), Tag({ value: 'b' }))
    w2.despawn(b)
    expect(w2.alive(b)).toBe(false)
    expect(w2.has(b, Position)).toBe(true)
    w2.step()
    expect(seen).toEqual(['alive=false hasPos=true'])
    expect(w2.has(b, Position)).toBe(false)
    expect(w2.ids()).toEqual([])
    w2.despawn(b) // 重复 despawn 无害
    w2.step()
    expect(w2.tick).toBe(2)
    void a
  })

  it('id 单调递增不回收', () => {
    const w = createWorld(makeScene())
    const a = w.spawn(Position())
    w.despawn(a)
    w.step()
    expect(w.spawn(Position())).toBe(2)
    expect(w.spawn(Position())).toBe(3)
  })
})

describe('spawnFrom / data', () => {
  const data = {
    entities: {
      ball: { components: { Position: { x: 1, y: 2 }, Velocity: { vx: 9 }, Collider: { shape: 'circle', r: 4 } } },
      ghost: { components: { Position: {}, NoSuchComponent: {} } },
    },
    tuning: { speed: 10 },
  }

  it('模板生成 + 按组件名覆盖；未知模板/组件抛错', () => {
    const w = createWorld(makeScene([], undefined), { data })
    const id = w.spawnFrom('ball', { Position: { x: 100 }, Collider: { r: 8 } })
    expect(w.get(id, Position)).toMatchObject({ x: 100, y: 2 })
    expect(w.get(id, Velocity)?.vx).toBe(9)
    expect(w.get(id, Collider)?.r).toBe(8)
    expect(w.get(id, Collider)?.shape).toBe('circle')
    expect(() => w.spawnFrom('nope')).toThrow(/unknown entity template/)
    expect(() => w.spawnFrom('ghost')).toThrow(/not defined/)
    expect(w.data.get<{ speed: number }>('tuning').speed).toBe(10)
    expect(() => w.data.get('missing')).toThrow(/not loaded/)
  })

  it('reload 热重载整体替换', () => {
    const w = createWorld(makeScene(), { data })
    w.reload({ entities: { ball: { components: { Position: { x: 7 } } } } })
    expect(w.data.keys()).toEqual(['entities'])
    expect(w.data.get<typeof data.entities>('entities').ball.components.Position?.x).toBe(7)
    expect(() => w.data.get('tuning')).toThrow()
  })
})

describe('DataStore', () => {
  it('has/keys/get/replace/toJSON', () => {
    const d = new DataStore({ b: 2, a: 1 })
    expect(d.has('a')).toBe(true)
    expect(d.keys()).toEqual(['a', 'b'])
    expect(d.get('a')).toBe(1)
    expect(d.toJSON()).toEqual({ a: 1, b: 2 })
    d.replace({ c: 3 })
    expect(d.has('a')).toBe(false)
    expect(d.keys()).toEqual(['c'])
  })
})

describe('query', () => {
  it('1~4 个组件的重载，按最小存储迭代，数据按参数顺序', () => {
    const w = createWorld(makeScene())
    w.spawn(Position({ x: 1 }), Velocity({ vx: 1 }), Tag({ value: 'p' }), Visual({ key: 'a' }))
    w.spawn(Position({ x: 2 }), Velocity({ vx: 2 }), Tag({ value: 'q' }))
    w.spawn(Position({ x: 3 }), Tag({ value: 'r' }))
    w.spawn(Velocity({ vx: 4 }))
    const one: number[] = []
    w.query(Position, (_id, p) => one.push(p.x))
    expect(one).toEqual([1, 2, 3])
    const two: string[] = []
    w.query(Velocity, Position, (_id, v, p) => two.push(`${v.vx}:${p.x}`))
    expect(two).toEqual(['1:1', '2:2'])
    const three: string[] = []
    w.query(Position, Velocity, Tag, (id, p, v, t) => three.push(`${id}/${p.x}/${v.vx}/${t.value}`))
    expect(three).toEqual(['1/1/1/p', '2/2/2/q'])
    const four: string[] = []
    w.query(Tag, Position, Velocity, Visual, (_id, t, p, v, vis) => four.push(`${t.value}/${p.x}/${v.vx}/${vis.key}`))
    expect(four).toEqual(['p/1/1/a'])
    const raw: string[] = []
    w.queryRaw(['Tag', 'Position'], (id, t, p) => raw.push(`${id}:${(t as { value: string }).value}@${(p as { x: number }).x}`))
    expect(raw).toEqual(['1:p@1', '2:q@2', '3:r@3'])
    const all: number[] = []
    w.queryRaw([], (id) => all.push(id))
    expect(all).toEqual([1, 2, 3, 4])
    const none: number[] = []
    w.queryRaw(['NoSuch'], (id) => none.push(id))
    expect(none).toEqual([])
    // 第 5 个组件：曾静默丢弃（实现只展开到 4 个）→ 现在明确报错（any：故意绕过 4 个参数的重载，模拟调用方多给了一个组件）
    expect(() => (w.query as any)(Position, Velocity, Tag, Visual, Position, () => {})).toThrow(/最多 4 个组件/)
    expect(() => w.queryRaw(['Position', 'Velocity', 'Tag', 'Visual', 'Position'], () => {})).toThrow(/最多 4 个组件（收到 5：Position, Velocity, Tag, Visual, Position）/)
  })

  it('回调里收集、循环外执行：不要在 query 内 spawn/despawn', () => {
    const w = createWorld(makeScene())
    for (let i = 0; i < 3; i++) w.spawn(Position({ x: i }), Tag({ value: i % 2 ? 'kill' : 'keep' }))
    const toKill: number[] = []
    w.query(Tag, (id, t) => {
      if (t.value === 'kill') toKill.push(id)
    })
    for (const id of toKill) w.despawn(id)
    w.step()
    expect(w.count(Tag)).toBe(2)
  })
})

describe('step pipeline', () => {
  it('顺序：snapshotPrev → beginTick → pre → sim → post → flush → cleanup → despawn → tick++', () => {
    const log: string[] = []
    const w = createWorld(
      makeScene(
        [
          defineSystem('pre', 'pre', () => log.push('pre')),
          defineSystem('sim', 'emit', (world) => {
            world.events.emit('e', world.tick)
            log.push('sim')
          }),
          defineSystem('post', 'post', () => log.push('post')),
          defineSystem('cleanup', 'clean', () => log.push('cleanup')),
        ],
        (world) => {
          world.events.on('e', (e) => log.push(`handler@${e.tick}`))
          const a = world.spawn(Position({ x: 0, y: 0 }), Velocity({ vx: 1, vy: 2 }))
          world.blackboard.set('a', a)
          world.spawn(Position({ x: 9, y: 9 }), Tag({ value: 'temp' }))
        },
      ),
    )
    const move = defineSystem('sim', 'move', (world, dt) => {
      world.query(Position, Velocity, (_id, p, v) => {
        p.x += v.vx * dt
        p.y += v.vy * dt
      })
    })
    // 手动加系统：重新建一个带 move 的场景
    log.length = 0
    const w2 = createWorld(
      makeScene(
        [
          defineSystem('pre', 'pre', () => log.push('pre')),
          move,
          defineSystem('sim', 'emit', (world) => {
            world.events.emit('e', world.tick)
            log.push('sim')
          }),
          defineSystem('post', 'post', () => log.push('post')),
          defineSystem('cleanup', 'clean', (world) => {
            world.query(Tag, (id, t) => {
              if (t.value === 'temp') world.despawn(id)
            })
            log.push('cleanup')
          }),
        ],
        (world) => {
          world.events.on('e', (e) => log.push(`handler@${e.tick}`))
          world.spawn(Position({ x: 0, y: 0 }), Velocity({ vx: 60, vy: 0 }))
          world.spawn(Position({ x: 9, y: 9 }), Tag({ value: 'temp' }))
        },
      ),
    )
    const id = w2.ids()[0]!
    w2.step()
    expect(log).toEqual(['pre', 'sim', 'post', 'handler@0', 'cleanup']) // flush 在 post 之后
    expect(w2.get(id, Position)?.x).toBeCloseTo(1) // 60 * 1/60
    expect(w2.get(id, Position)?.px).toBe(0)
    expect(w2.count(Tag)).toBe(0)
    expect(w2.tick).toBe(1)
    w2.step()
    expect(w2.get(id, Position)?.px).toBeCloseTo(1)
    expect(w2.systems().sim.map((s) => s.name)).toEqual(['move', 'emit'])
    expect(World.stages).toEqual(['pre', 'sim', 'post', 'cleanup'])
    expect(w.tick).toBe(0)
  })

  it('输入快照在 step 内可读； setInput 累积到下一 tick', () => {
    const seen: boolean[] = []
    const s = defineSystem('sim', 'read', (world) => seen.push(world.input.buttons.a))
    const w = createWorld(makeScene([s]))
    w.setInput({ buttons: { a: true } })
    expect(w.input.buttons.a).toBe(false) // 尚未 beginTick
    w.step()
    expect(seen).toEqual([true])
  })
})

describe('querySolids', () => {
  it('返回与矩形相交的碰撞体，可按层掩码过滤', () => {
    const w = createWorld(makeScene())
    w.spawn(Position({ x: 10, y: 10 }), Collider({ shape: 'aabb', w: 20, h: 20, layer: 1, static: true }))
    w.spawn(Position({ x: 35, y: 10 }), Collider({ shape: 'circle', r: 5, layer: 2 }))
    w.spawn(Position({ x: 500, y: 500 }), Collider({ shape: 'circle', r: 5, layer: 1 }))
    const all = w.querySolids({ x: 0, y: 0, w: 40, h: 40 })
    expect(all.map((s) => s.shape).sort()).toEqual(['aabb', 'circle'])
    expect(all.find((s) => s.shape === 'aabb')).toMatchObject({ x: 10, y: 10, w: 20, h: 20, static: true, layer: 1 })
    expect(w.querySolids({ x: 0, y: 0, w: 40, h: 40 }, 2)).toHaveLength(1)
    expect(w.querySolids({ x: 0, y: 0, w: 40, h: 40 }, 4)).toHaveLength(0)
  })
})

describe('hash / snapshot / save', () => {
  const scene = (): SceneDef =>
    makeScene(
      [defineSystem('sim', 'move', (world, dt) => {
        world.query(Position, Velocity, (_id, p, v) => {
          p.x += v.vx * dt
        })
      })],
      (world) => {
        const r = world.rng.stream('spawn')
        for (let i = 0; i < 5; i++) {
          world.spawn(Position({ x: r.range(0, 100), y: 0 }), Velocity({ vx: 10, vy: 0 }), Tag({ value: `e${i}` }))
        }
        world.blackboard.set('score', 0)
        world.blackboard.set('_cache', { buf: [1, 2, 3] })
      },
    )

  it('同 seed 同操作 → 同哈希；状态变化 → 哈希变化；包含 rng 与 blackboard', () => {
    const a = createWorld(scene(), { seed: 3 })
    const b = createWorld(scene(), { seed: 3 })
    const c = createWorld(scene(), { seed: 4 })
    expect(a.hash()).toBe(b.hash())
    expect(a.hash()).not.toBe(c.hash())
    a.step(10)
    b.step(10)
    expect(a.hash()).toBe(b.hash())
    const h0 = a.hash()
    a.blackboard.set('score', 5)
    const h1 = a.hash()
    expect(h1).not.toBe(h0)
    a.rng.stream('other').next() // 新流状态进哈希
    expect(a.hash()).not.toBe(h1)
    const h2 = a.hash()
    a.blackboard.set('_fn', () => 1) // 不可序列化 → 不进哈希
    expect(a.hash()).toBe(h2)
    expect(a.hash()).toHaveLength(16)
  })

  it('snapshot → 改 → restore → 哈希回到快照值；rng/tick/nextId/输入一并恢复', () => {
    const w = createWorld(scene(), { seed: 3 })
    w.step(5)
    w.setInput({ buttons: { left: true } })
    w.step(2)
    const snap = w.snapshot()
    const h = w.hash()
    const tick = w.tick
    w.step(20)
    w.spawn(Position())
    w.blackboard.set('score', 99)
    expect(w.hash()).not.toBe(h)
    let restored = 0
    w.events.on('snapshot:restored', () => restored++)
    w.restore(snap)
    expect(w.hash()).toBe(h)
    expect(w.tick).toBe(tick)
    expect(restored).toBe(0)
    w.step()
    expect(restored).toBe(1) // 快照事件在下一次 flush 派发
    expect(w.blackboard.get('_cache')).toEqual({ buf: [1, 2, 3] })
    expect(w.blackboard.get('score')).toBe(0)
    expect(w.spawn(Position())).toBe(w.ids()[w.ids().length - 1]!) // nextId 从快照续起
  })

  it('组件里的 -0（Math.round(-0.4) 这类）：snapshot / save 往返后哈希不变（曾 restore 后 -0 变 0 → 哈希对不上；T3 climb-peak）', () => {
    const w = createWorld(scene(), { seed: 3 })
    const id = w.spawn(Position({ x: 1, y: 2 }))
    w.get(id, Position)!.x = Math.round(-0.4) // -0
    expect(Object.is(w.get(id, Position)!.x, -0)).toBe(true)
    const h = w.hash()
    const snap = w.snapshot()
    w.restore(snap)
    expect(w.hash()).toBe(h)
    const saved = w.save()
    w.load(saved)
    expect(w.hash()).toBe(h)
  })

  it('组件数据必须 JSON 可往返：NaN / Infinity / 函数 / Map / Date / 类实例 / 循环引用在 spawn / add 时就报错（曾静默进快照 → restore 后失真）；undefined 值的键可以', () => {
    const w = createWorld(makeScene())
    const msg = (fn: () => unknown): string => {
      try {
        fn()
        return 'no throw'
      } catch (e) {
        return (e as Error).message
      }
    }
    const Probe = defineComponent<{ v?: unknown }>('PureProbe', (i) => ({ v: 0, ...i }))
    expect(msg(() => w.spawn(Probe({ v: NaN })))).toBe('component PureProbe: 数据必须 JSON 可往返 —— v = NaN')
    expect(msg(() => w.spawn(Probe({ v: -Infinity })))).toMatch(/v = -Infinity/)
    expect(msg(() => w.spawn(Probe({ v: new Map() })))).toMatch(/v 是 Map（/)
    expect(msg(() => w.spawn(Probe({ v: new Date(0) })))).toMatch(/v 是 Date（/)
    expect(msg(() => w.spawn(Probe({ v: () => 1 })))).toMatch(/v 是 function/)
    class Vec {
      x = 0
    }
    expect(msg(() => w.spawn(Probe({ v: { a: [1, { b: new Vec() }] } })))).toMatch(/v\.a\[1\]\.b 是 Vec（/)
    const cyc: Record<string, unknown> = {}
    cyc.self = cyc
    expect(msg(() => w.spawn(Probe({ v: cyc })))).toMatch(/v\.self 有循环引用/)
    // 合法：有限数 / 字符串 / 布尔 / null / 数组 / 纯对象 / undefined 值的键（JSON 往返去掉它，哈希也不计它）
    const id = w.spawn(Probe({ v: undefined }))
    expect(w.get(id, Probe)).toEqual({})
    const pid = w.spawn(Position({ x: 1 }), Tag({ value: 'p' }))
    expect(msg(() => w.add(pid, Probe({ v: [1, 2, { ok: true, no: undefined }] })))).toBe('no throw')
    expect(msg(() => w.add(pid, Probe({ v: [1, -Infinity] })))).toMatch(/component PureProbe: 数据必须 JSON 可往返 —— v\[1\] = -Infinity/)
    // 原地改写绕过了写入校验（world.get(...).x = NaN）：哈希不替它圆谎 —— restore 之后 NaN 经 JSON 变成 null，差异被暴露而不是被掩盖
    w.get(pid, Position)!.x = NaN
    const before = w.hash()
    w.restore(w.snapshot())
    expect(w.get(pid, Position)!.x).toBeNull()
    expect(w.hash()).not.toBe(before)
  })

  it('同一快照可以 restore 多次：组件数据必须克隆（曾引用快照里的对象 → 第二次分支拿到第一条分支改过的状态）', () => {
    const w = createWorld(scene(), { seed: 3 })
    w.step(3)
    const snap = w.snapshot()
    const h = w.hash()
    const snapData = snap.stores['Position']![0]![1] as { x: number }
    const x0 = snapData.x
    // 第一条分支：走 20 tick 再回来
    w.step(20)
    w.restore(snap)
    expect(w.hash()).toBe(h)
    expect(snapData.x, '快照里的组件数据不被运行中的世界污染').toBe(x0)
    // 第二条分支：也要从同一个快照出发（曾经：第一次 restore 后的 step 改了快照本身 → 第二次 restore 哈希不同）
    w.step(7)
    w.restore(snap)
    expect(w.hash()).toBe(h)
    const live = w.get(w.ids()[0]!, Position)!
    expect(live).not.toBe(snapData) // 活对象与快照对象不是同一个引用
    live.x += 100
    expect(snapData.x).toBe(x0)
  })

  it('restore 后继续跑与不中断的运行逐 tick 一致（分支调试的基础）', () => {
    const w = createWorld(scene(), { seed: 9 })
    const reference = createWorld(scene(), { seed: 9 })
    w.step(10)
    reference.step(10)
    const snap = w.snapshot()
    w.step(30)
    const straightHash = w.hash()
    w.restore(snap)
    for (let i = 0; i < 30; i++) {
      w.step()
      reference.step()
    }
    expect(w.hash()).toBe(straightHash)
    expect(reference.hash()).toBe(straightHash)
  })

  it('save / load JSON 往返', () => {
    const w = createWorld(scene(), { seed: 3 })
    w.step(7)
    const json = w.save()
    expect(typeof json).toBe('string')
    const h = w.hash()
    w.step(100)
    const w2 = createWorld(scene(), { seed: 999 })
    w2.load(json)
    expect(w2.hash()).toBe(h)
    expect(w2.seed).toBe(999) // seed 是配置，不随存档
    w.restore(JSON.parse(json) as ReturnType<typeof w.snapshot>)
    w2.step(5)
    w.step(5)
    expect(w2.hash()).toBe(w.hash())
  })

  it('isPlainData', () => {
    expect(isPlainData({ a: [1, 'x', true, null] })).toBe(true)
    expect(isPlainData(NaN)).toBe(false)
    expect(isPlainData(Infinity)).toBe(false)
    expect(isPlainData(() => 1)).toBe(false)
    expect(isPlainData(new Map())).toBe(false)
    expect(isPlainData({ a: undefined })).toBe(false)
    class Foo {
      x = 1
    }
    expect(isPlainData(new Foo())).toBe(false)
  })
})

describe('dump / stats / eventCounts', () => {
  it('dump 按名字导出行并截断；stats 计数', () => {
    const w = createWorld(makeScene())
    for (let i = 0; i < 5; i++) w.spawn(Position({ x: i, y: 0, px: i, py: 0 }), Tag({ value: `t${i}` }))
    const rows = w.dump([Position.name, Tag.name], 3)
    expect(rows).toHaveLength(4)
    expect(rows[3]).toEqual({ truncated: true })
    expect(rows[0]).toEqual({ id: 1, Position: { x: 0, y: 0, px: 0, py: 0 }, Tag: { value: 't0' } })
    expect(w.stats()).toEqual({ tick: 0, entities: 5, components: { Position: 5, Tag: 5 } })
    w.events.emit('x', 1)
    w.events.emit('x', 1)
    w.step()
    expect(w.eventCounts()).toEqual({ x: 2 })
    expect(w.recentEvents(1)[0]?.type).toBe('x')
  })
})
