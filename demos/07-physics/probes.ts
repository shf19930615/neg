import {
  DEFAULT_CHARACTER_OPTIONS, MovingPlatform, Position, advancePlatforms, defineProbe,
  type CharacterController2D, type CharacterControllerOptions, type CharacterStateData, type MoveResult, type MovingPlatformData, type PlatformInfo, type Probe, type World,
} from '@neg/engine'
import { Tag, platformUnder } from '@neg/engine'
import { countRises, findTagged, peakHeight, type TracePoint } from '../_shared/kit'
import { ONEWAY_STAND_Y, STAND_Y, controller, traceOf, tuning } from './demo'

interface S {
  trace: TracePoint[]
}

/** 把玩家放到第二块平台上站着（土狼场景用），或保持默认出生点 */
const setup = (world: World): S => ({ trace: traceOf(world) })
const setupOnPlatform2 = (world: World): S => {
  const ctrl = controller(world, findTagged(world, 'player'), tuning(world))
  ctrl.setPosition(100, STAND_Y)
  ctrl.setVelocity(0, 0)
  world.get(findTagged(world, 'player'), Position)!.y = STAND_Y
  world.get(findTagged(world, 'player'), Position)!.x = 100
  return { trace: traceOf(world) }
}

const from = (tr: TracePoint[], f: number): TracePoint[] => tr.filter((p) => p.f >= f)

/** 把玩家放到指定位置站着（速度清零）。y 可以给函数：demo.ts 的常量在模块加载时还没初始化（循环导入） */
const setupAt =
  (x: number, y: number | (() => number)): ((world: World) => S) =>
  (world) => {
    const ctrl = controller(world, findTagged(world, 'player'), tuning(world))
    ctrl.setPosition(x, typeof y === 'function' ? y() : y)
    ctrl.setVelocity(0, 0)
    return { trace: traceOf(world) }
  }

/** 走一步让移动平台就位，再把玩家放到它的顶面上（脚离顶面 0.5）：返回两者之后的 y 基准 */
const standOnMover = (w: World): { ctrl: CharacterController2D; mover: number; y0: number; my0: number } => {
  w.step()
  const mover = findTagged(w, 'mover')
  const mp = w.get(mover, Position)!
  const ctrl = controller(w, findTagged(w, 'player'), tuning(w))
  ctrl.setPosition(mp.x, mp.y - 4 - 15 - 0.5)
  ctrl.setVelocity(0, 0)
  w.step()
  return { ctrl, mover, y0: ctrl.position.y, my0: mp.y }
}

const placePlayer = (w: World, x: number, y: number): void => {
  const ctrl = controller(w, findTagged(w, 'player'), tuning(w))
  ctrl.setPosition(x, y)
  ctrl.setVelocity(0, 0)
}

