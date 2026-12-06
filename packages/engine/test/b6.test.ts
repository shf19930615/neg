import { describe, expect, it } from 'vitest'
import { Rng } from '../src/core/rng'
import { ANIM_END_EVENT, Animator, advanceAnimator, animationSystem, clipDuration, playAnimator, type AnimatorData, type Clip } from '../src/animation/animation'
import { Emitter, ParticleSim, PRESETS, configOf, particleCount, particlesOf, particleSystem, type ParticleConfig } from '../src/particles/particles'
import { Text, buildFrame, compareItems, sortKey, type FrameItem } from '../src/render/render'
import { FONT_3X5, bitmapTextPixels, bitmapTextSize, glyphRows, hasGlyph } from '../src/render/font'
import { Position, Visual, createWorld, defineScene } from '../src/world'
import { Camera, activeCamera } from '../src/camera/camera'

describe('animation', () => {
  const walk: Clip = { frames: 4, fps: 4, loop: true }
  const hit: Clip = { frames: 3, fps: 10, loop: false }

  it('clipDuration；循环推进逐帧变化', () => {
    expect(clipDuration(walk)).toBe(1)
    expect(clipDuration({ frames: 3, fps: 0, loop: true })).toBe(0)
    const a = Animator({ clip: 'walk' }).data
    const seq: number[] = []
    for (let i = 0; i < 5; i++) {
      const changed = advanceAnimator(a, walk, 0.25) // dt·speed·fps = 1 帧
      expect(changed).toBe(true)
      seq.push(a.frame)
    }
    expect(seq).toEqual([1, 2, 3, 0, 1])
    expect(a.done).toBe(false)
  })

  it('非循环：停在末帧、done 一次、再推进返回 false；play 重播；speed ×2', () => {
    const a = Animator({ clip: 'hit' }).data
    expect(advanceAnimator(a, hit, 0.1)).toBe(true) // frame 1
    expect(advanceAnimator(a, hit, 0.1)).toBe(true) // frame 2
    expect([a.frame, a.done, a.playing]).toEqual([2, false, true])
    expect(advanceAnimator(a, hit, 0.1)).toBe(true) // t ≥ frames → 刚播完
    expect([a.frame, a.t, a.done, a.playing]).toEqual([2, 2, true, false])
    expect(advanceAnimator(a, hit, 0.1)).toBe(false) // 之后不再变化
    expect(a.frame).toBe(2)
    playAnimator(a, 'hit')
    expect([a.frame, a.t, a.done, a.playing, a.clip]).toEqual([0, 0, false, true, 'hit'])
    // t 已经在末帧区间（frames-0.5）：下一 tick 跨过末尾也要报"刚播完"
    a.t = 2.5
    a.frame = 2
    expect(advanceAnimator(a, hit, 0.1)).toBe(true)
    expect(a.done).toBe(true)
    const b = Animator({ clip: 'hit', speed: 2 }).data
    advanceAnimator(b, hit, 0.1) // 0.1·2·10 = 2 帧
    expect(b.frame).toBe(2)
    const paused = Animator({ clip: 'hit', playing: false }).data
    expect(advanceAnimator(paused, hit, 1)).toBe(false)
    expect(paused.frame).toBe(0)
  })

  it('animationSystem：clip 表来自 world.data；anim:end 只发一次；未知 clip 不动', () => {
    const scene = defineScene({
      name: 'anim',
      systems: [animationSystem()],
      setup(world) {
        world.spawn(Animator({ clip: 'walk' }))
        world.spawn(Animator({ clip: 'hit' }))
        world.spawn(Animator({ clip: 'nope', t: 7, frame: 7 }))
      },
    })
    const w = createWorld(scene, { data: { animations: { walk, hit } } })
    const anims: AnimatorData[] = []
    w.query(Animator, (_id, a: AnimatorData) => anims.push(a))
    expect(anims).toHaveLength(3)
    const [aw, ah, an] = anims as [AnimatorData, AnimatorData, AnimatorData]
    expect(w.events.recent(100).filter((e) => e.type === ANIM_END_EVENT)).toHaveLength(0)
    for (let i = 0; i < 15; i++) w.step()
    expect(aw.frame).toBe(1) // 15 tick × 4/60 = 1 帧
    expect([ah.frame, ah.done]).toEqual([2, false]) // fps 10：15 tick = 2.5 帧
    for (let i = 0; i < 45; i++) w.step() // 共 60 tick：hit 在第 18 tick 结束
    expect([ah.frame, ah.done]).toEqual([2, true])
    expect(aw.frame).toBe(0) // 60 tick = 4 帧 → 循环回 0
    const ends = w.events.recent(1000).filter((e) => e.type === ANIM_END_EVENT)
    expect(ends).toHaveLength(1)
    expect(ends[0]!.payload).toMatchObject({ clip: 'hit' })
    expect([an.frame, an.t]).toEqual([7, 7]) // 未知 clip：不推进
  })
})

