import { describe, expect, it } from 'vitest'
import {
  FLIP_H, FLIP_V, buildTileColliders, flipsOf, gidOf, gidRange, mergeSolidRects, parseTiledMap, solidGrid, tileAnimationFrame, tileRangeOf, tileSourceRect,
  type TiledMap,
} from '../src/tilemap/tilemap'
import { Camera, activeCamera, cameraFollow, cameraSystem, clampCamera, cullRect, screenToWorld, viewportRect, worldToScreen } from '../src/camera/camera'
import { EASE_NAMES, TweenManager, easings } from '../src/tween/tween'
import { Position, Tag, createWorld, defineScene } from '../src/world'

const map: TiledMap = parseTiledMap({
  orientation: 'orthogonal',
  width: 4,
  height: 3,
  tilewidth: 16,
  tileheight: 16,
  tilesets: [{ firstgid: 1, name: 't', tilewidth: 16, tileheight: 16, tilecount: 6, columns: 3, imagewidth: 48, imageheight: 32, margin: 0, spacing: 0, image: 'tiles.png', tiles: [{ id: 5, animation: [{ tileid: 5, duration: 100 }, { tileid: 4, duration: 300 }] }] }],
  layers: [
    { name: 'ground', width: 4, height: 3, data: [1, 1, 0, 0, 1 | FLIP_H, 1, 0, 2, 0, 0, 1, 1] },
    { name: 'deco', width: 4, height: 3, data: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3], opacity: 0.5, visible: false },
  ],
})

