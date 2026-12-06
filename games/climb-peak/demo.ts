import {
  Animator, Camera, COLLISION_EVENT, CharacterController2D, CharacterState, Collider, ParticleSim, Position, SilentAudio, Tag, Text, Velocity, Visual,
  animationSystem, attachAudio, audioSystem, buildTileColliders, cameraFollow, clampCamera, defineScene, defineSystem,
  parseTiledMap, particlesOf, playAnimator, requestBgm, requestSfx, runForge, sliceSheet, solidGrid, uiEvents, uiSystem,
  type CollisionPayload, type ComponentDefBase, type EntityId, type ParticleConfig, type PixelBuffer, type System, type TiledMap, type World,
} from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { findTagged, pushSample, round3, type TracePoint } from '../_shared/kit'
import { Patrol } from './components'
import { bots } from './bots'
import { audioGenerators, generators } from './forge'
import { probes } from './probes'
import { view } from './view'
import type { AnimationsData, TuningData } from './content'

/**
 * climb-peak —— 横向卷轴平台跳跃：用引擎的角色控制器（土狼时间 / 跳跃缓冲 / 可变跳高）爬上一座山。
 * 地图 = Tiled JSON（tools/gen-level.mjs 按 ASCII 画布生成）：ground 层 → 贪心合并的静态碰撞 + render-pixi 的瓦片视图；
 * items 层 → 金币 / 巡逻敌人 / 旗帜 / 出生点；deco 层 → forge 出的精灵（云会漂）。
 * 伤害 / 拾取 / 过关在碰撞求解后的下一 tick 的 pre 系统处理（impacts 是公开键 → 进哈希 / 快照）；
 * 闪白 / 无敌闪烁 / HUD 全是 tick 的纯函数 → restore 后可精确复现。震屏由壳按 shakeSeq 用 tween 衰减（不进哈希）。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

interface LevelInfo {
  map: TiledMap
  spawn: { x: number; y: number }
  world: { w: number; h: number }
  /** 地图底部的基准地面顶面（远山贴这条线） */
  baseTop: number
  killY: number
}

interface Impact {
  a: EntityId
  b: EntityId
}

interface Sims {
  dust: ParticleSim
  spark: ParticleSim
  confetti: ParticleSim
}

const num = (world: World, key: string): number => Number(world.blackboard.get(key) ?? 0)
const flag = (world: World, key: string): boolean => world.blackboard.get(key) === true
const bump = (world: World, key: string, by = 1): void => {
  world.blackboard.set(key, num(world, key) + by)
}
function tagOf(world: World, id: EntityId): string {
  return world.get(id, Tag)?.value ?? ''
}
/** 请求音效并记事件：probe 可断言 播放 + 丢弃 = sfx 事件数 */
function sfx(world: World, key: string): void {
  requestSfx(world, key)
  world.events.emit('sfx', { key })
}

function levelOf(world: World): LevelInfo {
  return world.blackboard.get('_level') as LevelInfo
}

function simsOf(world: World): Sims {
  return world.blackboard.get('_sims') as Sims
}

/** 发射粒子：随机只经 'particles' 流（进哈希）；粒子坐标是表现态，总数镜像到公开键 fxEmitted */
function emit(world: World, kind: keyof Sims, x: number, y: number, n: number): void {
  if (n <= 0) return
  simsOf(world)[kind]!.emit(x, y, n, world.rng.stream('particles'))
  bump(world, 'fxEmitted', n)
}

// ── 角色控制器（私有键：对象不进哈希；状态由 move() 镜像进 CharacterState）─────────────────────
const CTRL = '_ctrl'
const ECTRL = '_ectrl'
const CTRL_TICK = '_ctrlTick'

/**
 * 玩家控制器：restore 不含闭包 → 控制器的私有计时器（土狼 / 缓冲 / grounded）在 world.restore 后仍是旧时间线的值。
 * 这里检测到 tick 不连续（= 回滚）就重建控制器，并把 CharacterState 里镜像的状态回填进去，回放才能逐 tick 一致。
 */
function playerController(world: World, id: EntityId, t: TuningData, resync: boolean): CharacterController2D {
  let c = world.blackboard.get(CTRL) as CharacterController2D | undefined
  const f = t.physics.feel
  if (!c || c.entityId !== id || resync) {
    if (resync) world.blackboard.set(ECTRL, new Map<EntityId, CharacterController2D>()) // 敌人的控制器同理：回滚后重建
    c = new CharacterController2D(world, id, { width: f.width, height: f.height, coyoteTime: f.coyoteTime, jumpBufferTime: f.jumpBufferTime, jumpCutMultiplier: f.jumpCutMultiplier, mask: t.layers.terrain })
    // 引擎没有"从镜像回填控制器"的 API 时只能 `as unknown as { grounded_ }` 写私有字段（FRICTION.md #1）→ 引擎加了 restore()
    c.restore()
    world.blackboard.set(CTRL, c)
  }
  return c
}

