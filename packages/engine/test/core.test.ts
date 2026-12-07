import { describe, expect, it } from 'vitest'
import {
  Accumulator, EventBus, FIXED_DT, HashState, Rng, RngStreams, ALL_LAYERS, approxEq, clamp, damp, dist, dot,
  hashString, hashString64, layer, len, lerp, masksMatch, rectContains, rectFromCenter, rectsOverlap, stableStringify,
  tickToSec, secToTick, sign, sub, v2,
} from '../src/core'

describe('Rng', () => {
  it('算法冻结：seed 42 / 7 与命名流的前几个值钉死（变异测试抓出来的缺口：改 mulberry32 的任何常数 = 所有回放 / 裁决哈希失效，这里必须红）', () => {
    const a = new Rng(42)
    expect(Array.from({ length: 6 }, () => a.next())).toEqual([0.6011037519201636, 0.44829055899754167, 0.8524657934904099, 0.6697340414393693, 0.17481389874592423, 0.5265925421845168])
    const r = new Rng(7)
    expect([r.int(3, 5), r.int(3, 5), r.range(10, 20), r.sign(), r.sign(), r.pick(['a', 'b', 'c']), r.chance(0.5)]).toEqual([3, 3, 19.7690763277933, 1, 1, 'b', true])
    const s = new RngStreams(5)
    const x = s.stream('x')
    const y = s.stream('y')
    expect([x.next(), x.next(), x.next()]).toEqual([0.9595759767107666, 0.9890494178980589, 0.11290062358602881])
    expect([y.next(), y.next(), y.next()]).toEqual([0.3132268839981407, 0.30769550194963813, 0.6138935568742454])
    // fork：从父流抽一个数当种子（不同父流 → 不同子流）
    expect(new Rng(42).fork().next()).toBe(0.247618728550151)
    expect(new Rng(7).fork().next()).toBe(0.3792292682919651)
    // 单值区间合法（min == max 不抛错）
    expect(new Rng(3).int(3, 3)).toBe(3)
    expect(new Rng(3).int(-2, -2)).toBe(-2)
  })

  it('同 seed 同序列；不同 seed 不同', () => {
    const a = new Rng(42)
    const b = new Rng(42)
    const c = new Rng(43)
    const sa = Array.from({ length: 8 }, () => a.next())
    const sb = Array.from({ length: 8 }, () => b.next())
    expect(sa).toEqual(sb)
    expect(sa).not.toEqual(Array.from({ length: 8 }, () => c.next()))
    for (const v of sa) {
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
  })

  it('int 闭区间、range 半开、pick 非空、sign 二值', () => {
    const r = new Rng(7)
    for (let i = 0; i < 200; i++) {
      const v = r.int(3, 5)
      expect(v).toBeGreaterThanOrEqual(3)
      expect(v).toBeLessThanOrEqual(5)
      const f = r.range(10, 20)
      expect(f).toBeGreaterThanOrEqual(10)
      expect(f).toBeLessThan(20)
      expect([-1, 1]).toContain(r.sign())
      expect(['a', 'b']).toContain(r.pick(['a', 'b']))
    }
    expect(() => r.int(5, 1)).toThrow()
    expect(() => r.pick([])).toThrow()
  })

  it('state 可读写：存取后序列一致；fork 前进一步且不与父流相关', () => {
    const r = new Rng(99)
    r.next()
    r.next()
    const saved = r.state
    const seq = [r.next(), r.next(), r.next()]
    r.state = saved
    expect([r.next(), r.next(), r.next()]).toEqual(seq)
    const f = r.fork()
    expect(r.state).not.toBe(f.state)
    expect(f.next()).not.toBe(r.next())
  })
})

describe('RngStreams', () => {
  it('命名流互相独立：新增一个用途不扰动其他流', () => {
    const a = new RngStreams(5)
    const b = new RngStreams(5)
    const sa = a.stream('spawn')
    const seq = [sa.next(), sa.next()]
    b.stream('loot').next()
    b.stream('loot').next()
    const sb = b.stream('spawn')
    expect([sb.next(), sb.next()]).toEqual(seq)
  })

  it('snapshot / restore 往返', () => {
    const s = new RngStreams(1)
    s.stream('x').next()
    s.stream('y').next()
    s.stream('y').next()
    const snap = s.snapshot()
    expect(Object.keys(snap)).toEqual(['x', 'y'])
    const next = s.stream('x').next()
    s.restore(snap)
    expect(s.stream('x').next()).toBe(next)
  })
})

describe('hash', () => {
  it('结果钉死：FNV-1a 常数、两个种子、UTF-8（多字节 / 代理对）、HashState 的分隔与 -0 都是契约（变异测试抓出来的缺口）', () => {
    expect(hashString64('abc')).toBe('1a47e90b58756287')
    expect(hashString64('hello')).toBe('4f9f2cab21793a17')
    expect(hashString64('')).toBe('811c9dc59e3779b9')
    expect(hashString64('中文')).toBe('c488f0454565aa71')
    expect(hashString64('😀')).toBe('33a29608825ec824')
    expect(hashString64('aé')).toBe('79d7a1fc87656c28')
    expect(new HashState().update(1).updateString('x').update(-0).digest()).toBe('a5ab8fbd0258a8b1')
    // HashState.update 按 IEEE754 字节喂入：-0 与 0 不同（世界哈希里的组件数字走 stableStringify，-0 在那里归 0；update 只喂 tick / id）
    expect(new HashState().update(1).updateString('x').update(0).digest()).toBe('4a0c093da6b92231')
    expect(new HashState().updateString('中文').update(1.5).digest()).toBe('def144d175c75740')
    // UTF-8 每个边界都踩到：1 / 2 / 3 / 4 字节的上下界、代理对的两端、落单的高代理
    // 顺序有意：有效对（hi = d800 / d83d / dbff）、落单高代理、BMP 字符紧挨落单低代理、两个落单低代理、高代理紧挨普通 BMP 字符
    const edge = String.fromCodePoint(0x7f, 0x80, 0x7ff, 0x800, 0xffff, 0x1f600, 0x10000, 0xd800, 0xdbff, 0x4e2d, 0xdc00, 0xdc00, 0xdc00, 0xd900, 0xe000, 0x10ffff)
    expect(hashString64(edge)).toBe('3054a6f8f841b96c')
    expect(hashString(edge)).toBe(3348301053)
    expect(new HashState().updateString(edge).digest()).toBe('82daba75fb7d0111')
    expect(stableStringify({ z: [1, { y: NaN, x: -0 }], a: 's' })).toBe('{"a":"s","z":[1,{"x":0,"y":NaN}]}')
  })

  it('hashString64 稳定且区分大小写/空格', () => {
    expect(hashString64('abc')).toBe(hashString64('abc'))
    expect(hashString64('abc')).toHaveLength(16)
    expect(hashString64('abc')).not.toBe(hashString64('ABC'))
    expect(hashString64('a b')).not.toBe(hashString64('ab'))
    expect(hashString('')).toBe(0x811c9dc5)
  })

  it('stableStringify 键序无关、保留 NaN/Infinity、-0 = 0（JSON 可往返）、函数→fn', () => {
    expect(stableStringify({ b: 1, a: [2, 3] })).toBe(stableStringify({ a: [2, 3], b: 1 }))
    expect(stableStringify({ a: [2, 3], b: 1 })).toBe('{"a":[2,3],"b":1}')
    expect(stableStringify(NaN)).toBe('NaN')
    expect(stableStringify(-Infinity)).toBe('-Infinity')
    expect(stableStringify(-0)).toBe('0') // 曾是 '-0'：快照走 JSON，restore 后 -0 变 0 → 哈希对不上（climb-peak 到处写 `+ 0`）
    expect(stableStringify({ oy: -0 })).toBe(stableStringify({ oy: 0 }))
    expect(stableStringify({ f: () => 1 })).toBe('{"f":fn}')
    expect(stableStringify({ u: undefined, a: 1 })).toBe('{"a":1}')
  })

  it('HashState 顺序敏感且字段有分隔', () => {
    const h1 = new HashState().update(12).update(3).digest()
    const h2 = new HashState().update(1).update(23).digest()
    expect(h1).not.toBe(h2)
    expect(new HashState().update(12).update(3).digest()).toBe(h1)
    expect(new HashState().updateString('ab').updateString('c').digest()).not.toBe(new HashState().updateString('a').updateString('bc').digest())
    expect(h1).toHaveLength(16)
  })
})

describe('EventBus', () => {
  it('emit 入队，flush 按序派发并写 ring log；handler 内再 emit 也在本次 flush', () => {
    let tick = 0
    const bus = new EventBus(() => tick, 3)
    const seen: string[] = []
    bus.on('a', (e) => {
      seen.push(`a@${e.tick}:${String(e.payload)}`)
      bus.emit('c', 're')
    })
    bus.on('c', (e) => seen.push(`c@${e.tick}`))
    bus.emit('a', 1)
    expect(bus.pending).toBe(1)
    expect(seen).toEqual([])
    tick = 1
    expect(bus.flush()).toBe(2)
    expect(seen).toEqual(['a@0:1', 'c@1']) // 派发期间再发出的事件也在本次 flush 内
    bus.emit('c', 0)
    tick = 2
    bus.flush()
    expect(seen).toEqual(['a@0:1', 'c@1', 'c@1'])
    expect(bus.recent(10).map((e) => e.type)).toEqual(['a', 'c', 'c'])
    bus.emit('x', 0)
    bus.flush()
    expect(bus.recent(10).length).toBe(3) // ring 上限 3
    expect(bus.counts()).toEqual({ c: 2, x: 1 }) // counts 基于 ring log：a 已被淘汰
    bus.clearLog()
    expect(bus.recent(10)).toEqual([])
  })

  it('退订后不再触发；事件风暴超过上限抛错', () => {
    const bus = new EventBus(() => 0, 10, 5)
    let n = 0
    const off = bus.onAny(() => n++)
    off()
    bus.emit('q', 0)
    bus.flush()
    expect(n).toBe(0)
    for (let i = 0; i < 6; i++) bus.emit('q', i)
    expect(() => bus.flush()).toThrow(/storm/)
  })
})

describe('time', () => {
  it('Accumulator 固定步长：步数、追帧上限、alpha', () => {
    const acc = new Accumulator(FIXED_DT, 5)
    expect(acc.push(FIXED_DT * 3)).toBe(3)
    expect(acc.alpha).toBeLessThan(1e-9)
    expect(acc.push(FIXED_DT * 0.5)).toBe(0)
    expect(acc.alpha).toBeCloseTo(0.5)
    expect(acc.push(FIXED_DT * 0.6)).toBe(1)
    expect(acc.push(10)).toBe(5) // 单帧上限 0.25s → 最多 ~15 步，但追帧上限 5，余量丢弃
    expect(acc.alpha).toBe(0)
    acc.reset()
    expect(acc.alpha).toBe(0)
    expect(tickToSec(60)).toBe(1)
    expect(secToTick(1)).toBe(60)
  })
})

describe('math & layers', () => {
  it('vec/rect 基础', () => {
    const a = v2(1, 2)
    const b = v2(4, 6)
    expect(sub(b, a)).toEqual({ x: 3, y: 4 })
    expect(len(sub(b, a))).toBe(5)
    expect(dot(a, b)).toBe(16)
    expect(dist(a, b)).toBe(5)
    expect(clamp(5, 0, 3)).toBe(3)
    expect(lerp(0, 10, 0.25)).toBe(2.5)
    expect(sign(-3)).toBe(-1)
    expect(approxEq(0.1 + 0.2, 0.3, 1e-9)).toBe(true)
    expect(damp(0, 100, 10, 1 / 60)).toBeCloseTo(100 * (1 - Math.exp(-10 / 60)))
    const r = rectFromCenter(10, 10, 20, 10)
    expect(r).toEqual({ x: 0, y: 5, w: 20, h: 10 })
    expect(rectContains(r, 10, 10)).toBe(true)
    expect(rectContains(r, 11, 16)).toBe(false)
    expect(rectsOverlap(r, { x: 19, y: 6, w: 5, h: 5 })).toBe(true)
    expect(rectsOverlap(r, { x: 20, y: 6, w: 5, h: 5 })).toBe(false)
  })

  it('damp 帧率无关：两步 1/120 ≈ 一步 1/60', () => {
    const one = damp(0, 100, 8, 1 / 60)
    const two = damp(damp(0, 100, 8, 1 / 120), 100, 8, 1 / 120)
    expect(Math.abs(one - two)).toBeLessThan(1e-9)
  })

  it('layer 位与 masksMatch 双向', () => {
    expect(layer(0)).toBe(1)
    expect(layer(3)).toBe(8)
    expect(() => layer(32)).toThrow()
    const player = { layer: layer(0), mask: layer(1) | layer(2) }
    const ball = { layer: layer(1), mask: ALL_LAYERS }
    const wall = { layer: layer(2), mask: layer(0) }
    const ghost = { layer: layer(3), mask: ALL_LAYERS }
    expect(masksMatch(player, ball)).toBe(true)
    expect(masksMatch(ball, player)).toBe(true)
    expect(masksMatch(player, wall)).toBe(true)
    expect(masksMatch(wall, ball)).toBe(false)
    expect(masksMatch(player, ghost)).toBe(false)
    expect(masksMatch(player, { layer: layer(1), mask: 0 })).toBe(false) // 对方不看玩家
  })
})
