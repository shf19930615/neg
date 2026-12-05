import {
  COLLISION_EVENT, Animator, Camera, Emitter, Position, SilentAudio, Tag, Text, UiRect, Visual,
  animationSystem, audioSystem, attachAudio, buttonApply, clamp, defineScene, defineSystem, layoutRect, particlesOf, particleSystem, requestBgm, requestSfx, setVolume,
  sliderValueAt, uiEvents, uiSystem,
  type ButtonState, type CollisionPayload, type ComponentDefBase, type EntityId, type SliderState, type System, type World,
} from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { bots } from './bots'
import { probes } from './probes'
import { view } from './view'
import type { EnemyKind, TuningData } from './content'

/**
 * 99-showcase —— 太空射击：全部模块集成（world / input / ui / collision / spatial / camera / animation / particles / render / audio / assets / content；tween 在壳里驱动震屏）。
 * 玩家（WASD/方向键移动，Space/A 开火）抵抗一波波下落的敌人（grunt / tank / dart），接道具（回血 / 连发 / 三连）。
 * 伤害 / 击杀在碰撞求解后的下一 tick 处理（`impacts` 是公开键 → 进哈希、进快照）；闪白 / 变焦是 tick 的纯函数 → restore 后可精确复现。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

export const ROOT = { x: 0, y: 0, w: 400, h: 300 }

interface Impact {
  a: EntityId
  b: EntityId
}

interface Widgets {
  button: ButtonState
  slider: SliderState
}

interface PrivateState {
  wobble: Map<EntityId, number>
  enemyKind: Map<EntityId, EnemyKind>
  enemyHp: Map<EntityId, number>
  widgets: Widgets
}

function priv(world: World): PrivateState {
  let s = world.blackboard.get('_showcase') as PrivateState | undefined
  if (!s) {
    const t = tuning(world)
    world.blackboard.set('_showcase', (s = { wobble: new Map(), enemyKind: new Map(), enemyHp: new Map(), widgets: { button: { pressed: false }, slider: { min: t.ui.slider.min, max: t.ui.slider.max, value: t.ui.slider.value, dragging: false } } }))
  }
  return s
}

function tagOf(world: World, id: EntityId): string {
  return world.get(id, Tag)?.value ?? ''
}

/** 请求音效并记事件：probe 可断言 播放 + 丢弃 = sfx 事件数 */
function sfx(world: World, key: string): void {
  requestSfx(world, key)
  world.events.emit('sfx', { key })
}

function bump(world: World, key: string, by = 1): void {
  world.blackboard.set(key, Number(world.blackboard.get(key) ?? 0) + by)
}

function tag(world: World, value: string): EntityId {
  let id: EntityId = -1
  world.query(Tag, (eid, t) => {
    if (id < 0 && t.value === value) id = eid
  })
  return id
}

// ── 系统 ───────────────────────────────────────────────────────────────────────

/** 玩家输入：移动 / 开火；UI：重开按钮、音量滑杆 */
const inputSystem: System = defineSystem('sim', 'showcaseInput', (world, dt) => {
  const t = tuning(world)
  const pid = tag(world, 'player')
  if (pid < 0) return
  const p = world.get(pid, Position)!
  p.x = clamp(p.x + world.input.axes.x * t.player.speed * dt, 14, t.view.w - 14)
  p.y = clamp(p.y + world.input.axes.y * t.player.speed * dt, t.view.h / 2, t.view.h - 14)
  // 开火（按住 = 连发，受冷却 / 连发道具 / 三连道具影响）
  const over = world.blackboard.get('gameOver') === true
  if (!over && world.input.buttons.a && world.tick >= Number(world.blackboard.get('fireTimer'))) {
    const rapid = world.tick < Number(world.blackboard.get('rapidUntil'))
    const spread = world.tick < Number(world.blackboard.get('spreadUntil'))
    const cooldown = rapid ? Math.max(2, Math.floor(t.player.fireCooldown / 2)) : t.player.fireCooldown
    world.blackboard.set('fireTimer', world.tick + cooldown)
    for (const vx of spread ? [-t.bullet.spreadVx, 0, t.bullet.spreadVx] : [0]) {
      const id = world.spawnFrom('bullet', { Position: { x: p.x + vx * 0.02, y: p.y - 12 } })
      world.blackboard.set(`_vx_${id}`, vx)
    }
    world.blackboard.set('shots', Number(world.blackboard.get('shots')) + (spread ? 3 : 1))
    sfx(world, 'shoot')
  }
  // UI 事件
  const ws = priv(world).widgets
  for (const ev of uiEvents(world)) {
    const tg = tagOf(world, ev.id)
    if (tg === 'restart') {
      buttonApply(ws.button, ev.type === 'down' ? 'down' : 'up', world.get(ev.id, UiRect)!.disabled)
      if (ev.type === 'tap') {
        bump(world, 'restarts')
        world.blackboard.set('restartRequested', true)
      }
    } else if (tg === 'volume' && ev.type !== 'tap') {
      ws.slider.value = sliderValueAt(ws.slider, layoutRect(ROOT, world.get(ev.id, UiRect)!), ev.x)
      setVolume(world, 'music', ws.slider.value)
    }
  }
  const sliderId = tag(world, 'volume')
  const track = sliderId >= 0 ? world.get(sliderId, UiRect) : undefined
  const captured = world.input.pointers.find((q) => q.down && q.blockedBy === sliderId)
  ws.slider.dragging = captured !== undefined
  if (captured && track) {
    ws.slider.value = sliderValueAt(ws.slider, layoutRect(ROOT, track), captured.x)
    setVolume(world, 'music', ws.slider.value)
  }
})