function enemyController(world: World, id: EntityId, t: TuningData): CharacterController2D {
  const m = world.blackboard.get(ECTRL) as Map<EntityId, CharacterController2D>
  let c = m.get(id)
  if (!c) {
    const cd = world.get(id, Collider)
    c = new CharacterController2D(world, id, { width: cd?.w ?? t.physics.feel.width, height: cd?.h ?? t.physics.feel.height, mask: t.layers.terrain })
    m.set(id, c)
  }
  return c
}

const isOver = (world: World): boolean => flag(world, 'won') || flag(world, 'gameOver')

// ── 死亡 / 重生 ───────────────────────────────────────────────────────────────
function die(world: World): void {
  const t = tuning(world)
  bump(world, 'deaths')
  const lives = num(world, 'lives') - 1
  world.blackboard.set('lives', lives)
  world.blackboard.set('hp', 0)
  world.blackboard.set('shakeSeq', num(world, 'shakeSeq') + 1)
  world.blackboard.set('shakeMag', t.fx.shake.death)
  sfx(world, 'die')
  const p = world.get(findTagged(world, 'player'), Position)
  if (p) emit(world, 'dust', p.x, p.y, t.fx.counts.death)
  if (lives <= 0) {
    world.blackboard.set('gameOver', true)
    world.blackboard.set('overTick', world.tick)
    requestBgm(world, null)
    return
  }
  world.blackboard.set('dying', true)
  world.blackboard.set('respawnAt', world.tick + t.player.deathDelayTicks)
}

function respawn(world: World): void {
  const t = tuning(world)
  const id = findTagged(world, 'player')
  const p = world.get(id, Position)!
  const v = world.get(id, Velocity)!
  const spawn = levelOf(world).spawn
  p.x = spawn.x
  p.y = spawn.y
  p.px = spawn.x
  p.py = spawn.y
  v.vx = 0
  v.vy = 0
  world.blackboard.set('hp', t.player.hp)
  world.blackboard.set('dying', false)
  world.blackboard.set('invulnUntil', world.tick + t.player.respawnInvulnTicks)
  world.blackboard.set('knockbackUntil', 0)
  const cam = world.get(findTagged(world, 'camera'), Camera)
  if (cam) {
    cam.x = spawn.x
    cam.y = spawn.y - t.player.cameraLookUp
  }
}

// ── 系统 ──────────────────────────────────────────────────────────────────────
/** 玩家：输入 → 控制器（土狼 / 缓冲 / 可变跳）→ 落地尘土 / 跳跃音效 → 掉坑判死 */
const playerSystem: System = defineSystem('sim', 'player', (world, dt) => {
  const t = tuning(world)
  const L = levelOf(world)
  const id = findTagged(world, 'player')
  if (id < 0) return
  const p = world.get(id, Position)!
  const last = Number(world.blackboard.get(CTRL_TICK) ?? -1)
  const ctrl = playerController(world, id, t, world.tick !== last + 1)
  world.blackboard.set(CTRL_TICK, world.tick)
  if (flag(world, 'dying')) {
    if (world.tick >= num(world, 'respawnAt')) respawn(world)
    return
  }
  if (isOver(world)) return
  const inp = world.input
  const knocked = world.tick < num(world, 'knockbackUntil')
  const vx = knocked ? num(world, 'knockbackDir') * t.player.knockbackX : inp.axes.x * t.physics.move
  const wasGrounded = ctrl.grounded
  if (inp.pressed.a) ctrl.queueJump()
  if (inp.released.a) ctrl.releaseJump()
  ctrl.setVelocity(vx, ctrl.velocity.y + t.physics.gravity * dt)
  if (ctrl.velocity.y > t.physics.maxFall) ctrl.setVelocity(vx, t.physics.maxFall)
  if (ctrl.tryJump(t.physics.jump)) {
    bump(world, 'jumps')
    sfx(world, 'jump')
    emit(world, 'dust', p.x, p.y + t.physics.feel.height / 2, t.fx.counts.jump)
  }
  // 移动前采样：起点 = 起跳前的落点（与 07-physics 同口径）；有界环形，不随帧数增长
  const trace = world.blackboard.get('_trace') as TracePoint[]
  if (trace.length >= t.debug.traceCap) trace.shift()
  pushSample(world, id, trace)
  ctrl.move(ctrl.velocity.x * dt, ctrl.velocity.y * dt, dt)
  if (ctrl.grounded && !wasGrounded) {
    bump(world, 'landings')
    emit(world, 'dust', p.x, p.y + t.physics.feel.height / 2, t.fx.counts.land)
  }
  if (inp.axes.x !== 0) world.blackboard.set('facing', inp.axes.x > 0 ? 1 : -1)
  if (p.y > L.killY) die(world)
})