describe('particles', () => {
  it('ParticleSim：emit / update / 寿命耗尽 / 环形缓冲 / 确定性', () => {
    const cfg = { ...PRESETS.burst, max: 4 }
    const sim = new ParticleSim(cfg)
    expect([sim.count, sim.maxParticles]).toEqual([0, 4])
    sim.emit(10, 20, 6, new Rng(1))
    expect(sim.count).toBe(4) // 环形：超过 max 覆盖最老的
    const s1 = new ParticleSim(PRESETS.fountain)
    const s2 = new ParticleSim(PRESETS.fountain)
    s1.emit(0, 0, 50, new Rng(7))
    s2.emit(0, 0, 50, new Rng(7))
    s1.update(0.1)
    s2.update(0.1)
    expect(Array.from(s1.x)).toEqual(Array.from(s2.x))
    expect(Array.from(s1.vy)).toEqual(Array.from(s2.vy))
    expect(s1.count).toBe(50)
    expect(s1.ageOf(0)).toBeGreaterThan(0)
    expect(s1.ageOf(0)).toBeLessThan(1)
    // 初速方向：喷泉 angle [-110,-70]（度）→ vy 为负（向上）
    expect(s1.vy[0]).toBeLessThan(0)
    s1.update(10) // 寿命最长 1.4s → 全部消失
    expect(s1.count).toBe(0)
    expect(s1.ageOf(0)).toBe(1) // 越界 / 无寿命 → 1
    const custom = new ParticleSim({ ...PRESETS.fire, max: 8 })
    custom.emit(0, 0, 3, new Rng(3))
    custom.update(1 / 60)
    expect(custom.count).toBe(3)
    // 火焰 angle [-100,-80]：vx 可正可负，vy 必为负
    for (let i = 0; i < 3; i++) expect(custom.vy[i]).toBeLessThan(0)
  })

  it('configOf：预设 / 覆盖 rate / 未知预设回退 fire', () => {
    expect(configOf(Emitter({ preset: 'fountain' }).data)).toBe(PRESETS.fountain)
    const o = configOf(Emitter({ preset: 'burst', rate: 5 }).data)
    expect([o.rate, o.life]).toEqual([5, PRESETS.burst.life])
    const fb = configOf(Emitter({ preset: 'nope', rate: -1 }).data)
    expect(fb).toBe(PRESETS.fire)
    expect(Object.keys(PRESETS)).toEqual(['fire', 'fountain', 'burst'])
  })

  it('particleSystem：按 rate 发射、累计器、active=false 停发、不进哈希但 rng 流进哈希、死者清理', () => {
    const scene = defineScene({
      name: 'p',
      systems: [particleSystem()],
      setup(world) {
        world.spawn(Position({ x: 100, y: 100 }), Emitter({ preset: 'fountain', rate: 30 }))
        world.spawn(Position({ x: 0, y: 0 }), Emitter({ preset: 'burst', rate: 0 })) // rate 0：不自动发射
        world.spawn(Position({ x: 0, y: 0 }), Emitter({ preset: 'fire', active: false })) // 关闭：不发射
      },
    })
    const w = createWorld(scene, { seed: 3 })
    w.step()
    expect(particleCount(w)).toBe(0) // 30/s × 1/60 s = 0.5 → 累计器未满 1
    for (let i = 0; i < 39; i++) w.step() // 共 40 tick → 20 个（寿命 ≥ 0.8s = 48 tick，尚无死亡）
    expect(particleCount(w)).toBe(20)
    const list = particlesOf(w)
    expect(list).toHaveLength(3) // 三个发射器各一个 sim（含不发射的）
    expect(list.map((p) => p.sim.count).sort((a, b) => a - b)).toEqual([0, 0, 20])
    // 同 seed 两个世界：哈希一致（rng 流在哈希里），粒子数组也一致
    const w2 = createWorld(scene, { seed: 3 })
    for (let i = 0; i < 40; i++) w2.step()
    expect(w2.hash()).toBe(w.hash())
    const a = particlesOf(w).find((p) => p.sim.count === 20)!.sim
    const b = particlesOf(w2).find((p) => p.sim.count === 20)!.sim
    expect(Array.from(a.x)).toEqual(Array.from(b.x))
    // 粒子是表现态：不进哈希（手动改粒子坐标哈希不变）
    const h = w.hash()
    a.x[0] = 12345
    expect(w.hash()).toBe(h)
    // 发射器死亡 → sim 清理
    let dead = -1
    w.query(Emitter, (id, e) => {
      if (e.preset === 'fountain') dead = id
    })
    w.despawn(dead)
    w.step()
    expect(particlesOf(w)).toHaveLength(2)
    expect(particleCount(w)).toBe(0)
  })
})

