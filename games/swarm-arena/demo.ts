import {
  COLLISION_EVENT, Emitter, Position, SilentAudio, SpatialHash, Tag, Text, UiRect, UI_EVENTS_KEY, Velocity, Visual,
  audioSystem, attachAudio, buttonApply, clamp, defineComponent, defineScene, defineSystem, dispatchUi, layoutUi,
  particlesOf, particleSystem, requestBgm, requestSfx, runForge, sliceSheet, uiEvents,
  type ButtonState, type CollisionPayload, type ComponentDefBase, type EntityId, type ForgeSpec, type PixelBuffer, type Rng, type System, type UiEvent, type World,
} from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { findTagged } from '../_shared/kit'
import { bots } from './bots'
import { audioGenerators, generators } from './forge'
import { probes } from './probes'
import { view } from './view'
import type { EnemyKind, PickupKind, TuningData } from './content'

/**
 * swarm-arena —— 俯视竞技场射击（实体密集）：
 * WASD / 方向键移动，鼠标位置瞄准 + 自动射击；敌人从四周边缘成簇涌来、每波递增；
 * 碰到玩家扣血（敌人自毁）；击杀得分、连击计时（倍率 ×2/×3/×4）；道具：回血 / 三向散射 / 连发（限时）；
 * 死亡 → 结算面板 + 重开按钮（UI）。碰撞全部走引擎的层 / 掩码（子弹×敌人、敌人×玩家、道具×玩家），
 * 敌人之间的"挤开"是走引擎 SpatialHash 的转向力，不是 O(n²)。
 * 伤害 / 击杀在碰撞求解后的下一 tick 处理（`impacts` 是公开键 → 进哈希、进快照）。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

/** UI 根矩形 = 画布设计尺寸（setup 里与 tuning.view 核对） */
export const ROOT = { x: 0, y: 0, w: 480, h: 360 }

// ── 组件 ─────────────────────────────────────────────────────────────────────

/** 敌人血量（进哈希 / 快照） */
export interface HealthData {
  hp: number
}
export const Health = defineComponent<HealthData>('Health', (i) => ({ hp: 1, ...i }))

/** 敌人参数：种类 / 速度（含波次加成）/ 摆动相位 / 受击放大截止 tick / 最近一次分离推力（每 separation.every tick 重算，进哈希） */
export interface FoeData {
  kind: EnemyKind
  speed: number
  phase: number
  flashUntil: number
  pushX: number
  pushY: number
}
export const Foe = defineComponent<FoeData>('Foe', (i) => ({ kind: 'grunt', speed: 0, phase: 0, flashUntil: 0, pushX: 0, pushY: 0, ...i }))

/** 道具：种类 / 过期 tick */
export interface PickupData {
  kind: PickupKind
  expiresAt: number
}
export const Pickup = defineComponent<PickupData>('Pickup', (i) => ({ kind: 'heal', expiresAt: 0, ...i }))

export const components: ComponentDefBase[] = [Emitter, Health, Foe, Pickup]

// ── 私有状态（不进哈希）──────────────────────────────────────────────────────

interface PrivateState {
  /** 敌人分离用的空间哈希（每 tick 重建；cell = 分离半径） */
  sep: SpatialHash
  scratch: EntityId[]
  texts: Record<string, EntityId>
  over: { ids: EntityId[]; texts: Record<string, EntityId>; button: ButtonState }
}

function priv(world: World): PrivateState {
  let s = world.blackboard.get('_arena') as PrivateState | undefined
  if (!s) {
    world.blackboard.set('_arena', (s = { sep: new SpatialHash(1), scratch: [], texts: {}, over: { ids: [], texts: {}, button: { pressed: false } } }))
  }
  return s
}

export interface Impact {
  a: EntityId
  b: EntityId
}

// ── 小工具 ───────────────────────────────────────────────────────────────────

const num = (world: World, key: string): number => Number(world.blackboard.get(key) ?? 0)
const set = (world: World, key: string, value: unknown): void => void world.blackboard.set(key, value)
const bump = (world: World, key: string, by = 1): void => set(world, key, num(world, key) + by)

function tagOf(world: World, id: EntityId): string {
  return world.get(id, Tag)?.value ?? ''
}

/** 负载倍率（neg stress：?stress=L）：放大敌人 / 子弹；无 = 1 */
export function stressLevel(world: World): number {
  return world.data.has('stress') ? Math.max(1, Math.floor(world.data.get<number>('stress'))) : 1
}

/** 请求音效并记事件：probe 可断言 播放 + 丢弃 = sfx 事件数 */
function sfx(world: World, key: string): void {
  requestSfx(world, key)
  world.events.emit('sfx', { key })
}

/** 节流音效：同一 key 至少间隔 every tick（几百个实体同时爆炸不能每 tick 一声） */
function sfxThrottled(world: World, key: string, atKey: string, every: number): void {
  if (world.tick - num(world, atKey) < every) return
  set(world, atKey, world.tick)
  sfx(world, key)
}

/** 震屏请求：L0 只记序号与幅度（进哈希）；壳用 TweenManager 把幅度衰减（不进哈希） */
function shake(world: World, amount: number): void {
  set(world, 'shakeMag', amount)
  bump(world, 'shakeSeq')
}