/** 波次与道具（随机只经 rng 流 spawns） */
const spawnSystem: System = defineSystem('sim', 'spawn', (world) => {
  const t = tuning(world)
  const s = priv(world)
  if (world.blackboard.get('gameOver') === true) return
  const rng = world.rng.stream('spawns')
  if (world.tick >= Number(world.blackboard.get('nextWaveTick'))) {
    const wave = Number(world.blackboard.get('wave')) + 1
    world.blackboard.set('wave', wave)
    world.blackboard.set('nextWaveTick', world.tick + t.waves.every)
    let alive = 0
    world.query(Tag, (_id, tg) => {
      if (tg.value === 'enemy') alive++
    })
    const count = Math.min(t.waves.sizeBase + wave * t.waves.sizePerWave, t.waves.maxEnemies - alive)
    const defs = t.enemies
    for (let i = 0; i < count; i++) {
      const weights: Array<[EnemyKind, number]> = [
        ['grunt', defs.grunt.weight],
        ['tank', defs.tank.weight * (1 + wave / 5)],
        ['dart', defs.dart.weight * (1 + wave / 3)],
      ]
      let r = rng.next() * weights.reduce((a, w) => a + w[1], 0)
      let kind: EnemyKind = 'grunt'
      for (const [k, w] of weights) {
        r -= w
        if (r <= 0) {
          kind = k
          break
        }
      }
      const id = world.spawnFrom(kind, { Position: { x: rng.range(16, t.view.w - 16), y: -12 - i * 16 }, Animator: { clip: 'spawn' } })
      world.blackboard.set(`_speed_${id}`, defs[kind].speed + wave * t.waves.speedPerWave)
      s.wobble.set(id, rng.range(0, Math.PI * 2))
      s.enemyKind.set(id, kind)
      s.enemyHp.set(id, defs[kind].hp)
    }
    world.events.emit('wave', { wave, count })
  }
  if (world.tick >= Number(world.blackboard.get('nextPowerupTick'))) {
    world.blackboard.set('nextPowerupTick', world.tick + t.powerups.every)
    const n = Number(world.blackboard.get('powerupsSpawned'))
    const kind = (['heal', 'rapid', 'spread'] as const)[n % 3]!
    world.spawnFrom('powerup', {
      Position: { x: rng.range(20, t.view.w - 20), y: -10 },
      Visual: { key: kind === 'heal' ? 'powerHeal' : kind === 'rapid' ? 'powerRapid' : 'powerSpread' },
    })
    bump(world, 'powerupsSpawned')
  }
})

