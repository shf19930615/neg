import {
  COLLISION_EVENT, CharacterController2D, CharacterState, MovingPlatform, Tag, TopDownController2D, Visual, defineScene, defineSystem, platformSystem, platformUnder,
  type CharacterControllerOptions, type CharacterStateData, type CollisionPayload, type MoveResult, type World,
} from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { findTagged, pushSample, round3, type TracePoint } from '../_shared/kit'
import { bots } from './bots'
import { probes } from './probes'
import { view } from './view'
import type { TuningData } from './content'

/**
 * 07-physics —— 平台跳跃：CharacterController2D 轴分离扫掠（不穿透）+ 土狼时间 + 跳跃缓冲 + 可变跳跃高度。
 * 积分顺序沿用 eg 的手感场景：设水平速度 → 跳跃意图 → 重力 → tryJump → move。
 * 平台游戏四件套：单向平台（Collider.oneWay：从下面顶穿、落回站住、↓+跳 穿下去）、移动平台（MovingPlatform + platformSystem：
 * 路径状态进哈希、自动带走乘坐者、起跳继承平台速度）、触发区（Collider.sensor：爬上矮墙顶部 = 检查点，只发事件不阻挡）。
 * 顶部有一个俯视圆点（TopDownController2D）在两根柱子间来回，撞到才反向。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

export const feelOptions = (t: TuningData): Partial<CharacterControllerOptions> => ({ width: t.feel.width, height: t.feel.height, coyoteTime: t.feel.coyoteTime, jumpBufferTime: t.feel.jumpBufferTime, jumpCutMultiplier: t.feel.jumpCutMultiplier, mask: 1 })

/** 第二块平台的顶面中心 y（角色站立时的中心） */
export const PLATFORM2_TOP = 200 - 8
export const STAND_Y = PLATFORM2_TOP - 15
/** 第一块单向平台的顶面中心 y（角色站立时的中心） */
export const ONEWAY_TOP = 96 - 4
export const ONEWAY_STAND_Y = ONEWAY_TOP - 15