/** 敌人：重力 + 巡逻，撞墙 / 前方是悬崖就掉头；被踩扁的尸体到期移除（先收集，循环外 despawn） */
const enemySystem: System = defineSystem('sim', 'enemy', (world, dt) => {
  const t = tuning(world)
  const L = levelOf(world)
  const over = isOver(world)
  const gone: EntityId[] = []
  world.query(Patrol, Position, (id, patrol, p) => {
    if (patrol.dead) {
      if (world.tick >= patrol.despawnAt) gone.push(id)
      return
    }
    if (over) return
    const ctrl = enemyController(world, id, t)
    const cd = world.get(id, Collider)
    const hw = (cd?.w ?? 0) / 2
    const hh = (cd?.h ?? 0) / 2
    const vx = patrol.dir * t.enemy.speed
    ctrl.setVelocity(vx, ctrl.velocity.y + t.physics.gravity * dt)
    if (ctrl.velocity.y > t.physics.maxFall) ctrl.setVelocity(vx, t.physics.maxFall)
    ctrl.move(ctrl.velocity.x * dt, ctrl.velocity.y * dt, dt)
    if (ctrl.hittingWall) patrol.dir = -patrol.dir
    else if (ctrl.grounded && world.querySolids({ x: p.x + patrol.dir * (hw + t.enemy.ledgeLook) - 1, y: p.y + hh + 1, w: 2, h: t.enemy.ledgeBox }, t.layers.terrain).length === 0) patrol.dir = -patrol.dir
    if (p.y > L.killY) gone.push(id)
  })
  const m = world.blackboard.get(ECTRL) as Map<EntityId, CharacterController2D> | undefined
  for (const id of gone) {
    m?.delete(id)
    world.despawn(id)
  }
})

/** 碰撞求解后的下一 tick：处理 impacts（公开键，进哈希 / 快照）—— 金币 / 旗帜 / 敌人（踩到 vs 受伤） */
const combatSystem: System = defineSystem('pre', 'combat', (world) => {
  const t = tuning(world)
  const impacts = (world.blackboard.get('impacts') as Impact[]) ?? []
  world.blackboard.set('impacts', [])
  if (impacts.length === 0) return
  const pid = findTagged(world, 'player')
  if (pid < 0 || flag(world, 'dying') || isOver(world)) return
  const pp = world.get(pid, Position)!
  const pv = world.get(pid, Velocity)!
  const pcd = world.get(pid, Collider)
  const phh = (pcd?.h ?? t.physics.feel.height) / 2
  for (const { a, b } of impacts) {
    if (flag(world, 'dying') || isOver(world)) break
    const other = a === pid ? b : a
    const ot = tagOf(world, other)
    if (ot === 'coin') {
      const cp = world.get(other, Position)!
      world.despawn(other)
      bump(world, 'coins')
      sfx(world, 'pickup')
      emit(world, 'spark', cp.x, cp.y, t.fx.counts.coin)
      continue
    }
    if (ot === 'flag') {
      if (!flag(world, 'won')) {
        world.blackboard.set('won', true)
        world.blackboard.set('overTick', world.tick)
        world.blackboard.set('shakeSeq', num(world, 'shakeSeq') + 1)
        world.blackboard.set('shakeMag', t.fx.shake.win)
        sfx(world, 'win')
        emit(world, 'confetti', pp.x, pp.y - phh, t.fx.counts.win)
      }
      continue
    }
    if (ot !== 'enemy') continue
    const patrol = world.get(other, Patrol)
    if (!patrol || patrol.dead) continue
    const ep = world.get(other, Position)!
    const ecd = world.get(other, Collider)
    const ehh = (ecd?.h ?? 0) / 2
    const stomped = pv.vy > 0 && pp.y + phh <= ep.y - ehh + t.player.stompTolerance
    if (stomped) {
      patrol.dead = true
      patrol.despawnAt = world.tick + t.enemy.corpseTicks
      world.remove(other, Collider)
      const ea = world.get(other, Animator)
      if (ea) playAnimator(ea, 'enemy_squash')
      pv.vy = -t.physics.jump * t.player.stompBounce
      bump(world, 'stomps')
      world.blackboard.set('shakeSeq', num(world, 'shakeSeq') + 1)
      world.blackboard.set('shakeMag', t.fx.shake.stomp)
      sfx(world, 'stomp')
      emit(world, 'dust', ep.x, ep.y - ehh, t.fx.counts.stomp)
      continue
    }
    if (world.tick < num(world, 'invulnUntil')) continue
    const hp = num(world, 'hp') - 1
    world.blackboard.set('hp', hp)
    world.blackboard.set('invulnUntil', world.tick + t.player.invulnTicks)
    world.blackboard.set('flashUntil', world.tick + t.player.flashTicks)
    world.blackboard.set('knockbackUntil', world.tick + t.player.knockbackTicks)
    world.blackboard.set('knockbackDir', pp.x < ep.x ? -1 : 1)
    pv.vy = -t.player.knockbackY
    world.blackboard.set('shakeSeq', num(world, 'shakeSeq') + 1)
    world.blackboard.set('shakeMag', t.fx.shake.hit)
    sfx(world, 'hurt')
    emit(world, 'spark', pp.x, pp.y, t.fx.counts.hurt)
    if (hp <= 0) die(world)
  }
})