describe('tilemap', () => {
  it('解析：图层、图集、动画、翻转位；错误输入抛错', () => {
    expect(map.layers.map((l) => [l.name, l.cells.length])).toEqual([['ground', 12], ['deco', 12]])
    expect(map.tilesets[0]).toMatchObject({ firstgid: 1, columns: 3, tileCount: 6, tileWidth: 16, image: 'tiles.png' })
    expect(map.animations[5]).toEqual({ frames: [5, 4], durations: [100, 300], totalMs: 400 })
    expect(parseTiledMap(map)).toBe(map) // 幂等
    expect(map.layers[1]).toMatchObject({ opacity: 0.5, visible: false })
    expect([gidOf(map.layers[0]!.cells[4]!), flipsOf(map.layers[0]!.cells[4]!)]).toEqual([1, { h: true, v: false, d: false }])
    expect(flipsOf(FLIP_V | FLIP_H | 2)).toEqual({ h: true, v: true, d: false })
    expect(flipsOf(0x20000000 | 2)).toEqual({ h: false, v: false, d: true })
    expect(() => parseTiledMap({ orientation: 'isometric' })).toThrow(/orthogonal/)
    expect(() => parseTiledMap({ orientation: 'orthogonal', width: 1, height: 1, tilewidth: 8, tileheight: 8, tilesets: [], layers: [{ name: 'a', width: 1, height: 1, data: [1] }] })).toThrow(/exactly one tileset/)
    expect(() => parseTiledMap({ orientation: 'orthogonal', width: 1, height: 1, tilewidth: 8, tileheight: 8, tilesets: [], layers: [] })).toThrow(/no layers/)
    expect(() => parseTiledMap({ orientation: 'orthogonal', width: 1, height: 1, tilewidth: 8, tileheight: 8, tilesets: [{ source: 'x.tsj' }], layers: [{ name: 'a', width: 1, height: 1, data: [0] }] })).toThrow(/firstgid/)
    expect(() => parseTiledMap({ orientation: 'orthogonal', width: 2, height: 1, tilewidth: 8, tileheight: 8, tilesets: [{ firstgid: 1 }], layers: [{ name: 'a', width: 2, height: 1, data: [1] }] })).toThrow(/expected 2/)
    expect(() => parseTiledMap({ orientation: 'orthogonal', width: 1, height: 1, tilewidth: 8, tileheight: 8, tilesets: [{ firstgid: 1 }], layers: [{ name: 'a', width: 1, height: 1, data: 'AAAA' }] })).toThrow(/base64/)
    const ext = parseTiledMap({ orientation: 'orthogonal', width: 1, height: 1, tilewidth: 8, tileheight: 8, tilesets: [{ source: 'x.tsj', firstgid: 5 }], layers: [{ name: 'a', width: 1, height: 1, data: [0] }] }, { tileset: { name: 'ext', columns: 2, tileCount: 4 } })
    expect(ext.tilesets[0]).toMatchObject({ firstgid: 5, name: 'ext', columns: 2, tileCount: 4, source: 'x.tsj' })
  })

  it('实心格（含图层过滤 / 可见性 / 自定义判定）与贪心合并', () => {
    const grid = solidGrid(map)
    expect(grid).toEqual([true, true, false, false, true, true, false, true, false, false, true, true].map((v) => v))
    expect(solidGrid(map, { layers: ['deco'] })).toEqual([false, false, false, false, false, false, false, false, false, false, false, false]) // deco 不可见
    expect(solidGrid(map, { layers: ['deco'], test: (_c, gid) => gid !== 0 })).toEqual([false, false, false, false, false, false, false, false, false, false, false, false])
    const rects = mergeSolidRects(grid, 4, 3, 16, 16)
    // 行 0: [0,2) ; 行 1: [0,2) 合并 → 2×2 ; (3,1) 单格 ; 行 2: [2,4)
    expect(rects).toEqual([
      { x: 0, y: 0, w: 32, h: 32 },
      { x: 48, y: 16, w: 16, h: 16 },
      { x: 32, y: 32, w: 32, h: 16 },
    ])
    expect(mergeSolidRects([true, true, true], 3, 1, 10, 10)).toEqual([{ x: 0, y: 0, w: 30, h: 10 }]) // Rect 的 x/y 是左上角
    const specs = buildTileColliders(map, { layers: ['ground'], layer: 4, mask: 3 })
    expect(specs).toHaveLength(3)
    expect(specs[0]).toEqual({ x: 0, y: 0, w: 32, h: 32, layer: 4, mask: 3 })
    expect(specs.length).toBeLessThanOrEqual(7) // 矩形数（3）≤ 实心格数（7）
    expect(specs.reduce((a, r) => a + (r.w * r.h) / 256, 0)).toBe(7) // 合并后覆盖面积恰好等于实心格面积（无过度覆盖）
  })

  it('动画帧、源矩形、gid 范围、可见范围', () => {
    const anim = map.animations[5]!
    expect([tileAnimationFrame(anim, 0), tileAnimationFrame(anim, 99), tileAnimationFrame(anim, 100), tileAnimationFrame(anim, 399), tileAnimationFrame(anim, 400), tileAnimationFrame(anim, -1)]).toEqual([5, 5, 4, 4, 5, 4])
    const ts = map.tilesets[0]!
    expect(tileSourceRect(ts, 0)).toEqual({ x: 0, y: 0, w: 16, h: 16 })
    expect(tileSourceRect(ts, 4)).toEqual({ x: 16, y: 16, w: 16, h: 16 })
    expect(tileSourceRect({ ...ts, margin: 2, spacing: 1 }, 4)).toEqual({ x: 2 + 1 * 17, y: 2 + 1 * 17, w: 16, h: 16 })
    expect(gidRange(map)).toEqual([1, 6])
    expect(tileRangeOf(map, { x: 10, y: 10, w: 20, h: 20 }, 0)).toEqual({ c0: 0, c1: 2, r0: 0, r1: 2 })
    expect(tileRangeOf(map, { x: -100, y: -100, w: 1000, h: 1000 }, 1)).toEqual({ c0: 0, c1: 4, r0: 0, r1: 3 })
  })
})