function setText(world: World, id: EntityId, text: string): void {
  const td = world.get(id, Text)
  if (td && td.text !== text) td.text = text
}

/** 最近的敌人（自动瞄准；线性扫描，几百个实体每 tick 一次可接受），带提前量：朝敌人"正在赶来"的位置打 */
function autoAim(world: World, t: TuningData, x: number, y: number): { x: number; y: number } | null {
  // 用单元素数组而不是 let：TS 看不见 query 回调里的赋值，会把 let best 收窄成 never
  const found: Array<{ x: number; y: number; d: number; vx: number; vy: number }> = []
  world.query(Position, Foe, (_id, p, foe) => {
    const dx = x - p.x
    const dy = y - p.y
    const d = Math.hypot(dx, dy)
    if (d < t.aim.autoAimRange && (found.length === 0 || d < found[0]!.d)) {
      // 敌人朝玩家移动（速度 = foe.speed；摆动 / 分离忽略）→ 子弹飞行时间 × 速度 = 提前量
      found[0] = { x: p.x, y: p.y, d, vx: d > 1e-6 ? (dx / d) * foe.speed : 0, vy: d > 1e-6 ? (dy / d) * foe.speed : 0 }
    }
  })
  const best = found[0]
  if (!best) return null
  const lead = t.aim.lead * (best.d / t.bullet.speed)
  return { x: best.x + best.vx * lead, y: best.y + best.vy * lead }
}

export function comboMultiplier(t: TuningData, combo: number): number {
  return 1 + t.combo.tiers.filter((tier) => combo >= tier).length
}

// ── 初始状态 ─────────────────────────────────────────────────────────────────

/** 一局的公开状态（进哈希 / 快照 / simulate 指标）；restarts / bestScore / bestWave 跨局保留。now = 本局开始的 tick（重开不归零 world.tick） */
function initialState(t: TuningData, now: number): Record<string, number | boolean | Impact[]> {
  return {
    score: 0, kills: 0, hp: t.player.hp, maxHp: t.player.hp, wave: 0, combo: 0, maxCombo: 0, comboTimer: 0,
    shots: 0, bulletHits: 0, hits: 0, pickups: 0, heals: 0, spreads: 0, rapids: 0, pickupsSpawned: 0, spawned: 0,
    fireTimer: now, nextWaveTick: now + t.waves.firstTick, nextPickupTick: now + t.pickups.firstTick,
    invulnUntil: now, flashUntil: now, spreadUntil: now, rapidUntil: now,
    shakeSeq: 0, shakeMag: 0, aimAngle: t.aim.defaultAngle, sfxExplodeAt: now - t.sfx.explodeEvery,
    gameOver: false, overTick: -1, restartRequested: false, impacts: [],
    enemiesAlive: 0, bulletsAlive: 0, pickupsAlive: 0,
  }
}

// ── 生成 ─────────────────────────────────────────────────────────────────────

function weightedKind(rng: Rng, kinds: readonly EnemyKind[], t: TuningData): EnemyKind {
  let total = 0
  for (const k of kinds) total += t.enemies[k].weight
  let r = rng.next() * total
  for (const k of kinds) {
    r -= t.enemies[k].weight
    if (r <= 0) return k
  }
  return kinds[kinds.length - 1] ?? 'grunt'
}

/** 一波：按簇从四条边缘外涌出（簇内同一边缘、位置相近） */
function spawnWave(world: World, t: TuningData, rng: Rng, wave: number, count: number): void {
  const kinds = (['grunt', 'brute', 'dart'] as const).filter((k) => t.enemies[k].fromWave <= wave)
  let side = 0
  let along = 0
  for (let i = 0; i < count; i++) {
    if (i % t.waves.clusterSize === 0) {
      side = rng.int(0, 3)
      along = rng.range(0, 1)
    }
    const a = clamp(along + rng.range(-t.waves.clusterJitter, t.waves.clusterJitter), 0, 1)
    const e = t.waves.edge
    const pos =
      side === 0 ? { x: a * t.view.w, y: -e }
        : side === 1 ? { x: t.view.w + e, y: a * t.view.h }
          : side === 2 ? { x: a * t.view.w, y: t.view.h + e }
            : { x: -e, y: a * t.view.h }
    const kind = weightedKind(rng, kinds, t)
    const def = t.enemies[kind]
    // 飞镖按航向旋转：出生时先朝场地内
    const toward = Math.atan2(t.view.h / 2 - pos.y, t.view.w / 2 - pos.x)
    world.spawnFrom(kind, {
      Position: pos,
      Visual: { rotation: kind === 'dart' ? toward : 0 },
      Health: { hp: def.hp },
      Foe: { kind, speed: def.speed + (wave - 1) * t.waves.speedPerWave, phase: rng.range(0, Math.PI * 2), flashUntil: 0 },
    })
  }
  bump(world, 'spawned', count)
}

// ── 系统 ─────────────────────────────────────────────────────────────────────