/** 表现镜像（全部是哈希状态的纯函数）：帧动画 → Visual.key、翻转、无敌闪烁、金币浮动、云漂移、粒子推进、HUD 文案 / 命图标 / 横幅 / 按钮 */
const fxSystem: System = defineSystem('sim', 'fx', (world, dt) => {
  const t = tuning(world)
  const clips = world.data.get<AnimationsData>('animations')
  const pid = findTagged(world, 'player')
  const invuln = world.tick < num(world, 'invulnUntil')
  const flash = world.tick < num(world, 'flashUntil')
  world.query(Animator, Visual, (id, a, v) => {
    const clip = clips[a.clip]
    if (clip) v.key = `${clip.sheet}_${clip.offset + a.frame}`
    if (id === pid) {
      v.flipX = num(world, 'facing') < 0
      v.scale = invuln && Math.floor(world.tick / t.fx.blinkTicks) % 2 === 0 ? t.fx.blinkScale : flash ? t.fx.flashScale : 1
    }
  })
  const vel = pid >= 0 ? world.get(pid, Velocity) : undefined
  if (vel) {
    const a = world.get(pid, Animator)
    const cs = world.get(pid, CharacterState)
    if (a && cs) {
      const next = !cs.grounded ? (vel.vy < 0 ? 'hero_jump' : 'hero_fall') : Math.abs(vel.vx) > 1 ? 'hero_walk' : 'hero_idle'
      if (a.clip !== next) playAnimator(a, next)
    }
  }
  world.query(Tag, Visual, (id, tg, v) => {
    // + 0：Math.round(-0.4) 是 -0，而 snapshot 的 JSON 往返会把它变成 0 → restore 后哈希对不上（见 FRICTION.md）
    if (tg.value === 'coin') v.oy = Math.round(Math.sin(((world.tick + id) * Math.PI * 2) / t.coin.bobTicks) * t.coin.bobPx) + 0
    else if (tg.value === 'coinIcon') v.oy = Math.round(Math.sin((world.tick * Math.PI * 2) / t.coin.bobTicks) * t.coin.bobPx) + 0
  })
  const drift = Math.round(Math.sin((world.tick * Math.PI * 2) / t.fx.cloudDriftTicks) * t.fx.cloudDriftPx) + 0
  for (const id of world.blackboard.get('_clouds') as number[]) {
    const v = world.get(id, Visual)
    if (v) v.ox = drift
  }
  for (const sim of Object.values(simsOf(world))) sim.update(dt)
  // HUD
  const texts = world.blackboard.get('_texts') as Record<string, EntityId>
  const setText = (k: string, text: string): void => {
    const td = world.get(texts[k]!, Text)
    if (td && td.text !== text) td.text = text
  }
  const secs = Math.floor(num(world, 'timeTicks') / (1 / world.fixedDt))
  setText('hp', `${t.texts.hp} ${String(world.blackboard.get('hp'))}/${String(t.player.hp)}`)
  setText('coins', `${t.texts.coins} ${String(world.blackboard.get('coins'))}`)
  setText('time', `${t.texts.time} ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`)
  setText('banner', flag(world, 'won') ? t.texts.win : flag(world, 'gameOver') ? t.texts.lose : '')
  const banner = world.get(texts['banner']!, Text)
  if (banner) banner.color = flag(world, 'won') ? 0xfbbf24 : 0xf87171
  const lives = num(world, 'lives')
  const hearts = world.blackboard.get('_hearts') as number[]
  hearts.forEach((id, i) => {
    const v = world.get(id, Visual)
    if (v) {
      v.key = i < lives ? 'heart' : 'heartLost'
      v.scale = i < lives ? 1 : t.ui.heart.lostScale
    }
  })
  const ui = world.blackboard.get('_ui') as { button: EntityId; pressed: boolean }
  const bv = world.get(ui.button, Visual)
  if (bv) bv.key = ui.pressed ? 'buttonDown' : 'button'
})