export const scene = defineScene({
  name: 'physics',
  systems: [
    // 移动平台在 pre 阶段推进并带走乘坐者；角色控制器在 sim 阶段再相对新位置做自己的扫掠
    platformSystem(),
    defineSystem('sim', 'player', (world, dt) => {
      const t = tuning(world)
      const id = findTagged(world, 'player')
      const ctrl: CharacterController2D = controller(world, id, t)
      ctrl.setVelocity(world.input.axes.x * t.move, ctrl.velocity.y)
      if (world.input.pressed.a) ctrl.queueJump()
      if (world.input.released.a) ctrl.releaseJump()
      // ↓ + 跳 = 穿到单向平台下面（站在实心平台上时只是普通一跳）
      if (world.input.axes.y > 0.5 && world.input.pressed.a) ctrl.dropThrough()
      ctrl.setVelocity(ctrl.velocity.x, ctrl.velocity.y + t.gravity * dt)
      if (ctrl.velocity.y > t.maxFall) ctrl.setVelocity(ctrl.velocity.x, t.maxFall)
      const riding = platformUnder(world, id)
      if (ctrl.tryJump(t.jump) && riding) ctrl.setVelocity(ctrl.velocity.x + riding.vx, ctrl.velocity.y + riding.vy) // 起跳继承平台速度
      pushSample(world, id, traceOf(world)) // 移动前采样：起点 = 起跳前的落点
      const r: MoveResult = ctrl.move(ctrl.velocity.x * dt, ctrl.velocity.y * dt, dt)
      const st: CharacterStateData | undefined = world.get(id, CharacterState)
      world.blackboard.set('grounded', ctrl.grounded)
      world.blackboard.set('wall', ctrl.hittingWall)
      world.blackboard.set('coyote', round3(ctrl.coyoteTimeLeft))
      world.blackboard.set('buffer', round3(ctrl.jumpBufferTimeLeft))
      world.blackboard.set('drop', round3(ctrl.dropTimeLeft))
      world.blackboard.set('landedThisTick', r.collided)
      world.blackboard.set('px', round3(r.position.x))
      world.blackboard.set('py', round3(r.position.y))
      world.blackboard.set('mirrorGrounded', st?.grounded ?? null)
      // 乘坐信息：脚下平台的 id / 速度（HUD 看得见；probe 据此断言）
      const under = platformUnder(world, id)
      world.blackboard.set('riding', under ? under.id : -1)
      world.blackboard.set('rideVy', under ? round3(under.vy) : 0)
      const mp = world.get(findTagged(world, 'mover'), MovingPlatform)
      world.blackboard.set('moverDist', mp ? round3(mp.dist) : -1)
    }),
    defineSystem('sim', 'topdown', (world, dt) => {
      const t = tuning(world)
      const id = findTagged(world, 'topdown')
      const ctrl = topdownOf(world, id, t)
      const dir = (world.blackboard.get('_tdDir') as number | undefined) ?? 1
      const r = ctrl.move(dir * t.topdown.speed * dt, 0)
      world.blackboard.set('topdownHit', r.hittingWall)
      world.blackboard.set('topdownX', round3(r.position.x))
      if (r.hittingWall) {
        world.blackboard.set('_tdDir', -dir)
        world.blackboard.set('_tdHotUntil', world.tick + 10)
      }
      const tv = world.get(id, Visual)
      if (tv) tv.key = world.tick < Number(world.blackboard.get('_tdHotUntil') ?? -1) ? 'topdownHit' : 'topdown'
    }),
    // 金币上下浮动（纯表现：Visual.oy 由 tick 决定，确定性）
    defineSystem('sim', 'coinBob', (world) => {
      world.query(Tag, (id, tag) => {
        if (tag.value !== 'coin') return
        const v = world.get(id, Visual)
        if (v) v.oy = Math.round(Math.sin(world.tick / 15 + id) * 3)
      })
    }),
    defineSystem('cleanup', 'stats', (world) => {
      world.blackboard.set('traceLen', traceOf(world).length)
    }),
  ],
  isOver: (world) => (world.blackboard.get('coins') as number | undefined) === 3,
  setup(world) {
    const t = tuning(world)
    for (const p of t.platforms) world.spawnFrom('platform', { Position: { x: p.x, y: p.y }, Collider: { w: p.w, h: p.h } })
    for (const p of t.oneWays) world.spawnFrom('oneway', { Position: { x: p.x, y: p.y }, Collider: { w: p.w, h: p.h } })
    world.spawnFrom('mover', { Collider: { w: t.mover.w, h: t.mover.h }, MovingPlatform: { points: t.mover.points, speed: t.mover.speed, mode: 'pingpong', wait: t.mover.wait } })
    world.spawnFrom('zone', { Position: { x: t.zone.x, y: t.zone.y }, Collider: { w: t.zone.w, h: t.zone.h } })
    // 俯视圆点的两根柱子
    world.spawnFrom('platform', { Position: { x: 25, y: 60 }, Collider: { w: 30, h: 30 } })
    world.spawnFrom('platform', { Position: { x: 375, y: 60 }, Collider: { w: 30, h: 30 } })
    world.spawnFrom('player', { Position: { x: t.spawn.x, y: t.spawn.y } })
    world.spawnFrom('coin', { Position: { x: 110, y: 172 } })
    world.spawnFrom('coin', { Position: { x: 250, y: 122 } })
    world.spawnFrom('coin', { Position: { x: 370, y: 190 } })
    world.spawnFrom('topdown', { Position: { x: 100, y: 60 } })
    world.blackboard.set('coins', 0)
    world.blackboard.set('zoneBegins', 0)
    world.blackboard.set('riding', -1)
    world.blackboard.set('rideVy', 0)
    world.blackboard.set('drop', 0)
    world.blackboard.set('_tdDir', 1)
    world.events.on<CollisionPayload>(COLLISION_EVENT, (e) => {
      const p = e.payload
      const tagA = world.get(p.a, Tag)?.value
      const tagB = world.get(p.b, Tag)?.value
      const playerIn = tagA === 'player' || tagB === 'player'
      if (p.sensor) {
        // 触发区：只有进入（begin）算一次检查点；实体接触事件照旧走下面的金币逻辑
        if (p.phase === 'begin' && playerIn && (tagA === 'zone' || tagB === 'zone')) world.blackboard.set('zoneBegins', Number(world.blackboard.get('zoneBegins')) + 1)
        return
      }
      if (p.phase === 'begin' && playerIn && (tagA === 'coin' || tagB === 'coin')) {
        world.despawn(tagA === 'coin' ? p.a : p.b)
        world.blackboard.set('coins', ((world.blackboard.get('coins') as number | undefined) ?? 0) + 1)
      }
    })
  },
})