/** 玩家：移动（斜向归一化）、瞄准（指针 → 壳报的鼠标 → 最近敌人 → 默认）、自动射击、重开输入 */
const playerSystem: System = defineSystem('sim', 'player', (world, dt) => {
  const t = tuning(world)
  const pid = findTagged(world, 'player')
  if (pid < 0) return
  const p = world.get(pid, Position)!
  const v = world.get(pid, Visual)!
  const s = priv(world)
  // UI：重开按钮
  for (const ev of uiEvents(world)) {
    if (tagOf(world, ev.id) !== 'restart') continue
    buttonApply(s.over.button, ev.type === 'down' ? 'down' : 'up', world.get(ev.id, UiRect)!.disabled)
    if (ev.type === 'tap') requestRestart(world)
  }
  if (world.blackboard.get('gameOver') === true) {
    if (world.input.pressed.a) requestRestart(world) // 空格 / Enter 也能重开
    return
  }
  // 移动
  let ax = world.input.axes.x
  let ay = world.input.axes.y
  const alen = Math.hypot(ax, ay)
  if (alen > 1) {
    ax /= alen
    ay /= alen
  }
  p.x = clamp(p.x + ax * t.player.speed * dt, t.player.radius, t.view.w - t.player.radius)
  p.y = clamp(p.y + ay * t.player.speed * dt, t.player.radius, t.view.h - t.player.radius)
  // 瞄准：按下的指针（触屏 / 鼠标拖）→ 悬停鼠标（InputState.mouse，L0 输入；曾由壳写私有键 _mouse）→ 最近敌人（无头 / bot）→ 默认方向
  const ptr = world.input.pointers.find((q) => q.blockedBy === null)
  const mouse = world.input.mouse
  const near = ptr ?? mouse ?? autoAim(world, t, p.x, p.y)
  const angle = Math.atan2((near?.y ?? p.y) - p.y, (near?.x ?? p.x + 1) - p.x)
  set(world, 'aimAngle', angle)
  v.rotation = angle
  // 自动射击
  if (world.tick >= num(world, 'fireTimer')) {
    const L = stressLevel(world)
    const rapid = world.tick < num(world, 'rapidUntil')
    const spread = world.tick < num(world, 'spreadUntil') || (L > 1 && t.stress.spread)
    const cooldown = Math.max(1, Math.round(rapid ? t.bullet.cooldown / t.bullet.rapidDivisor : t.bullet.cooldown))
    set(world, 'fireTimer', world.tick + cooldown)
    const angles = spread ? [-t.bullet.spreadAngle, 0, t.bullet.spreadAngle] : [0]
    for (const da of angles) {
      const a = angle + da
      world.spawnFrom('bullet', {
        Position: { x: p.x + Math.cos(a) * t.bullet.offset, y: p.y + Math.sin(a) * t.bullet.offset },
        Velocity: { vx: Math.cos(a) * t.bullet.speed, vy: Math.sin(a) * t.bullet.speed },
        Visual: { rotation: a },
      })
    }
    bump(world, 'shots', angles.length)
    sfx(world, 'shoot')
  }
})

/** 波次与道具（随机只经 rng 流 spawns / loot）；负载倍率 L：每波数量 ×L、波间隔 ÷L、在场敌人上限 stress.maxAlive（稳态负载） */
const waveSystem: System = defineSystem('sim', 'waves', (world) => {
  const t = tuning(world)
  if (world.blackboard.get('gameOver') === true) return
  const L = stressLevel(world)
  if (world.tick >= num(world, 'nextWaveTick')) {
    const rng = world.rng.stream('spawns')
    const wave = num(world, 'wave') + 1
    set(world, 'wave', wave)
    set(world, 'nextWaveTick', world.tick + Math.max(t.waves.stressMinEvery, Math.round(t.waves.every / L)))
    const cap = Math.max(0, (L > 1 ? t.stress.maxAlive : t.waves.maxAlive) - num(world, 'enemiesAlive'))
    const count = Math.min((t.waves.countBase + t.waves.countPerWave * (wave - 1)) * L, cap)
    spawnWave(world, t, rng, wave, count)
    world.events.emit('wave', { wave, count })
  }
  if (world.tick >= num(world, 'nextPickupTick')) {
    set(world, 'nextPickupTick', world.tick + t.pickups.every)
    if (num(world, 'pickupsAlive') < t.pickups.maxAlive) {
      const rng = world.rng.stream('loot')
      const n = num(world, 'pickupsSpawned')
      const kind = t.pickups.order[n % t.pickups.order.length] ?? 'heal'
      world.spawnFrom('pickup', {
        Position: { x: rng.range(t.pickups.edge, t.view.w - t.pickups.edge), y: rng.range(t.pickups.edge, t.view.h - t.pickups.edge) },
        Visual: { key: `pickup-${kind}` },
        Pickup: { kind, expiresAt: world.tick + t.pickups.lifetime },
      })
      bump(world, 'pickupsSpawned')
      world.events.emit('pickupSpawn', { kind })
    }
  }
})