/** UI 事件（重开按钮）+ start 键 = 重开请求（壳据此整页重载，回到初始世界） */
const inputSystem: System = defineSystem('sim', 'input', (world) => {
  const ui = world.blackboard.get('_ui') as { button: EntityId; pressed: boolean }
  for (const ev of uiEvents(world)) {
    if (ev.id !== ui.button) continue
    ui.pressed = ev.type === 'down'
    if (ev.type === 'tap') restart(world)
  }
  if (world.input.pressed.start) restart(world)
})

function restart(world: World): void {
  bump(world, 'restarts')
  world.blackboard.set('restartRequested', true)
}

/** 指标镜像（simulate / HUD 读）：位置、相机、实体数、时间 */
const statsSystem: System = defineSystem('cleanup', 'stats', (world) => {
  const pid = findTagged(world, 'player')
  const p = pid >= 0 ? world.get(pid, Position) : undefined
  world.blackboard.set('px', p ? round3(p.x) : 0)
  world.blackboard.set('py', p ? round3(p.y) : 0)
  const cam = world.get(findTagged(world, 'camera'), Camera)
  world.blackboard.set('camX', cam ? round3(cam.x) : 0)
  world.blackboard.set('camY', cam ? round3(cam.y) : 0)
  world.blackboard.set('timeTicks', isOver(world) ? num(world, 'overTick') : world.tick)
  world.blackboard.set('entityCount', world.stats().entities)
  world.blackboard.set('particleCount', particlesOf(world).reduce((n, e) => n + e.sim.count, 0))
})

/** 相机：跟随玩家（取景点抬高 cameraLookUp，看得见落脚点）+ 钳在世界内；视图尺寸来自 tuning（不硬编码） */
const cameraWrap: System = defineSystem('pre', 'camera', (world, dt) => {
  const t = tuning(world)
  const cam = world.get(findTagged(world, 'camera'), Camera)
  if (!cam) return
  if (cam.target >= 0) {
    const p = world.get(cam.target, Position)
    if (p) cameraFollow(cam, p.x, p.y - t.player.cameraLookUp, dt)
  }
  clampCamera(cam, t.view.w, t.view.h)
})
/** UI 布局 + 指针分发（根矩形 = 设计尺寸，来自 tuning） */
const uiSystemWrap: System = defineSystem('pre', 'ui', (world) => {
  const t = tuning(world)
  uiSystem({ x: 0, y: 0, w: t.view.w, h: t.view.h }).fn(world, world.fixedDt)
})