describe('render', () => {
  function item(id: number, z: number): FrameItem {
    return { id, key: 'k', z, x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, space: 'world', textSize: 12, textColor: 0 }
  }

  it('sortKey / compareItems：z 优先、id 次之', () => {
    expect(sortKey(0, 99)).toBeLessThan(sortKey(1, 0))
    expect(sortKey(0, 5)).toBeGreaterThan(sortKey(0, 3))
    expect(compareItems(item(1, 5), item(2, 5))).toBeLessThan(0)
    expect(compareItems(item(2, 1), item(1, 5))).toBeLessThan(0)
    expect([item(3, 1), item(1, 2), item(2, 1)].sort(compareItems).map((i) => i.id)).toEqual([2, 3, 1])
  })

  it('buildFrame：剔除 / 屏幕层保留 / 插值 / Text 偏移 / 排序 / 统计', () => {
    const scene = defineScene({
      name: 'r',
      systems: [],
      setup(world) {
        world.spawn(Position({ x: 50, y: 50, px: 50 }), Visual({ key: 'a', z: 1 }))
        world.spawn(Position({ x: 5000, y: 5000 }), Visual({ key: 'far', z: 0 })) // 无相机 → 视口 400×300 外
        world.spawn(Position({ x: 5000, y: 5000 }), Visual({ key: 'hud', space: 'screen', z: 10 }), Text({ text: 'HP', size: 20, color: 0xff0000, dx: 3, dy: -4 }))
        world.spawn(Position({ x: 10, y: 10 }), Visual({ key: 'b', z: 1, ox: 2, oy: 0, flipX: true, scale: 2 }), Text({ text: 'go' }))
        world.spawn(Position({ x: 10, y: 10 })) // 没有 Visual：不是候选
      },
    })
    const w = createWorld(scene)
    const f = buildFrame(w, null, 400, 300)
    expect(f.stats).toEqual({ total: 4, visible: 3, culled: 1, world: 2, screen: 1, texts: 2 })
    expect(f.items.map((i) => i.key)).toEqual(['a', 'b', 'hud']) // z 1 的两个按 id；hud z 10 最后
    expect(f.items[1]).toMatchObject({ x: 12, y: 10, scaleX: -2, scaleY: 2, text: 'go', textSize: 12, textColor: 0xffffff })
    expect(f.items[2]).toMatchObject({ x: 5003, y: 4996, text: 'HP', textSize: 20, textColor: 0xff0000, space: 'screen' })
    // 插值：alpha 0.5 → x = px + (x-px)·0.5
    w.query(Position, (id, p) => {
      if (id === f.items[0]!.id) p.x = 150
    })
    const g = buildFrame(w, null, 400, 300, 0.5)
    expect(g.items[0]!.x).toBe(100)
    expect(buildFrame(w, null, 400, 300, 0).items[0]!.x).toBe(50)
    // 相机在 (5000,5000)：远处实体进入视口，近处被剔除；margin 让边缘多保留一点
    w.spawn(Camera({ x: 5000, y: 5000 }))
    const cam = activeCamera(w)!.cam
    const c = buildFrame(w, cam, 400, 300)
    expect(c.items.map((i) => i.key)).toEqual(['far', 'hud'])
    expect(c.stats.culled).toBe(2)
    const m = buildFrame(w, cam, 400, 300, 1, 0)
    expect(m.stats).toMatchObject({ visible: 2, culled: 2 })
    const edge = buildFrame(w, cam, 400, 300, 1, 100000)
    expect(edge.stats.culled).toBe(0)
    // 位置点恰在视口左边缘上（x=4800）：rectContains 含边界 → margin 0 也可见；再往左 1px → 剔除
    w.query(Position, (id, p) => {
      if (id === f.items[0]!.id) {
        p.x = 4800
        p.px = 4800
        p.y = 5000
        p.py = 5000
      }
    })
    expect(buildFrame(w, cam, 400, 300, 1, 0).items.some((i) => i.key === 'a')).toBe(true)
    expect(buildFrame(w, cam, 400, 300, 1, 0).stats).toMatchObject({ visible: 3, culled: 1 })
    w.query(Position, (id, p) => {
      if (id === f.items[0]!.id) {
        p.x = 4799
        p.px = 4799
      }
    })
    expect(buildFrame(w, cam, 400, 300, 1, 0).items.some((i) => i.key === 'a')).toBe(false)
    expect(buildFrame(w, cam, 400, 300, 1, 1).items.some((i) => i.key === 'a')).toBe(true) // margin 1 捞回来
  })

  it('Visual.tint / alpha 是可选键：没写不进哈希，写了随快照还原并进 buildFrame 条目', () => {
    const w = createWorld(defineScene({ name: 'tint', systems: [], setup(world) { world.spawn(Position({ x: 1, y: 1 }), Visual({ key: 'k' })) } }))
    const id = w.ids()[0]!
    const h0 = w.hash()
    expect(w.get(id, Visual)).not.toHaveProperty('tint')
    expect(buildFrame(w, null, 100, 100).items[0]).toMatchObject({ tint: undefined, alpha: undefined })
    w.get(id, Visual)!.tint = 0xff0000
    w.get(id, Visual)!.alpha = 0.5
    expect(w.hash()).not.toBe(h0)
    const snap = w.snapshot()
    w.get(id, Visual)!.alpha = 1
    w.restore(snap)
    expect(buildFrame(w, null, 100, 100).items[0]).toMatchObject({ tint: 0xff0000, alpha: 0.5 })
  })
})