/** 运动：敌人追踪 + 分离（引擎 SpatialHash，每 separation.every tick 重算一次推力并缓存在 Foe 里）、子弹直线 + 出界、道具过期（先收集再 despawn） */
const moveSystem: System = defineSystem('sim', 'move', (world, dt) => {
  const t = tuning(world)
  const s = priv(world)
  const dead: EntityId[] = []
  const pid = findTagged(world, 'player')
  const pp = pid >= 0 ? world.get(pid, Position) : undefined
  const px = pp?.x ?? t.view.w / 2
  const py = pp?.y ?? t.view.h / 2
  const R = t.separation.radius
  const recompute = world.tick % t.separation.every === 0
  if (recompute) {
    if (s.sep.size !== R) s.sep = new SpatialHash(R)
    const sep = s.sep
    sep.clear()
    world.query(Position, Foe, (id, p) => sep.insert(id, p.x - R, p.y - R, p.x + R, p.y + R))
  }
  const sepHash = s.sep
  const scratch = s.scratch
  world.query(Position, Foe, (id, p, foe) => {
    const def = t.enemies[foe.kind]
    const dx = px - p.x
    const dy = py - p.y
    const d = Math.hypot(dx, dy)
    const ux = d > 1e-6 ? dx / d : 0
    const uy = d > 1e-6 ? dy / d : 0
    const wob = Math.sin(world.tick * def.wobbleFreq + foe.phase) * def.wobble
    if (recompute) {
      let sx = 0
      let sy = 0
      sepHash.query(p.x - R, p.y - R, p.x + R, p.y + R, scratch)
      for (const other of scratch) {
        if (other === id) continue
        const op = world.get(other, Position)
        if (!op) continue
        const ox = p.x - op.x
        const oy = p.y - op.y
        const od = Math.hypot(ox, oy)
        if (od >= R || od < 1e-6) continue
        const w = (1 - od / R) / od
        sx += ox * w
        sy += oy * w
      }
      const sl = Math.hypot(sx, sy)
      const k = sl > 1 ? t.separation.force / sl : t.separation.force
      foe.pushX = sx * k
      foe.pushY = sy * k
    }
    const vx = ux * foe.speed - uy * wob + foe.pushX
    const vy = uy * foe.speed + ux * wob + foe.pushY
    p.x += vx * dt
    p.y += vy * dt
    if (foe.kind === 'dart') world.get(id, Visual)!.rotation = Math.atan2(vy, vx)
  })
  const m = t.bullet.margin
  world.query(Position, Velocity, Tag, (id, p, vel, tg) => {
    if (tg.value !== 'bullet') return
    p.x += vel.vx * dt
    p.y += vel.vy * dt
    if (p.x < -m || p.x > t.view.w + m || p.y < -m || p.y > t.view.h + m) dead.push(id)
  })
  world.query(Pickup, (id, pk) => {
    if (world.tick >= pk.expiresAt) dead.push(id)
  })
  for (const id of dead) world.despawn(id)
})

/** 连击计时：window tick 内没有新击杀 → 归零（倍率随之回落） */
const comboSystem: System = defineSystem('sim', 'combo', (world) => {
  if (num(world, 'combo') <= 0) return
  const left = num(world, 'comboTimer') - 1
  if (left <= 0) {
    set(world, 'combo', 0)
    set(world, 'comboTimer', 0)
  } else set(world, 'comboTimer', left)
})

/** 碰撞求解后的下一 tick：处理 impacts（公开键，进哈希 / 快照） */
const combatSystem: System = defineSystem('pre', 'combat', (world) => {
  const t = tuning(world)
  const impacts = (world.blackboard.get('impacts') as Impact[]) ?? []
  world.blackboard.set('impacts', [])
  if (impacts.length === 0) return
  const fxKill = findTagged(world, 'fxKill')
  const fxHurt = findTagged(world, 'fxHurt')
  const rng = world.rng.stream('particles')
  for (const { a, b } of impacts) {
    if (!world.alive(a) || !world.alive(b)) continue
    const pair = [tagOf(world, a), tagOf(world, b)].sort().join('|')
    const pick = (tag: string): EntityId => (tagOf(world, a) === tag ? a : b)
    if (pair === 'bullet|enemy') hitEnemy(world, t, pick('enemy'), pick('bullet'), fxKill, rng)
    else if (pair === 'enemy|player') hitPlayer(world, t, pick('enemy'), fxHurt, rng)
    else if (pair === 'pickup|player') takePickup(world, t, pick('pickup'))
  }
})

function burstAt(world: World, fxId: EntityId, x: number, y: number, n: number, rng: Rng): void {
  if (fxId < 0) return
  const fp = world.get(fxId, Position)!
  fp.x = x
  fp.y = y
  particlesOf(world).find((e) => e.id === fxId)?.sim.emit(x, y, n, rng)
}