describe('camera', () => {
  const W = 400
  const H = 300
  it('跟随：帧率无关平滑；硬跟随', () => {
    const a = Camera().data
    a.smooth = 8
    cameraFollow(a, 100, 0, 1 / 60)
    const one = a.x
    const b = Camera().data
    b.smooth = 8
    cameraFollow(b, 100, 0, 1 / 120)
    cameraFollow(b, 100, 0, 1 / 120)
    expect(Math.abs(one - b.x)).toBeLessThan(1e-9)
    const hard = Camera().data
    hard.smooth = 0
    cameraFollow(hard, 42, 7, 1 / 60)
    expect([hard.x, hard.y]).toEqual([42, 7])
  })
  it('钳位、世界↔屏幕、剔除矩形、视口矩形', () => {
    const c = Camera({ bounds: { x: 0, y: 0, w: 800, h: 600 } }).data
    c.x = -500
    c.y = 5000
    clampCamera(c, W, H)
    expect([c.x, c.y]).toEqual([200, 450])
    c.zoom = 2
    c.x = 10
    clampCamera(c, W, H)
    expect(c.x).toBe(100)
    const small = Camera({ bounds: { x: 0, y: 0, w: 100, h: 50 } }).data
    small.x = 999
    clampCamera(small, W, H)
    expect([small.x, small.y]).toEqual([50, 25]) // 边界比视图小 → 居中
    const nb = Camera().data
    nb.x = 12345
    clampCamera(nb, W, H)
    expect(nb.x).toBe(12345) // 无边界不钳位
    const cam = Camera({ x: 100, y: 50, zoom: 2 }).data
    const s = worldToScreen(cam, W, H, 100, 50)
    expect(s).toEqual({ x: 200, y: 150 })
    expect(worldToScreen(cam, W, H, 110, 50)).toEqual({ x: 220, y: 150 })
    expect(screenToWorld(cam, W, H, 220, 150)).toEqual({ x: 110, y: 50 })
    const pip = Camera({ vx: 0.75, vy: 0, vw: 0.25, vh: 0.25, zoom: 0.5 }).data
    expect(viewportRect(pip, W, H)).toEqual({ x: 300, y: 0, w: 100, h: 75 })
    expect(worldToScreen(pip, W, H, 0, 0)).toEqual({ x: 350, y: 37.5 })
    expect(cullRect(cam, W, H)).toEqual({ x: 0, y: -25, w: 200, h: 150 })
  })
  it('activeCamera 优先级；cameraSystem 跟随 + 钳位；进哈希', () => {
    let cam2 = 0
    const scene = defineScene({
      name: 'cam',
      systems: [cameraSystem(W, H)],
      setup(world) {
        const target = world.spawn(Position({ x: 1000, y: 1000 }), Tag({ value: 'player' }))
        world.spawn(Camera({ priority: 0, vx: 0.75, vw: 0.25, vh: 0.25, zoom: 0.5 }))
        cam2 = world.spawn(Camera({ priority: 1, target, bounds: { x: 0, y: 0, w: 2000, h: 2000 }, smooth: 0 }))
      },
    })
    const w = createWorld(scene)
    const act = activeCamera(w) // spawn 立即可 query，不必等 step
    expect(act?.id).toBe(cam2)
    w.step()
    expect([act?.cam.x, act?.cam.y]).toEqual([1000, 1000])
    const h1 = w.hash()
    act!.cam.x = 999
    expect(w.hash()).not.toBe(h1)
  })
})