describe('Emitter.config（逐字段覆盖预设）', () => {
  const custom: Partial<ParticleConfig> = { color: [1, 2], gravity: { x: 0, y: 0 } }
  it('覆盖写的字段、保持没写的字段；按 config 对象身份 + (preset, rate) 记忆化；不写 config 的老路径不变', () => {
    const e = { preset: 'fire', rate: -1, active: true, config: custom }
    const cfg = configOf(e)
    expect(cfg).toEqual({ ...PRESETS.fire, ...custom })
    expect(configOf(e)).toBe(cfg) // 同一个对象 → 同一份配置（系统据此判断"配置没变"）
    expect(configOf({ ...e, config: { ...custom } })).not.toBe(cfg) // 内容相同但对象不同 → 另一份
    expect(configOf({ ...e, config: custom, rate: 7 }).rate).toBe(7)
    expect(configOf({ preset: 'fire', rate: -1, active: true })).toBe(PRESETS.fire) // 老路径：预设对象本身
    expect(JSON.parse(JSON.stringify(Emitter({ preset: 'fire', rate: -1, config: custom }).data)).config).toEqual(custom) // 进哈希 / 快照的是纯数据
    expect(JSON.stringify(Emitter({ preset: 'fire', rate: -1 }).data)).not.toContain('config') // 不写就不进哈希
  })
})

describe('3×5 像素字模（bitmapText 的 L0 数据）', () => {
  it('字模表合法、小写映射大写、缺字符框、尺寸与像素铺排', () => {
    for (const [ch, rows] of Object.entries(FONT_3X5)) {
      expect(rows, ch).toHaveLength(5)
      for (const r of rows) expect(r, ch).toBeGreaterThanOrEqual(0)
      for (const r of rows) expect(r, ch).toBeLessThanOrEqual(7)
    }
    expect(Object.keys(FONT_3X5)).toEqual(expect.arrayContaining([...'0123456789', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']))
    expect(bitmapTextSize('SCORE 00:12\nX')).toEqual({ w: 43, h: 12, lines: 2 }) // 11 字符：11 × 4 − 1
    expect(bitmapTextPixels('1.')).toEqual([[1, 0], [0, 1], [1, 1], [1, 2], [1, 3], [0, 4], [1, 4], [2, 4], [5, 4]])
    expect([hasGlyph('a'), hasGlyph('中'), glyphRows('a') === glyphRows('A'), glyphRows('中'), glyphRows('\n')]).toEqual([true, false, true, null, null])
    expect(bitmapTextPixels('中')).toHaveLength(12) // 缺字符框 7,5,5,5,7
  })
})