function hitEnemy(world: World, t: TuningData, enemy: EntityId, bullet: EntityId, fxKill: EntityId, rng: Rng): void {
  world.despawn(bullet)
  bump(world, 'bulletHits')
  const h = world.get(enemy, Health)
  const foe = world.get(enemy, Foe)
  if (!h || !foe) return
  h.hp -= 1
  if (h.hp > 0) {
    foe.flashUntil = world.tick + t.fx.hitScaleTicks
    sfx(world, 'hit')
    return
  }
  const p = world.get(enemy, Position)!
  const combo = num(world, 'combo') + 1
  set(world, 'combo', combo)
  set(world, 'comboTimer', t.combo.window)
  if (combo > num(world, 'maxCombo')) set(world, 'maxCombo', combo)
  set(world, 'score', num(world, 'score') + t.enemies[foe.kind].score * comboMultiplier(t, combo))
  bump(world, 'kills')
  burstAt(world, fxKill, p.x, p.y, t.fx.killParticles, rng)
  world.despawn(enemy)
  if (foe.kind === 'brute') shake(world, t.fx.shakeSmall)
  sfxThrottled(world, 'explode', 'sfxExplodeAt', t.sfx.explodeEvery)
}

function hitPlayer(world: World, t: TuningData, enemy: EntityId, fxHurt: EntityId, rng: Rng): void {
  const foe = world.get(enemy, Foe)
  const L = stressLevel(world)
  const invuln = world.tick < num(world, 'invulnUntil') || (L > 1 && t.stress.invulnerable)
  if (world.blackboard.get('gameOver') === true || invuln || !foe) return
  // 造成伤害的那只敌人自毁（不给分）；无敌期内其它敌人只挤不死
  world.despawn(enemy)
  const hp = num(world, 'hp') - t.enemies[foe.kind].damage
  set(world, 'hp', hp)
  bump(world, 'hits')
  set(world, 'invulnUntil', world.tick + t.player.invulnTicks)
  set(world, 'flashUntil', world.tick + t.fx.flashTicks)
  shake(world, t.fx.shakeAmount)
  const pid = findTagged(world, 'player')
  if (pid >= 0) {
    const pp = world.get(pid, Position)!
    burstAt(world, fxHurt, pp.x, pp.y, t.fx.hurtParticles, rng)
  }
  sfx(world, 'hurt')
  if (hp <= 0) {
    set(world, 'gameOver', true)
    set(world, 'overTick', world.tick)
    set(world, 'bestScore', Math.max(num(world, 'bestScore'), num(world, 'score')))
    set(world, 'bestWave', Math.max(num(world, 'bestWave'), num(world, 'wave')))
    sfx(world, 'gameover')
    requestBgm(world, null)
    world.events.emit('gameOver', { tick: world.tick, score: num(world, 'score'), wave: num(world, 'wave') })
  }
}

function takePickup(world: World, t: TuningData, id: EntityId): void {
  const kind = world.get(id, Pickup)?.kind ?? 'heal'
  world.despawn(id)
  bump(world, 'pickups')
  if (kind === 'heal') {
    set(world, 'hp', Math.min(num(world, 'maxHp'), num(world, 'hp') + t.pickups.heal))
    bump(world, 'heals')
  } else if (kind === 'spread') {
    set(world, 'spreadUntil', world.tick + t.bullet.spreadTicks)
    bump(world, 'spreads')
  } else {
    set(world, 'rapidUntil', world.tick + t.bullet.rapidTicks)
    bump(world, 'rapids')
  }
  world.events.emit('pickup', { kind })
  sfx(world, 'powerup')
}

function requestRestart(world: World): void {
  bump(world, 'restarts')
  set(world, 'restartRequested', true)
}

/** 重开（L0 原地重置，不刷新页面）：清场、回到初始状态；restarts / bestScore / bestWave 保留 */
const resetSystem: System = defineSystem('pre', 'reset', (world) => {
  if (world.blackboard.get('restartRequested') !== true) return
  const t = tuning(world)
  const dead: EntityId[] = []
  world.query(Tag, (id, tg) => {
    if (tg.value === 'enemy' || tg.value === 'bullet' || tg.value === 'pickup') dead.push(id)
  })
  for (const id of dead) world.despawn(id)
  hideOverPanel(world)
  for (const [k, v] of Object.entries(initialState(t, world.tick))) world.blackboard.set(k, v)
  const pid = findTagged(world, 'player')
  if (pid >= 0) {
    const p = world.get(pid, Position)!
    p.x = t.player.x
    p.y = t.player.y
    const v = world.get(pid, Visual)!
    v.key = 'player'
    v.scale = 1
    v.rotation = t.aim.defaultAngle
  }
  requestBgm(world, 'theme')
  world.events.emit('restart', { restarts: num(world, 'restarts') })
})