describe('tween', () => {
  it('31 种缓动端点正确', () => {
    expect(EASE_NAMES).toHaveLength(31)
    for (const name of EASE_NAMES) {
      const f = easings[name]!
      expect(f(0), name).toBeCloseTo(0, 9)
      expect(f(1), name).toBeCloseTo(1, 9)
      for (const t of [0.25, 0.5, 0.75]) {
        // back / elastic 会过冲，但幅度有限
        expect(f(t), name).toBeGreaterThanOrEqual(-0.5)
        expect(f(t), name).toBeLessThanOrEqual(1.5)
      }
    }
    expect(easings['quadInOut']!(0.5)).toBeCloseTo(0.5, 9)
    expect(easings['bounceOut']!(1)).toBeCloseTo(1, 9)
  })
  it('to / sequence / parallel / repeat+yoyo / delay / kill / pause', () => {
    const m = new TweenManager()
    const o = { x: 0, y: 10 }
    const log: string[] = []
    const a = m.to({ target: o, to: { x: 100 }, duration: 1, ease: 'linear', onComplete: () => log.push('a') })
    m.update(0.5)
    expect(o.x).toBeCloseTo(50, 9)
    expect(a.progress).toBeCloseTo(0.5, 9)
    m.update(0.5)
    expect([o.x, a.done, m.active]).toEqual([100, true, 0])
    expect(log).toEqual(['a'])
    const p = { x: 0 }
    const b = m.to({ target: p, to: { x: 10 }, duration: 1 })
    const c = m.to({ target: p, to: { x: 30 }, duration: 1 })
    m.sequence(b, c)
    m.update(1)
    expect([p.x, b.done, c.done]).toEqual([10, true, false]) // b 完成；c 不在同一 tick 接续
    m.update(1)
    expect([p.x, c.done]).toEqual([30, true])
    const r = { x: 0 }
    const d = m.to({ target: r, to: { x: 10 }, duration: 1, repeat: 1, yoyo: true })
    m.update(1.5)
    expect(r.x).toBeCloseTo(5, 9) // 第二遍反向走到一半
    m.update(0.5)
    expect([r.x, d.done]).toEqual([0, true])
    const q = { x: 0 }
    const e = m.to({ target: q, to: { x: 10 }, duration: 1, repeat: 2 }) // 三遍都正向
    m.update(3)
    expect([q.x, e.done]).toEqual([10, true])
    const delayed = { x: 0 }
    const g = m.to({ target: delayed, to: { x: 10 }, duration: 1, delay: 1 })
    m.update(0.9)
    expect(delayed.x).toBe(0)
    m.update(0.6)
    expect(delayed.x).toBeCloseTo(5, 9)
    g.pause()
    m.update(1)
    expect(delayed.x).toBeCloseTo(5, 9)
    g.resume()
    m.update(1)
    expect(delayed.x).toBeCloseTo(10, 9)
    const k = { x: 0 }
    const h = m.to({ target: k, to: { x: 10 }, duration: 1 })
    h.kill()
    m.update(1)
    expect([k.x, m.active]).toEqual([0, 0])
    m.to({ target: k, to: { x: 1 }, duration: 1 })
    expect(m.active).toBe(1)
    m.killAll()
    expect(m.active).toBe(0)
    const par = m.parallel(m.to({ target: k, to: { x: 2 }, duration: 1 }), m.to({ target: k, to: { x: 4 }, duration: 2 }))
    expect(par).toHaveLength(2)
  })

  it('snapshot / restore：活动 tween 的状态是纯数据；回滚后重新推进与第一次逐位一致；已完成的 tween 能按 id 找回', () => {
    const m = new TweenManager()
    const target = { x: 0, y: 100 }
    let completed = 0
    const tw = m.to({ target, to: { x: 10, y: 0 }, duration: 1, delay: 0.5, yoyo: true, repeat: 1, onComplete: () => completed++ })
    m.update(0.25) // 还在 delay 里：没捕获起点
    expect(target).toEqual({ x: 0, y: 100 })
    const waiting = m.snapshot()
    expect(waiting.tweens[0]).toMatchObject({ started: false, elapsed: 0.25, done: false })
    m.update(1.0) // elapsed 1.25：第一遍走到 75% → x = 7.5, y = 25
    expect([target.x, target.y]).toEqual([7.5, 25])
    const snap = JSON.parse(JSON.stringify(m.snapshot())) // 快照走 JSON 往返
    expect(snap.tweens[0]).toMatchObject({ started: true, elapsed: 1.25, from: { x: 0, y: 100 } })
    m.update(0.75) // elapsed 2.0：折返走到一半 → x = 5
    expect([target.x, tw.done]).toEqual([5, false])
    m.update(0.5) // elapsed 2.5 = delay 0.5 + 两遍 2.0：完成，回到起点
    expect([tw.done, m.active, completed, target]).toEqual([true, 0, 1, { x: 0, y: 100 }])
    expect(m.snapshot().tweens).toEqual([]) // 完成后被移出活动列表
    m.restore(snap)
    expect([tw.done, m.active, completed, target]).toEqual([false, 1, 1, { x: 7.5, y: 25 }]) // 目标值写回，不触发 onComplete
    m.update(0.75)
    expect([target.x, tw.done]).toEqual([5, false]) // 与第一次逐位一致
    m.update(0.5)
    expect([tw.done, completed, target]).toEqual([true, 2, { x: 0, y: 100 }])
    m.restore(waiting)
    expect([tw.done, m.active, tw.progress]).toEqual([false, 1, 0])
  })
})