/** eg 手感四件套 + 不穿透 + 落地 + 状态镜像 + 默认值 */
export const probes: Probe<S>[] = [
  defineProbe({
    id: 'jump_height',
    ticks: 100,
    inputs: [{ f: 41, type: 'key', button: 'a', phase: 'down' }],
    setup,
    expect: (s, t) => {
      const tr = from(s.trace, 41)
      t.between(peakHeight(tr), 100, 115, '满跳高度 h = v²/2g ≈ 106.8 ∈ [100,115]')
      t.eq(countRises(tr), 1, '只起跳一次')
      t.truthy(t.world.blackboard.get('grounded'), '落地后 grounded')
      t.noErrors()
    },
  }),
  defineProbe({
    id: 'variable_jump_height',
    ticks: 100,
    inputs: [
      { f: 41, type: 'key', button: 'a', phase: 'down' },
      { f: 44, type: 'key', button: 'a', phase: 'up' },
    ],
    setup,
    expect: (s, t) => {
      const h = peakHeight(from(s.trace, 41))
      t.gt(h, 20, '短按仍有高度 > 20')
      t.lt(h, 80, '短按高度显著低于满跳 < 80')
    },
  }),
  defineProbe({
    id: 'coyote_time',
    ticks: 60,
    inputs: [
      { f: 1, type: 'key', button: 'right', phase: 'down' },
      { f: 20, type: 'key', button: 'right', phase: 'up' },
      { f: 19, type: 'key', button: 'a', phase: 'down' },
      { f: 21, type: 'key', button: 'a', phase: 'up' },
    ],
    setup: setupOnPlatform2,
    expect: (s, t) => {
      const w = t.world
      const ctrl = controller(w, findTagged(w, 'player'), tuning(w))
      const tr = s.trace
      const riseIdx = tr.findIndex((p, i) => p.vy < -1 && (i === 0 || tr[i - 1]!.vy >= -1))
      t.gte(riseIdx, 0, '有一次起跳')
      if (riseIdx > 0) {
        t.gt(tr[riseIdx - 1]!.x, 160, '起跳前一刻已走出平台（平台右缘 150 + 半宽 10）')
        t.gt(tr[riseIdx - 1]!.y, STAND_Y, '起跳前一刻已离开平台顶面（下落中）')
      }
      t.gte(tr[riseIdx ? riseIdx - 1 : 0]!.vy, 0, '起跳前不是上升状态')
      t.lt(tr[riseIdx + 1]!.y, tr[riseIdx]!.y, '起跳后开始上升')
      void ctrl
      t.eq(countRises(tr), 1, '只跳一次')
    },
  }),
  defineProbe({
    id: 'jump_buffer',
    ticks: 130,
    inputs: [
      { f: 41, type: 'key', button: 'a', phase: 'down' },
      { f: 50, type: 'key', button: 'a', phase: 'up' },
      { f: 76, type: 'key', button: 'a', phase: 'down' },
      { f: 95, type: 'key', button: 'a', phase: 'up' },
    ],
    setup,
    expect: (s, t) => {
      const tr = from(s.trace, 41)
      t.eq(countRises(tr), 2, '两次起跳（首跳 + 缓冲跳）')
      const rises = tr.map((p, i) => (p.vy < -1 && (i === 0 || tr[i - 1]!.vy >= -1) ? i : -1)).filter((i) => i >= 0)
      const second = rises[1]
      if (second !== undefined) t.truthy(tr[second - 1]!.vy >= 0, '第二次起跳前一刻正在下落 → 缓冲生效')
      t.truthy(t.world.blackboard.get('buffer') !== undefined, 'HUD buffer')
    },
  }),
  defineProbe({
    id: 'no_tunneling',
    ticks: 150,
    inputs: [{ f: 1, type: 'key', button: 'right', phase: 'down' }],
    setup,
    expect: (_s, t) => {
      const x = Number(t.world.blackboard.get('px'))
      t.lt(x, 370, '停在右侧矮墙前（墙面 380 − 半宽 10）')
      t.gt(x, 340, '确实跑到了墙边')
      t.eq(t.world.blackboard.get('wall'), true, 'hittingWall')
      t.truthy(t.world.get(findTagged(t.world, 'topdown'), Position)!.x > 30, '俯视圆点在柱子间运动')
    },
  }),
  defineProbe({
    id: 'falls_to_ground',
    ticks: 80,
    setup,
    expect: (s, t) => {
      const tr = from(s.trace, 50)
      t.eq(t.world.blackboard.get('grounded'), true, 'grounded')
      t.near(Number(t.world.blackboard.get('py')), 245, 1, '站在地面顶面 − 半高 = 245')
      const ys = tr.map((p) => p.y)
      t.lt(Math.max(...ys) - Math.min(...ys), 0.5, '最后 30 tick y 几乎不变')
      t.eq(t.world.blackboard.get('mirrorGrounded'), true, 'CharacterState.grounded 镜像')
      t.lt(Number(t.world.blackboard.get('coyote')) + 1e-9, 0.11, '土狼计时器在地面上保持 0.1')
    },
  }),
  defineProbe({
    id: 'controller_api',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const opts: CharacterControllerOptions = { ...DEFAULT_CHARACTER_OPTIONS }
      t.eq([opts.width, opts.height, opts.coyoteTime, opts.jumpBufferTime, opts.jumpCutMultiplier, opts.skin], [20, 30, 0.1, 0.1, 0.45, 0.01], 'DEFAULT_CHARACTER_OPTIONS')
      const w = t.world
      const ctrl = controller(w, findTagged(w, 'player'), tuning(w))
      const st: CharacterStateData | undefined = w.get(findTagged(w, 'player'), { name: 'CharacterState' } as never)
      t.eq(st?.grounded, false, 'CharacterStateData 初始 grounded=false（还没落地）')
      ctrl.setPosition(200, 245)
      const r: MoveResult = ctrl.move(0, 10, 1 / 60)
      t.eq([Math.round(r.position.x), r.grounded, r.hittingWall, r.hittingCeiling], [200, true, false, false], 'MoveResult：在地面上向下移动被地面挡住')
      t.eq(ctrl.jumpBufferTimeLeft, 0, '初始无缓冲')
      ctrl.queueJump()
      t.eq(ctrl.hasQueuedJump, true, 'queueJump → hasQueuedJump')
      t.gt(ctrl.jumpBufferTimeLeft, 0, 'jumpBufferTimeLeft > 0')
      t.eq(ctrl.tryJump(620), true, '落地状态下 tryJump 成功')
      t.lt(ctrl.velocity.y, 0, '起跳后 vy < 0')
      ctrl.releaseJump()
      t.gt(ctrl.velocity.y, -620, 'releaseJump 削减上升速度（可变跳）')
      t.eq(ctrl.inCoyoteWindow, false, '起跳后不在土狼窗口')
      ctrl.setVelocity(0, 0)
      t.eq(ctrl.velocity.y, 0, 'setVelocity')
      t.eq(t.world.blackboard.get('topdownHit'), false, '俯视圆点此 tick 未撞柱')
    },
  }),

  // 金币真的能吃：把玩家放到第一枚金币上 → 碰撞 begin → despawn + coins +1（曾因玩家没有 Collider 永远配不上对）
  defineProbe({
    id: 'coin_pickup',
    ticks: 2,
    setup,
    expect: (_s, t) => {
      const w = t.world
      let coin = -1
      w.query(Tag, (id, tag) => {
        if (tag.value === 'coin' && coin < 0) coin = id
      })
      const player = findTagged(w, 'player')
      w.get(player, Position)!.x = w.get(coin, Position)!.x
      w.get(player, Position)!.y = w.get(coin, Position)!.y
      w.get(player, Position)!.px = w.get(coin, Position)!.x
      w.get(player, Position)!.py = w.get(coin, Position)!.y
      w.step()
      w.step()
      t.falsy(w.alive(coin), '07-physics：碰到即消失')
      t.eq(w.blackboard.get('coins'), 1, '07-physics：HUD coins +1')
      t.gt(t.collisionPairCount('player', 'coin'), 0, 'player × coin 碰撞对')
    },
  }),

  // ── 平台游戏四件套：单向平台 / 穿单 / 移动平台 / 触发区 ──────────────────────
  defineProbe({
    id: 'one_way_stand',
    ticks: 60,
    setup: setupAt(110, () => ONEWAY_STAND_Y),
    expect: (s, t) => {
      t.near(Number(t.world.blackboard.get('py')), ONEWAY_STAND_Y, 0.1, '站在单向平台上不掉下去（顶面 92 − 15 = 77）')
      t.eq(t.world.blackboard.get('grounded'), true, 'grounded')
      t.eq(t.world.blackboard.get('riding'), -1, '静态平台不算乘坐（riding = -1）')
      const ys = from(s.trace, 30).map((p) => p.y)
      t.lt(Math.max(...ys) - Math.min(...ys), 0.5, '最后 30 tick y 不变')
    },
  }),
  defineProbe({
    id: 'one_way_jump_through',
    ticks: 120,
    inputs: [{ f: 5, type: 'key', button: 'a', phase: 'down' }],
    setup: setupAt(110, () => STAND_Y),
    expect: (s, t) => {
      const tr = from(s.trace, 5)
      const peak = Math.min(...tr.map((p) => p.y))
      t.lt(peak, ONEWAY_STAND_Y - 3, '从下面顶穿单向平台：峰值中心 ' + peak.toFixed(1) + ' 在站立高度 ' + ONEWAY_STAND_Y + ' 之上')
      t.between(peakHeight(tr), 100, 115, '跳跃高度不受单向平台影响（h = v²/2g ≈ 106.8）')
      t.near(Number(t.world.blackboard.get('py')), ONEWAY_STAND_Y, 0.1, '落回时站在单向平台上（77），不是掉回平台 2（177）')
      t.eq(t.world.blackboard.get('grounded'), true, 'grounded')
    },
  }),
  defineProbe({
    id: 'one_way_drop_through',
    ticks: 90,
    inputs: [
      { f: 20, type: 'key', button: 'down', phase: 'down' },
      { f: 20, type: 'key', button: 'a', phase: 'down' },
      { f: 23, type: 'key', button: 'a', phase: 'up' },
    ],
    setup: setupAt(110, () => ONEWAY_STAND_Y),
    expect: (s, t) => {
      const tr = s.trace
      t.near(tr[18]!.y, ONEWAY_STAND_Y, 0.1, '按 ↓+跳 之前站在单向平台上（77）')
      t.lt(tr[18]!.y, tr[60]!.y, '之后掉下去了')
      t.near(Number(t.world.blackboard.get('py')), STAND_Y, 0.1, '落到下面的平台 2（177）')
      t.eq(t.world.blackboard.get('grounded'), true, 'grounded')
      t.eq(Number(t.world.blackboard.get('drop')), 0, '穿单计时器用完归零')
      t.eq(tr[60]!.x, 110, '横向没动')
    },
  }),
  defineProbe({
    id: 'moving_platform_ride',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      const { ctrl, mover, y0, my0 } = standOnMover(w)
      t.eq(ctrl.grounded, true, '站上移动平台即 grounded')
      t.eq(w.blackboard.get('riding'), mover, 'riding = 移动平台的 id（platformUnder）')
      t.near(Number(w.blackboard.get('rideVy')), -50, 1, 'platformUnder.vy：平台正以 50 px/s 上升')
      const before = w.get(mover, Position)!.y
      t.eq(advancePlatforms(w), 1, 'advancePlatforms 返回移动了的平台数')
      t.near(w.get(mover, Position)!.y - before, -50 / 60, 1e-9, '手动推进一步：上升 50/60')
      w.step(59)
      const mp = w.get(mover, Position)!
      t.near(mp.y - my0, -50, 1e-6, '1 s 后平台上升 50')
      t.near(ctrl.position.y - y0, mp.y - my0, 1e-6, '乘坐者被带走同样的距离')
      t.eq(ctrl.grounded, true, '全程 grounded')
      const info: PlatformInfo | null = platformUnder(w, findTagged(w, 'player'))
      const data: MovingPlatformData = w.get(mover, MovingPlatform)!
      t.eq(info?.id, mover, 'platformUnder 仍指向它')
      t.eq([data.mode, data.pause > 0], ['pingpong', false], 'MovingPlatformData：模式与端点停留（状态在组件里，进哈希）')
      t.eq(info?.vx, 0, 'platformUnder.vx = 0（只上下）')
    },
  }),
  defineProbe({
    id: 'jump_inherits_platform_velocity',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      standOnMover(w)
      const start = w.tick
      w.setInput({ buttons: { a: true } })
      for (let i = 0; i < 100; i++) w.step()
      const tr = traceOf(w).filter((p) => p.f >= start)
      const h = peakHeight(tr)
      t.gt(h, 115, '在上升的平台上起跳：高度 ' + h.toFixed(1) + ' > 静止满跳（继承平台的 50 px/s）')
      t.lt(h, 140, '但不会无限高：≈ (620 + 50)² / 2g = 124.8')
      t.eq(countRises(tr), 1, '只跳一次')
    },
  }),
  defineProbe({
    id: 'sensor_zone',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      const zone = findTagged(w, 'zone')
      const player = findTagged(w, 'player')
      const rect = { x: 340, y: 90, w: 60, h: 60 }
      t.falsy(w.querySolids(rect).some((s) => s.id === zone), 'querySolids 不含触发区（不阻挡）')
      t.truthy(w.queryColliders(rect).some((s) => s.id === zone), 'queryColliders 含触发区')
      t.eq(w.blackboard.get('zoneBegins'), 0, '还没进去')
      // 玩家走进触发区（矮墙顶部）→ begin → zoneBegins +1；停在里面不再累加；出来再进去 +1
      placePlayer(w, 390, 145)
      w.step(2)
      t.eq(w.blackboard.get('zoneBegins'), 1, '进入触发区一次')
      w.step(10)
      t.eq(w.blackboard.get('zoneBegins'), 1, '留在里面不累加（stay 不是 begin）')
      placePlayer(w, 100, STAND_Y)
      w.step(2)
      placePlayer(w, 390, 145)
      w.step(2)
      t.eq(w.blackboard.get('zoneBegins'), 2, '出来再进去再 +1')
      t.eq(w.get(player, Position)!.y, 145, '站在矮墙顶上（触发区里）y 不变：触发区没有阻挡 / 推动玩家')
    },
  }),
]