// ── 场景 ──────────────────────────────────────────────────────────────────────
export const scene = defineScene({
  name: 'climb-peak',
  systems: [
    uiSystemWrap,
    combatSystem,
    cameraWrap,
    animationSystem(),
    playerSystem,
    enemySystem,
    fxSystem,
    inputSystem,
    audioSystem(),
    statsSystem,
  ],
  isOver,
  setup(world) {
    const t = tuning(world)
    attachAudio(world, new SilentAudio())
    // 地图：解析一次写回 data（表现层 / 工具层共用同一份解析结果）
    const map = parseTiledMap(world.data.get<unknown>(t.level.key))
    world.reload({ ...world.data.toJSON(), [t.level.key]: map })
    const tile = t.tile
    const groundLayer = t.level.layers.ground
    const terrain = t.layers.terrain
    // 碰撞：ground 层 → 贪心合并 → 静态 AABB（不画，瓦片层已经画了同样形状的方块）；Rect 的 x/y 是左上角，实体 Position 是中心
    for (const s of buildTileColliders(map, { layers: [groundLayer], layer: terrain, mask: terrain })) {
      world.spawnFrom('tile', { Position: { x: s.x + s.w / 2, y: s.y + s.h / 2 }, Collider: { w: s.w, h: s.h, layer: terrain, mask: terrain, static: true } })
    }
    const solid = solidGrid(map, { layers: [groundLayer] })
    // 地形画面 = 每个实心格一个精灵（共享 5 张 16×16 纹理，进同一个批次）。不用 render-pixi 的 TileLayer：
    // 它是一个 Graphics 画 ~500 个可见矩形，SwiftShader（neg stress）下每帧 50–66 ms，精灵 16.7 ms（见 FRICTION.md）
    const groundCells = map.layers.find((l) => l.name === groundLayer)!.cells
    for (let r = 0; r < map.height; r++) {
      for (let c = 0; c < map.width; c++) {
        const gid = groundCells[r * map.width + c] ?? 0
        if (gid) world.spawnFrom('terrain', { Position: { x: c * tile + tile / 2, y: r * tile + tile / 2 }, Visual: { key: `terrain_${gid - t.level.gids.tileBase}`, z: t.layers.tileZ } })
      }
    }
    // 装饰层 → forge 精灵；云单独记录（漂移）
    const clouds: number[] = []
    const decoLayer = map.layers.find((l) => l.name === t.level.layers.deco)!
    const cloudKind = t.level.decoKinds['c']
    for (let r = 0; r < map.height; r++) {
      for (let c = 0; c < map.width; c++) {
        const gid = decoLayer.cells[r * map.width + c] ?? 0
        if (!gid) continue
        const kind = gid - t.level.gids.decoBase
        const isCloud = kind === cloudKind
        const id = world.spawnFrom('deco', { Position: { x: c * tile + tile / 2, y: r * tile + tile / 2 }, Visual: { key: `deco_${kind}`, z: isCloud ? t.deco.cloudZ : t.deco.plantZ } })
        if (isCloud) clouds.push(id)
      }
    }
    world.blackboard.set('_clouds', clouds)
    // 物件层：出生点 / 金币 / 敌人 / 旗帜
    const itemsLayer = map.layers.find((l) => l.name === t.level.layers.items)!
    let spawn = { x: tile, y: tile }
    let spawnCol = 0
    let spawnRow = 0
    for (let r = 0; r < map.height; r++) {
      for (let c = 0; c < map.width; c++) {
        const gid = itemsLayer.cells[r * map.width + c] ?? 0
        if (!gid) continue
        const x = c * tile + tile / 2
        if (gid === t.level.gids.spawn) {
          spawn = { x, y: (r + 1) * tile - t.physics.feel.height / 2 }
          spawnCol = c
          spawnRow = r
        } else if (gid === t.level.gids.coin) world.spawnFrom('coin', { Position: { x, y: r * tile + tile / 2 }, Collider: { r: t.coin.radius } })
        else if (gid === t.level.gids.enemy) world.spawnFrom('enemy', { Position: { x, y: r * tile + tile / 2 } })
        else if (gid === t.level.gids.flag) world.spawnFrom('flag', { Position: { x, y: (r + 1) * tile - t.flag.h / 2 }, Collider: { w: t.flag.w, h: t.flag.h } })
      }
    }
    // 基准地面顶面 = 出生点正下方第一块实心格的顶（远山贴这条线）
    let baseRow = spawnRow
    while (baseRow < map.height && !solid[baseRow * map.width + spawnCol]) baseRow++
    world.blackboard.set('_level', {
      map,
      spawn,
      world: { w: map.width * tile, h: map.height * tile },
      baseTop: baseRow * tile,
      killY: map.height * tile + t.pit.margin,
    } satisfies LevelInfo)
    // 远山：底边贴基准地面
    const pixels = forgePixels(world)
    const mountainH = pixels.get('mountain')?.h ?? tile
    for (const x of t.deco.mountains) world.spawnFrom('deco', { Position: { x, y: baseRow * tile - mountainH / 2 }, Visual: { key: 'mountain', z: t.deco.mountainZ } })
    // 玩家 + 相机
    const player = world.spawnFrom('player', { Position: spawn, Collider: { w: t.physics.feel.width, h: t.physics.feel.height } })
    world.spawnFrom('camera', { Camera: { target: player, smooth: t.camera.smooth, zoom: t.camera.zoom, x: spawn.x, y: spawn.y - t.player.cameraLookUp, bounds: { x: 0, y: 0, w: map.width * tile, h: map.height * tile } } })
    // 粒子：三种自定义配置的 ParticleSim（放进表现层读取的 _particles 表）
    const sims: Sims = { dust: new ParticleSim(t.fx.dust as ParticleConfig), spark: new ParticleSim(t.fx.spark as ParticleConfig), confetti: new ParticleSim(t.fx.confetti as ParticleConfig) }
    world.blackboard.set('_sims', sims)
    world.blackboard.set('_particles', new Map<EntityId, ParticleSim>([world.spawnFrom('fx'), world.spawnFrom('fx'), world.spawnFrom('fx')].map((id, i) => [id, [sims.dust, sims.spark, sims.confetti][i]!])))
    // 公开状态（进哈希 / 指标）
    const initial: Record<string, number | boolean | Impact[]> = {
      lives: t.player.lives, maxHp: t.player.hp, hp: t.player.hp, coins: 0, stomps: 0, deaths: 0, jumps: 0, landings: 0, fxEmitted: 0,
      invulnUntil: 0, flashUntil: 0, knockbackUntil: 0, knockbackDir: 1, respawnAt: 0, dying: false, won: false, gameOver: false, overTick: -1,
      restarts: 0, restartRequested: false, timeTicks: 0, impacts: [], shakeSeq: 0, shakeMag: 0, facing: 1, px: spawn.x, py: spawn.y, camX: spawn.x, camY: spawn.y, entityCount: 0, particleCount: 0,
    }
    for (const [k, v] of Object.entries(initial)) world.blackboard.set(k, v)
    // HUD（屏幕层）：面板 / 命图标 / 金币图标 / 文案 / 横幅 / 重开按钮
    const at = (r: { x: number; y: number; w: number; h: number }): { ox: number; oy: number } => ({ ox: r.x + r.w / 2 - t.view.w / 2, oy: r.y + r.h / 2 - t.view.h / 2 })
    const ui = t.ui
    world.spawnFrom('panel', { Position: { x: ui.panel.x + ui.panel.w / 2, y: ui.panel.y + ui.panel.h / 2 }, UiRect: { ...at(ui.panel), w: ui.panel.w, h: ui.panel.h } })
    const hearts = Array.from({ length: t.player.lives }, (_, i) => world.spawnFrom('heart', { Position: { x: ui.heart.x + i * ui.heart.gap, y: ui.heart.y } }))
    world.blackboard.set('_hearts', hearts)
    world.spawnFrom('coinIcon', { Position: { x: ui.coinIcon.x, y: ui.coinIcon.y } })
    const texts: Record<string, EntityId> = {}
    const label = (k: string, pos: { x: number; y: number }): void => {
      texts[k] = world.spawnFrom('hudText', { Position: pos, Text: { text: '', size: ui.hudSize, color: 0xcbd5e1, dx: 0, dy: 0 } })
    }
    label('hp', ui.hpText)
    label('coins', ui.coinText)
    label('time', ui.timeText)
    texts['banner'] = world.spawnFrom('banner', { Position: { x: ui.banner.x, y: ui.banner.y }, Text: { text: '', size: ui.banner.size, color: 0xfbbf24, dx: 0, dy: 0 } })
    const button = world.spawnFrom('button', { Position: { x: ui.button.x + ui.button.w / 2, y: ui.button.y + ui.button.h / 2 }, UiRect: { ...at(ui.button), w: ui.button.w, h: ui.button.h } })
    world.spawnFrom('hudText', { Position: { x: ui.button.x + 6, y: ui.button.y + ui.button.h / 2 + 1 }, Text: { text: t.texts.restart, size: ui.hudSize, color: 0xcbd5e1, dx: 0, dy: 0 } })
    world.blackboard.set('_texts', texts)
    world.blackboard.set('_ui', { button, pressed: false })
    world.blackboard.set(ECTRL, new Map<EntityId, CharacterController2D>())
    world.blackboard.set('_trace', [] as TracePoint[])
    // 碰撞 → impacts（下一 tick 的 pre 阶段处理）：只收玩家 × 金币 / 敌人 / 旗帜
    world.events.on<CollisionPayload>(COLLISION_EVENT, (e) => {
      const pl = e.payload
      if (pl.phase === 'end') return
      const ta = tagOf(world, pl.a)
      const tb = tagOf(world, pl.b)
      const player = ta === 'player' ? pl.a : tb === 'player' ? pl.b : -1
      if (player < 0) return
      const other = player === pl.a ? pl.b : pl.a
      const ot = player === pl.a ? tb : ta
      if (ot !== 'coin' && ot !== 'enemy' && ot !== 'flag') return
      const cur = (world.blackboard.get('impacts') as Impact[]) ?? []
      world.blackboard.set('impacts', [...cur, { a: player, b: other }])
    })
    // 负载（neg stress：?stress=L）：更多装饰精灵 + 敌人 + 金币
    const stress = world.data.has('stress') ? Number(world.data.get('stress')) : 0
    if (stress > 0) {
      const rng = world.rng.stream('stress')
      const decoKinds = Object.values(t.level.decoKinds)
      for (let i = 0; i < stress * t.stress.decoPerLevel; i++) {
        const kind = decoKinds[rng.int(0, decoKinds.length - 1)]!
        const x = rng.range(0, map.width * tile)
        const isCloud = kind === cloudKind
        const id = world.spawnFrom('deco', { Position: { x, y: isCloud ? rng.range(0, baseRow * tile / 2) : baseRow * tile - tile / 2 }, Visual: { key: `deco_${kind}`, z: isCloud ? t.deco.cloudZ : t.deco.plantZ } })
        if (isCloud) clouds.push(id)
      }
      for (let i = 0; i < stress * t.stress.enemiesPerLevel; i++) {
        const [c, r] = t.stress.enemySpots[i % t.stress.enemySpots.length]!
        world.spawnFrom('enemy', { Position: { x: c * tile + tile / 2, y: r * tile + tile / 2 } })
      }
      for (let i = 0; i < stress * t.stress.coinsPerLevel; i++) {
        const [c, r] = t.stress.coinSpots[i % t.stress.coinSpots.length]!
        world.spawnFrom('coin', { Position: { x: c * tile + tile / 2, y: r * tile + tile / 2 }, Collider: { r: t.coin.radius } })
      }
    }
    world.blackboard.set('stressLevel', stress)
    requestBgm(world, 'theme')
  },
})