/** 结算面板：实体只在结束后存在（没有"隐藏"开关，用 spawn / despawn） */
function showOverPanel(world: World, t: TuningData): void {
  const s = priv(world)
  if (s.over.ids.length > 0) return
  const at = (r: { x: number; y: number; w: number; h: number }): { ox: number; oy: number } => ({ ox: r.x + r.w / 2 - ROOT.w / 2, oy: r.y + r.h / 2 - ROOT.h / 2 })
  const panel = t.ui.panel
  const button = t.ui.button
  s.over.ids.push(world.spawnFrom('overPanel', { Position: { x: panel.x + panel.w / 2, y: panel.y + panel.h / 2 }, UiRect: { ...at(panel), w: panel.w, h: panel.h } }))
  s.over.ids.push(world.spawnFrom('restart', { Position: { x: button.x + button.w / 2, y: button.y + button.h / 2 }, UiRect: { ...at(button), w: button.w, h: button.h } }))
  // z：面板 100 < 文字 101 < 按钮 102 < 按钮文字 103（按钮是不透明矩形，文字必须盖在它上面）
  const label = (k: string, x: number, y: number, text: string, size: number, color: number): void => {
    const id = world.spawnFrom('overLabel', { Position: { x, y }, Visual: { key: 'overLabel', z: 101, space: 'screen' }, Text: { text, size, color, dx: 0, dy: 0 } })
    s.over.texts[k] = id
    s.over.ids.push(id)
  }
  const cx = panel.x + panel.w / 2
  const o = t.ui.over
  label('title', cx, panel.y + o.titleOffset, 'GAME OVER', o.titleSize, t.ui.hud.accent)
  label('score', cx, panel.y + o.lineOffset, '', o.size, 0xffffff)
  label('stats', cx, panel.y + o.lineOffset + o.lineH, '', o.size, t.ui.hud.color)
  label('time', cx, panel.y + o.lineOffset + o.lineH * 2, '', o.size, t.ui.hud.color)
  label('best', cx, panel.y + o.lineOffset + o.lineH * 3, '', o.size, t.ui.hud.color)
  s.over.ids.push(world.spawnFrom('overLabel', { Position: { x: button.x + button.w / 2, y: button.y + button.h / 2 }, Visual: { key: 'overLabel', z: 103, space: 'screen' }, Text: { text: 'RESTART', size: o.size, color: 0xffffff, dx: 0, dy: 0 } }))
}

function hideOverPanel(world: World): void {
  const s = priv(world)
  for (const id of s.over.ids) world.despawn(id)
  s.over.ids = []
  s.over.texts = {}
  s.over.button.pressed = false
}

/** 表现镜像（全部是哈希状态的纯函数）：闪白、无敌闪烁、敌人脉冲 / 受击放大、道具浮动 / 闪烁、HUD 文本、连击条、结算面板 */
const fxSystem: System = defineSystem('sim', 'fx', (world) => {
  const t = tuning(world)
  const s = priv(world)
  const over = world.blackboard.get('gameOver') === true
  const blink = Math.floor(world.tick / t.fx.blinkDivisor) % 2 === 0
  const pid = findTagged(world, 'player')
  if (pid >= 0) {
    const v = world.get(pid, Visual)!
    const flash = world.tick < num(world, 'flashUntil')
    const invuln = world.tick < num(world, 'invulnUntil')
    // 受击闪白 = 逐实体着色（Visual.tint 覆盖规格的 tint）：不换 key → 视图不重建（曾靠第二张同纹理的 key 凑，FRICTION.md #16，已修）
    if (flash) v.tint = 0xffffff
    else delete v.tint
    v.scale = invuln && !flash && blink ? t.fx.blinkScale : 1
  }
  world.query(Foe, Visual, (_id, foe, v) => {
    v.scale = 1 + (world.tick < foe.flashUntil ? t.fx.hitScale : 0) + t.fx.pulseAmp * Math.sin(world.tick * t.fx.pulseFreq + foe.phase)
  })
  world.query(Pickup, Visual, (_id, pk, v) => {
    v.oy = Math.sin(world.tick * t.pickups.bobFreq) * t.pickups.bobAmp
    v.scale = pk.expiresAt - world.tick < t.pickups.blinkTicks && blink ? t.fx.blinkScale : 1
  })
  // HUD 文本（只在变化时写：文字视图重建有成本）
  const texts = s.texts
  const combo = num(world, 'combo')
  setText(world, texts['score'] ?? -1, `SCORE ${String(num(world, 'score'))}`)
  setText(world, texts['hp'] ?? -1, `HP ${String(num(world, 'hp'))}/${String(num(world, 'maxHp'))}`)
  setText(world, texts['wave'] ?? -1, `WAVE ${String(num(world, 'wave'))}   KILLS ${String(num(world, 'kills'))}`)
  setText(world, texts['combo'] ?? -1, combo > 0 ? `COMBO x${String(combo)}  ${String(comboMultiplier(t, combo))}x SCORE` : '')
  // 连击条：宽度固定，用 scaleX 表示剩余时间（改 UiRect.w 会重建视图）
  const barId = findTagged(world, 'comboBar')
  if (barId >= 0) {
    const k = combo > 0 ? Math.max(t.ui.comboBar.minScale, num(world, 'comboTimer') / t.combo.window) : t.ui.comboBar.minScale
    world.get(barId, Visual)!.scale = k
    world.get(barId, Position)!.x = t.ui.comboBar.x + (t.ui.comboBar.w * k) / 2
  }
  // 结算面板
  if (over) {
    showOverPanel(world, t)
    const ot = s.over.texts
    setText(world, ot['score'] ?? -1, `SCORE ${String(num(world, 'score'))}`)
    setText(world, ot['stats'] ?? -1, `WAVE ${String(num(world, 'wave'))}   KILLS ${String(num(world, 'kills'))}   MAX COMBO ${String(num(world, 'maxCombo'))}`)
    setText(world, ot['time'] ?? -1, `SURVIVED ${String(Math.round(num(world, 'overTick') / 60))} s   RESTARTS ${String(num(world, 'restarts'))}`)
    setText(world, ot['best'] ?? -1, `BEST ${String(num(world, 'bestScore'))} (wave ${String(num(world, 'bestWave'))})`)
    const bid = findTagged(world, 'restart')
    if (bid >= 0) world.get(bid, Visual)!.key = s.over.button.pressed ? 'buttonDown' : 'button'
  }
})