/** 运动：子弹 / 敌人 / 道具 + 出界销毁（先收集，循环外 despawn） */
const moveSystem: System = defineSystem('sim', 'move', (world, dt) => {
  const t = tuning(world)
  const s = priv(world)
  const dead: EntityId[] = []
  const playerId = tag(world, 'player')
  const playerX = playerId >= 0 ? world.get(playerId, Position)!.x : -1
  world.query(Tag, (id, tg) => {
    const p = world.get(id, Position)
    if (!p) return
    if (tg.value === 'bullet') {
      p.x += Number(world.blackboard.get(`_vx_${id}`) ?? 0) * dt
      p.y -= t.bullet.speed * dt
      if (p.y < -12) dead.push(id)
    } else if (tg.value === 'enemy') {
      const def = t.enemies[s.enemyKind.get(id) ?? 'grunt']
      const px = playerX
      const steer = def.homing > 0 && px >= 0 ? clamp((px - p.x) * def.homing, -70, 70) : 0
      p.x = clamp(p.x + (Math.cos(world.tick / 20 + (s.wobble.get(id) ?? 0)) * def.wobble + steer) * dt, 10, t.view.w - 10)
      p.y += Number(world.blackboard.get(`_speed_${id}`) ?? def.speed) * dt
      if (p.y > t.view.h + 20) {
        dead.push(id)
        bump(world, 'escaped')
      }
    } else if (tg.value === 'powerup' && p.y > t.view.h + 20) dead.push(id)
    else if (tg.value === 'powerup') p.y += t.powerups.speed * dt
  })
  for (const id of dead) {
    s.wobble.delete(id)
    s.enemyKind.delete(id)
    s.enemyHp.delete(id)
    world.despawn(id)
  }
})

/** 碰撞求解后的下一 tick：处理 impacts（公开键，进哈希 / 快照） */
const combatSystem: System = defineSystem('pre', 'combat', (world) => {
  const t = tuning(world)
  const s = priv(world)
  const impacts = (world.blackboard.get('impacts') as Impact[]) ?? []
  world.blackboard.set('impacts', [])
  const fxId = tag(world, 'fx')
  for (const { a, b } of impacts) {
    const byTag = (want: string): EntityId => (tagOf(world, a) === want ? a : tagOf(world, b) === want ? b : -1)
    const enemy = byTag('enemy')
    const player = byTag('player')
    // 子弹 × 敌人
    const bullet = byTag('bullet')
    if (bullet >= 0 && enemy >= 0) {
      const hp = (s.enemyHp.get(enemy) ?? 1) - 1
      world.despawn(bullet)
      bump(world, 'bulletHits')
      if (hp <= 0) {
        const kind = s.enemyKind.get(enemy) ?? 'grunt'
        const ep = world.get(enemy, Position)!
        world.blackboard.set('score', Number(world.blackboard.get('score')) + t.enemies[kind].score)
        bump(world, 'kills')
        world.blackboard.set('zoomUntil', world.tick + t.fx.zoomTicks)
        bump(world, 'shakeSeq')
        if (fxId >= 0) {
          world.get(fxId, Position)!.x = ep.x
          world.get(fxId, Position)!.y = ep.y
          particlesOf(world).find((e) => e.id === fxId)?.sim.emit(ep.x, ep.y, kind === 'tank' ? 40 : 24, world.rng.stream('particles'))
        }
        world.despawn(enemy)
        sfx(world, 'explode')
      } else {
        s.enemyHp.set(enemy, hp)
        sfx(world, 'hit')
      }
      continue
    }
    // 玩家 × 敌人：敌人撞毁，玩家掉血（无敌期内不掉）
    if (player >= 0 && enemy >= 0) {
      world.despawn(enemy)
      if (world.tick >= Number(world.blackboard.get('invulnUntil')) && world.blackboard.get('gameOver') !== true) {
        const hp = Number(world.blackboard.get('hp')) - 1
        world.blackboard.set('hp', hp)
        bump(world, 'hits')
        world.blackboard.set('invulnUntil', world.tick + t.player.invulnTicks)
        world.blackboard.set('flashUntil', world.tick + t.fx.flashTicks)
        bump(world, 'shakeSeq')
        sfx(world, 'hit')
        if (hp <= 0) {
          world.blackboard.set('gameOver', true)
          world.blackboard.set('overTick', world.tick)
          sfx(world, 'gameover')
          requestBgm(world, null)
        }
      }
      continue
    }
    // 玩家 × 道具（种类用 Visual.key 表达）
    const power = byTag('powerup')
    if (player >= 0 && power >= 0 && power !== fxId) {
      const key = world.get(power, Visual)!.key
      world.despawn(power)
      bump(world, 'powerups')
      if (key === 'powerHeal') world.blackboard.set('hp', Math.min(t.player.hp, Number(world.blackboard.get('hp')) + 1))
      else if (key === 'powerRapid') world.blackboard.set('rapidUntil', world.tick + t.bullet.rapidTicks)
      else world.blackboard.set('spreadUntil', world.tick + t.bullet.spreadTicks)
      sfx(world, 'powerup')
    }
  }
})