/** forge：无头也生成同一份像素 / 样本（neg assets gen 落盘的就是这份输出；页面从 assets/ 换入） */
function forgePixels(world: World): Map<string, PixelBuffer> {
  const cached = world.blackboard.get('_pixels') as Map<string, PixelBuffer> | undefined
  if (cached) return cached
  const spec = world.data.get<Parameters<typeof runForge>[0]>('forge')!
  const forge = runForge(spec, { imageGens: generators, audioGens: audioGenerators, review: false })
  world.blackboard.set('_forge', forge)
  const pixels = new Map<string, PixelBuffer>()
  for (const img of forge.images) {
    if (img.frames > 1) sliceSheet(img.buf, img.w / img.frames, img.h).forEach((f, i) => pixels.set(`${img.key}_${i}`, f))
    else pixels.set(img.key, img.buf)
  }
  world.blackboard.set('_pixels', pixels)
  world.blackboard.set('forgeAssets', forge.images.length + forge.audio.length)
  world.blackboard.set('forgeIssues', forge.issues.length)
  return pixels
}

export const components: ComponentDefBase[] = [Patrol, Animator, Camera, CharacterState]

export const demo: DemoDef = {
  id: 'climb-peak',
  title: 'Climb Peak：平台跳跃',
  modules: [], // 游戏不认领引擎模块（那是 demo 的职责）
  components,
  scene,
  view,
  viewSize: { w: 480, h: 270 },
  background: 0x7ec8e3,
  bots,
  probes,
  guide: {
    shouldSee: [
      '蓝天 + 远山 + 漂浮的云，最左是挡住去路的崖壁，旁边是起点高原（红帽蓝夹克的登山者站在木牌旁），右边一路坑 / 台阶 / 木板平台 / 雪顶山峰，山顶有红旗',
      '左上 HUD：三颗红心（命）、HP 3/3、金币图标 × 0、TIME 0:00；右上 RESTART 按钮',
      '五只紫色甲虫在地面 / 高原来回巡逻；金币上下浮动、旋转',
    ],
    try: [
      { do: '→ / D 往右走，空格 / ↑ 跳（长按满跳约 3.5 格，轻点矮跳约 1 格）', expect: '跳过第一格台阶，吃金币 +1 并冒金色火花，落地扬起尘土，播 pickup / jump 音效' },
      { do: '← / A 一直往左走（或往左跳）', expect: '被起点左边 5 格高的崖壁挡住：走不出地图、不会掉命' },
      { do: '走出平台边缘后 0.1 s 内按跳；或落地前 0.12 s 按跳', expect: '仍能起跳（土狼时间）/ 落地瞬间起跳（跳跃缓冲）' },
      { do: '碰到紫色甲虫', expect: 'HP −1、击退 + 闪烁无敌 + 震屏 + hurt 音效；从上方踩它 → 甲虫扁掉、玩家弹起' },
      { do: '掉进坑里，或 HP 归零', expect: '一条命消失（红心变灰）、回到起点重生；三条命用完 → GAME OVER，点 RESTART 或按 Esc 重开' },
      { do: '一路跳到山顶碰到红旗', expect: 'PEAK REACHED! 横幅 + 彩纸 + 号角音效（过关）' },
      { do: '点「运行 probe」', expect: '跳跃手感 / 瓦片碰撞 / 金币 / 敌人伤害与重生 / 踩踏 / 掉坑 / 过关 / 相机 / 快照回滚 / 资产预算 全 ✓' },
    ],
    notes: '平衡区间来自 3 bot × 5 局 × 60 s 的 simulate（design/constraints.ts）：会看路的 runner 5 局全部 12.6 s 通关（25 金币、踩 2 只、0 死）；乱跳的 jumper 没有一局通关、60 s 内 3/5 局掉光命（全掉进起点前两道坑）；站桩 60 s 不死。',
  },
  simulate: { ticks: 3600, runs: 5, bots: ['runner', 'jumper', 'idle'] }, // 60 s = 一局的上限：runner 755 tick 通关、jumper 多数局掉光命、idle 跑满
  screenshot: { tick: 520, seed: 1, bot: 'runner', budget: { maxBatches: 16, minVisible: 25 } }, // tick 520：runner 正跳过中段高原的第一只甲虫（尘土 + 两只敌人 + 金币 + 木板平台同框）
  // T4 标准参数：×2 = 60 个装饰精灵 + 4 只敌人 + 20 枚金币。每帧成本 p50 1.3 / p95 2.0 ms（固定步进 + 同步 + 软件光栅化，2026-12-06；机器被占用时 3.4 / 5.2）。
  // 帧节奏 16.7 或 33 ms 取决于环境基线（同一浏览器里一张只 fillRect 的 2D 画布的节奏），不是这个游戏的问题 ——
  // 做这个游戏时曾把它当成渲染器的毛病查了很久（见 FRICTION.md）；预算用引擎默认
  stress: { level: 2, seconds: 5, soak: 10, bot: 'jumper' },
}