/** 统计镜像（post）：按 Tag 数真正活着的实体（已 despawn 但尚未在 tick 末 flush 的不算）→ 公开键（probe / simulate 用） */
const statsSystem: System = defineSystem('post', 'stats', (world) => {
  let enemies = 0
  let bullets = 0
  let pickups = 0
  world.query(Tag, (id, tg) => {
    if (!world.alive(id)) return
    if (tg.value === 'enemy') enemies++
    else if (tg.value === 'bullet') bullets++
    else if (tg.value === 'pickup') pickups++
  })
  world.blackboard.set('enemiesAlive', enemies)
  world.blackboard.set('bulletsAlive', bullets)
  world.blackboard.set('pickupsAlive', pickups)
})

export const scene = defineScene({
  name: 'swarm-arena',
  systems: [
    // pre：UI 布局 / 分发 → 处理上一 tick 的碰撞 → 重开
    defineSystem('pre', 'ui', (world) => {
      layoutUi(world, ROOT)
      const events: UiEvent[] = dispatchUi(world)
      world.blackboard.set(UI_EVENTS_KEY, events)
    }),
    combatSystem,
    resetSystem,
    // sim
    moveSystem,
    playerSystem,
    waveSystem,
    comboSystem,
    fxSystem,
    particleSystem(),
    audioSystem(),
    // post
    statsSystem,
  ],
  isOver: (world) => world.blackboard.get('gameOver') === true,
  setup(world) {
    const t = tuning(world)
    if (t.view.w !== ROOT.w || t.view.h !== ROOT.h) throw new Error(`tuning.view ${t.view.w}x${t.view.h} ≠ ROOT ${ROOT.w}x${ROOT.h}`)
    attachAudio(world, new SilentAudio(), { volume: { music: t.ui.musicVolume } })
    priv(world)
    for (const [k, v] of Object.entries(initialState(t, 0))) world.blackboard.set(k, v)
    world.blackboard.set('restarts', 0)
    world.blackboard.set('bestScore', 0)
    world.blackboard.set('bestWave', 0)
    // 资产：forge.yaml → 生成 → 探针 / 预算（neg assets gen 落盘的就是这份输出；页面从 assets/ 换入）
    const forge = runForge(world.data.get<ForgeSpec>('forge')!, { imageGens: generators, audioGens: audioGenerators, review: false })
    world.blackboard.set('_forge', forge)
    const pixels = new Map<string, PixelBuffer>()
    for (const img of forge.images) {
      if (img.frames > 1) sliceSheet(img.buf, img.w / img.frames, img.h).forEach((f, i) => pixels.set(img.key + '_' + i, f))
      else pixels.set(img.key, img.buf)
    }
    world.blackboard.set('_pixels', pixels)
    world.blackboard.set('forgeAssets', forge.images.length + forge.audio.length)
    world.blackboard.set('forgeIssues', forge.issues.length)
    // 地板（铺满 480×360：4×3 块 120×120）
    const fw = forge.images.find((i) => i.key === 'floor')?.w ?? t.floor.tile
    for (let fy = 0; fy < t.view.h; fy += fw) for (let fx = 0; fx < t.view.w; fx += fw) world.spawnFrom('floor', { Position: { x: fx + fw / 2, y: fy + fw / 2 } })
    // 玩家 + 粒子发射器
    world.spawnFrom('player', { Position: { x: t.player.x, y: t.player.y }, Visual: { rotation: t.aim.defaultAngle } })
    world.spawnFrom('fxKill')
    world.spawnFrom('fxHurt')
    // HUD（屏幕层）
    const hud = t.ui.hud
    const s = priv(world)
    const label = (k: string, y: number, text: string, color: number): void => {
      s.texts[k] = world.spawnFrom('label', { Position: { x: hud.x, y }, Visual: { key: 'label', z: 104, space: 'screen' }, Text: { text, size: hud.size, color, dx: 0, dy: 0 } })
    }
    label('score', hud.y, 'SCORE 0', hud.color)
    label('hp', hud.y + hud.lineH, `HP ${String(t.player.hp)}/${String(t.player.hp)}`, hud.color)
    label('wave', hud.y + hud.lineH * 2, 'WAVE 0   KILLS 0', hud.color)
    const bar = t.ui.comboBar
    label('combo', bar.y + bar.h / 2 + bar.gap, '', hud.accent)
    world.spawnFrom('comboBar', { Position: { x: bar.x + bar.w / 2, y: bar.y + bar.h / 2 }, UiRect: { interactive: false, ax: 0.5, ay: 0.5, ox: bar.x + bar.w / 2 - ROOT.w / 2, oy: bar.y + bar.h / 2 - ROOT.h / 2, w: bar.w, h: bar.h, disabled: false } })
    // 碰撞 → impacts（下一 tick 的 pre 阶段处理；公开键进哈希 / 快照）
    world.events.on(COLLISION_EVENT, (e) => {
      const pl = e.payload as CollisionPayload
      if (pl.phase !== 'begin') return
      const cur = (world.blackboard.get('impacts') as Impact[]) ?? []
      world.blackboard.set('impacts', [...cur, { a: pl.a, b: pl.b }])
    })
    requestBgm(world, 'theme')
  },
})