/** 表现镜像（全部是哈希状态的纯函数）：闪白、入场放大、引擎脉冲、无敌闪烁、变焦、HUD 文本、按钮 / 滑杆 */
const fxSystem: System = defineSystem('sim', 'fx', (world) => {
  const t = tuning(world)
  const pid = tag(world, 'player')
  const flash = world.tick < Number(world.blackboard.get('flashUntil'))
  const invuln = world.tick < Number(world.blackboard.get('invulnUntil'))
  if (pid >= 0) {
    const v = world.get(pid, Visual)!
    const a = world.get(pid, Animator)!
    v.key = flash ? 'shipFlash' : 'ship'
    v.scale = 1 + 0.06 * (a.frame / 3) - (invuln && !flash && Math.floor(world.tick / 4) % 2 === 0 ? 0.25 : 0)
  }
  world.query(Tag, (id, tg) => {
    if (tg.value !== 'enemy') return
    const a = world.get(id, Animator)
    const v = world.get(id, Visual)
    if (a && v) v.scale = 0.4 + 0.6 * Math.min(1, a.frame / 5)
  })
  const cam = world.get(tag(world, 'camera'), Camera)
  if (cam) cam.zoom = 1 + t.fx.zoomAmount * Math.max(0, (Number(world.blackboard.get('zoomUntil')) - world.tick) / t.fx.zoomTicks)
  const texts = world.blackboard.get('_texts') as Record<string, EntityId>
  const set = (k: string, text: string): void => {
    const td = world.get(texts[k]!, Text)
    if (td && td.text !== text) td.text = text
  }
  set('score', `score ${String(world.blackboard.get('score'))}`)
  set('hp', `hp ${String(world.blackboard.get('hp'))}/${t.player.hp}`)
  set('wave', `wave ${String(world.blackboard.get('wave'))}  kills ${String(world.blackboard.get('kills'))}`)
  set('banner', world.blackboard.get('gameOver') === true ? 'GAME OVER' : '')
  const bv = world.get(tag(world, 'restart'), Visual)
  if (bv) bv.key = priv(world).widgets.button.pressed ? 'buttonDown' : 'button'
  const sliderId = tag(world, 'volume')
  const fillId = tag(world, 'fill')
  const track = sliderId >= 0 ? world.get(sliderId, UiRect) : undefined
  if (track && fillId >= 0) {
    const tr = layoutRect(ROOT, track)
    const k = (priv(world).widgets.slider.value - t.ui.slider.min) / (t.ui.slider.max - t.ui.slider.min)
    const fill = world.get(fillId, UiRect)!
    fill.w = Math.max(1, tr.w * k)
    const fp = world.get(fillId, Position)!
    fp.x = tr.x + fill.w / 2
    fp.y = tr.y + tr.h / 2
  }
})

