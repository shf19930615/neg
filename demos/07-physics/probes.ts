import {
  DEFAULT_CHARACTER_OPTIONS, Position, defineProbe,
  type CharacterControllerOptions, type CharacterStateData, type MoveResult, type Probe, type World,
} from '@neg/engine'
import { Tag } from '@neg/engine'
import { countRises, findTagged, peakHeight, type TracePoint } from '../_shared/kit'
import { STAND_Y, controller, traceOf, tuning } from './demo'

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
]