export const demo: DemoDef = {
  id: 'swarm-arena',
  title: 'Swarm Arena：竞技场射击',
  modules: [], // 游戏不认领引擎模块（那是 demo 的职责）
  components,
  scene,
  view,
  viewSize: { w: 480, h: 360 },
  background: 0x0b1020,
  bots,
  probes,
  guide: {
    shouldSee: [
      '暗色方格场地中央一架蓝色飞船，炮口跟随鼠标转动；左上 HUD：SCORE / HP / WAVE + 连击条',
      '敌人成簇从四条边缘外涌来：粉色虫子、橙色大甲虫（3 血）、紫色飞镖（快、按航向转向）',
      '飞船持续自动朝鼠标方向射击（黄色子弹），击杀处粒子爆炸、连击计数与倍率上涨',
      '受伤：飞船闪白 + 无敌闪烁 + 震屏；HP 归零 → 居中结算面板（分数 / 波次 / 击杀 / 最大连击 / 存活时间 / 最佳）+ RESTART 按钮',
    ],
    try: [
      { do: 'WASD / 方向键移动，鼠标在场内移动', expect: '飞船移动并朝鼠标开火；子弹打中敌人 → 爆炸粒子、SCORE 上涨、COMBO 增长（连击条随时间缩短，归零后连击清零）' },
      { do: '让敌人撞到自己', expect: 'HP −1、飞船闪白 + 短暂无敌闪烁 + 震屏；敌人自毁' },
      { do: '接到道具（绿十字 / 黄三点 / 青双箭头）', expect: '回血 +1 / 三向散射 10 s / 连发 10 s；道具 10 s 不吃会消失（最后 2 s 闪烁）' },
      { do: 'HP 归零后点 RESTART（或按空格 / Enter）', expect: '清场重开：分数 / 波次归零、HP 满、第一波 1 s 后到；结算面板显示上一局最佳' },
      { do: '点「运行 N 个 probe」', expect: '移动 / 射击 / 波次 / 击杀连击 / 死亡重开 / 道具 / 碰撞对 / 快照回滚 / 资产预算 / 压力负载 全 ✓' },
    ],
    notes: '平衡区间来自 neg simulate 报告（design/constraints.ts）：站桩 < 乱按 < 会躲 < 绕圈（44 / 49 / 66 / 83 s）；最终都会被淹没。neg stress 用 ?stress=5 放大敌人（封顶 480）/ 子弹（玩家无敌以撑满测量窗口）。',
  },
  // 平衡闭环标准参数：design/constraints.ts 的区间以 12 局 × 18000 tick 的报告为依据
  // metrics 白名单：约束用到的 + 几个读得懂的；计时簿记（fireTimer / nextWaveTick / invulnUntil…）不进报告（曾 180+ 列不可读，FRICTION.md #7）
  simulate: { ticks: 18_000, runs: 12, bots: ['random', 'dodge', 'kiter', 'camper'], metrics: ['score', 'wave', 'hits', 'maxCombo', 'pickups', 'gameOver', 'kills', 'hp', 'restarts'] },
  // 第 700 tick：第二波（660）刚涌进来 + 第一波残余 + 子弹 + 飞镖 → 41 个可见条目、1 个批次
  screenshot: { tick: 700, bot: 'kiter', seed: 1, budget: { maxBatches: 6, minVisible: 30 } },
  // T4 压力标准参数（neg stress）：?stress=5 → 每波敌人 ×5、波间隔 ÷5、在场敌人封顶 480（稳态）、子弹三向；玩家无敌撑满测量窗口。
  // 实测（2026-12-06，SwiftShader）：每帧成本 p50 3.2 / p95 14.6 / p99 17.7 ms（机器被占用时 6.4 / 14.7 / 20.4；> 17 ms 的帧 6–11 个 / 10 s，
  // 由 GC 尾部主导）· 1 批次 · 391–484 可见 · soak 30 s 场景树 +2…+98（前半段填池、后半段趋平）、内存 ≤ +0。
  // 帧节奏跟环境基线走（同一台机器上一天 16.7 ms、一天 33 ms），不当作证据。
  // 预算：p50 ≤ 8 ms 用引擎默认（严格）；p95 放到 34 ms（两帧）—— ×5 是刻意顶到封顶的负载，95 分位是 GC 尾部不是逻辑；
  // 场景树允许 +400（子弹 / 敌人 / 粒子都是池化的精灵）
  stress: { level: 5, seconds: 10, soak: 30, bot: 'kiter', budget: { maxWorkP95Ms: 34, maxNodeGrowth: 400 } },
}