export const scene = defineScene({
  name: 'showcase',
  systems: [uiSystem(ROOT), combatSystem, animationSystem(), particleSystem(), inputSystem, spawnSystem, moveSystem, fxSystem, audioSystem()],
  isOver: (world) => world.blackboard.get('gameOver') === true,
  setup(world) {
    const t = tuning(world)
    attachAudio(world, new SilentAudio(), { volume: { music: t.ui.slider.value } })
    priv(world)
    const initial: Record<string, number | boolean | Impact[]> = {
      score: 0, hp: t.player.hp, maxHp: t.player.hp, wave: 0, hits: 0, kills: 0, shots: 0, bulletHits: 0, powerups: 0, powerupsSpawned: 0, escaped: 0, restarts: 0, shakeSeq: 0,
      fireTimer: 0, nextWaveTick: 60, nextPowerupTick: t.powerups.every, invulnUntil: 0, flashUntil: 0, zoomUntil: 0, rapidUntil: 0, spreadUntil: 0, overTick: -1,
      gameOver: false, restartRequested: false, impacts: [],
    }
    for (const [k, v] of Object.entries(initial)) world.blackboard.set(k, v)
    world.spawnFrom('player', { Position: { x: t.player.x, y: t.player.y } })
    world.spawnFrom('camera')
    world.spawnFrom('fx')
    const ui = t.ui
    // UiRect 的布局 = root 的 (ax, ay) 锚点 + (ox, oy)；这里统一用中心锚点，偏移 = 控件中心 - root 中心
    const at = (r: { x: number; y: number; w: number; h: number }): { ox: number; oy: number } => ({ ox: r.x + r.w / 2 - ROOT.w / 2, oy: r.y + r.h / 2 - ROOT.h / 2 })
    world.spawnFrom('panel', { Position: { x: ui.panel.x + ui.panel.w / 2, y: ui.panel.y + ui.panel.h / 2 }, UiRect: { ...at(ui.panel), w: ui.panel.w, h: ui.panel.h } })
    world.spawnFrom('button', { Position: { x: ui.button.x + ui.button.w / 2, y: ui.button.y + ui.button.h / 2 }, UiRect: { ...at(ui.button), w: ui.button.w, h: ui.button.h } })
    world.spawnFrom('slider', { Position: { x: ui.slider.x + ui.slider.w / 2, y: ui.slider.y + ui.slider.h / 2 }, UiRect: { ...at(ui.slider), w: ui.slider.w, h: ui.slider.h } })
    world.spawnFrom('fill', { Position: { x: ui.slider.x + 1, y: ui.slider.y + ui.slider.h / 2 }, UiRect: { ...at(ui.slider), h: ui.slider.h - 2 } })
    const texts: Record<string, EntityId> = {}
    const label = (k: string, x: number, y: number, text: string, size: number, color: number, key = 'label'): void => {
      texts[k] = world.spawnFrom('label', { Position: { x, y }, Visual: { key, z: 104, space: 'screen' }, Text: { text, size, color, dx: 0, dy: 0 } })
    }
    label('score', ui.panel.x + 6, ui.panel.y + 10, 'score', 10, 0xcbd5e1)
    label('hp', ui.panel.x + 6, ui.panel.y + 22, 'hp', 10, 0xcbd5e1)
    label('wave', ui.panel.x + 6, ui.panel.y + 34, 'wave', 10, 0xcbd5e1)
    label('restart', ui.button.x + 4, ui.button.y + 4, 'reset', 9, 0xcbd5e1)
    label('vol', ui.slider.x + 2, ui.slider.y - 10, 'music', 8, 0x94a3b8)
    label('banner', t.view.w / 2, t.view.h / 2, '', 22, 0xfbbf24, 'banner')
    world.blackboard.set('_texts', texts)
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

export const components: ComponentDefBase[] = [Animator, Emitter, Camera] // Text / UiRect 是内置组件

export const demo: DemoDef = {
  id: '99-showcase',
  title: 'Showcase：太空射击 —— 全部模块集成 + 设计约束',
  // 集成 demo 不认领模块覆盖（每个模块的 API 由各自的 NN- demo 负责）；它的验收是 probes + simulate + validate
  modules: [],
  components,
  scene,
  view,
  viewSize: { w: 400, h: 300 },
  background: 0x05070d,
  bots,
  probes,
  // constraints 不在这里 import：loadProject 按约定从 design/constraints.ts 读取（它依赖 core-api，不能进浏览器包）
  // 页面验收指南（壳渲染"应看到 / 试一试"，功能验收一键跑 probes）
  guide: {
    shouldSee: ['左上 HUD 面板：分数 / hp / 波次 + reset 按钮 + music 滑杆', '敌人三种：粉 grunt、橙 tank（大）、紫 dart（会横向追踪）', '道具：绿回血 / 黄连发 / 蓝三连，随机位置下落', '引擎尾迹、爆炸粒子、击杀变焦'],
    try: [
      {
        do: 'WASD / 方向键 + 按住 Space',
        expect: '移动 + 连发；击杀加分、粒子爆炸、轻微变焦',
      },
      {
        do: '被敌人撞到',
        expect: '闪白 + 震屏 + hp −1，短暂无敌闪烁',
      },
      {
        do: '接到道具',
        expect: '回血 / 射速翻倍 / 三连，各持续 10 s',
      },
      {
        do: 'hp 归零',
        expect: 'GAME OVER 横幅、bgm 停；点 reset 重开',
      },
      {
        do: '拖 music 滑杆',
        expect: 'music 音量变化（听感）',
      },
    ],
    notes: '平衡区间来自 20 局 simulate：乱按中位存活 59 s，会躲 154 s，最终都会被淹没（design/constraints.ts）。',
  },
  simulate: { ticks: 18_000, runs: 20, bots: ['random', 'dodge', 'camper'] }, // 约束区间以它为依据
  screenshot: { tick: 300, bot: 'dodge', seed: 1, budget: { maxBatches: 6, minVisible: 15 } },
}