// ── 控制器 / 轨迹句柄（私有键：对象不进哈希）──
const CTRL = '_ctrl'
const TD = '_td'
const TRACE = '_trace'

export function controller(world: World, id: number, t: TuningData): CharacterController2D {
  let c = world.blackboard.get(CTRL) as CharacterController2D | undefined
  if (!c || c.entityId !== id) {
    c = new CharacterController2D(world, id, feelOptions(t))
    world.blackboard.set(CTRL, c)
  }
  return c
}

export function topdownOf(world: World, id: number, t: TuningData): TopDownController2D {
  let c = world.blackboard.get(TD) as TopDownController2D | undefined
  if (!c || c.entityId !== id) {
    c = new TopDownController2D(world, id, { radius: t.topdown.radius, skin: 0.01, mask: 1 })
    world.blackboard.set(TD, c)
  }
  return c
}

export function traceOf(world: World): TracePoint[] {
  let tr = world.blackboard.get(TRACE) as TracePoint[] | undefined
  if (!tr) {
    tr = []
    world.blackboard.set(TRACE, tr)
  }
  return tr
}

export const demo: DemoDef = {
  id: '07-physics',
  title: 'Physics：CharacterController2D 扫掠 / 土狼时间 / 跳跃缓冲 / 可变跳 / 单向·移动平台 / 触发区',
  modules: ['physics'],
  components: [CharacterState, MovingPlatform],
  scene,
  view,
  viewSize: { w: 400, h: 300 },
  background: 0x0f1115,
  bots,
  probes,
  // 平衡闭环标准参数：design/constraints.ts 的区间以 runs 5 × 600 tick 的报告为依据
  // 页面验收指南（壳渲染"应看到 / 试一试"，功能验收一键跑 probes）
  guide: {
    shouldSee: [
      '平台关卡：地面、平台、右侧矮墙',
      '两块青色薄板 = 单向平台（平台 2 / 平台 3 上方），一块紫色来回升降的板 = 移动平台（两块平台之间）',
      '右上角半透明青色方块 = 触发区（矮墙顶部）：爬上去 HUD zone begins +1',
      '黄色玩家方块（←→ 移动、空格跳）',
      '三枚金色金币上下浮动：平台 2 上方、平台 3 上方、矮墙右侧',
      '顶部粉色圆点 = 另一种控制器（俯视：无重力、按向量走、撞墙报告 hittingWall），在两块灰方块之间来回，撞到闪白',
      'HUD：peak（跳跃高度）/ coyote / buffer / drop / px py / riding / mover dist / zone begins / coins / topdown hit',
    ],
    try: [
      {
        do: '在平台 2 上朝上跳（穿过青色薄板）',
        expect: '从下面顶穿过去，落回时站在薄板上（HUD py ≈ 77）',
      },
      {
        do: '站在青色薄板上按 ↓ + 空格',
        expect: '穿下去落回平台 2（HUD drop > 0 一小段时间）',
      },
      {
        do: '跳上紫色移动平台站着不动',
        expect: '被带着上下走，HUD riding 是它的 id、riding vy ≈ ±50；在它上升时起跳会跳得更高（继承平台速度）',
      },
      {
        do: '跳到右侧矮墙顶上',
        expect: '进入半透明触发区：HUD zone begins +1，人不被挡',
      },
      {
        do: '跳起碰到金币',
        expect: '金币消失，HUD coins +1；集满 3 枚场景结束',
      },
      {
        do: '看顶部粉色圆点',
        expect: '在两块灰方块之间来回，撞到的一瞬闪白，HUD topdown hit 为 true',
      },
      {
        do: '长按空格',
        expect: '满跳高度 100–115 px',
      },
      {
        do: '轻点空格',
        expect: '矮跳 < 80 px',
      },
      {
        do: '走出平台后 0.1 s 内按跳',
        expect: '仍能起跳（土狼时间）',
      },
      {
        do: '落地前 0.12 s 内按跳',
        expect: '落地瞬间起跳（缓冲）',
      },
      {
        do: '向右顶到矮墙',
        expect: '不穿透',
      },
    ],
  },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 150, seed: 1, bot: 'jumper' },
}
