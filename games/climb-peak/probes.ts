import { Camera, CharacterState, Position, Text, Velocity, Visual, defineProbe, type EntityId, type ForgeResult, type Probe, type World } from '@neg/engine'
import { countRises, findTagged, peakHeight, type TracePoint } from '../_shared/kit'
import { Patrol } from './components'
import { tuning } from './demo'
import { view } from './view'
import type { AnimationsData } from './content'

/**
 * 每个核心机制一条带数字的 probe：移动 / 跳跃手感（满跳 · 矮跳 · 土狼 · 缓冲）/ 瓦片碰撞 / 金币 / 敌人伤害与重生 /
 * 踩踏 / 掉坑 / 过关 / 相机 / 快照回滚 / 资产预算 / 重开按钮。runProbeTwice 的 deterministic 是免费断言。
 */

interface S {
  trace: TracePoint[]
}

const key = (f: number, button: 'right' | 'a' | 'start', phase: 'down' | 'up') => ({ f, type: 'key' as const, button, phase })

/** 把玩家放到某处（静止），返回轨迹句柄 */
function place(world: World, x: number, y: number): S {
  const id = findTagged(world, 'player')
  const p = world.get(id, Position)!
  p.x = x
  p.y = y
  p.px = x
  p.py = y
  const v = world.get(id, Velocity)!
  v.vx = 0
  v.vy = 0
  return { trace: world.blackboard.get('_trace') as TracePoint[] }
}

const setup = (world: World): S => place(world, world.get(findTagged(world, 'player'), Position)!.x, world.get(findTagged(world, 'player'), Position)!.y)

const num = (world: World, k: string): number => Number(world.blackboard.get(k) ?? 0)
const from = (tr: TracePoint[], f: number): TracePoint[] => tr.filter((p) => p.f >= f)
/** 轨迹里每次"起跳"的下标：vy 从 ≥ -1 变到 < -1 */
const riseIdx = (tr: TracePoint[]): number[] => tr.map((p, i) => (p.vy < -1 && (i === 0 || tr[i - 1]!.vy >= -1) ? i : -1)).filter((i) => i >= 0)

function textOf(world: World, k: string): string {
  const texts = world.blackboard.get('_texts') as Record<string, EntityId>
  return world.get(texts[k]!, Text)?.text ?? ''
}

/** 站在高台 (col, 顶面行) 上：中心 = (col·16 + 8, 行·16 − 半高) */
function standOn(world: World, col: number, topRow: number): S {
  const t = tuning(world)
  return place(world, col * t.tile + t.tile / 2, topRow * t.tile - t.physics.feel.height / 2 - 1)
}

export const probes: Probe<S>[] = [
  // ── 移动 + 跳跃手感 ─────────────────────────────────────────────────────────
  defineProbe({
    id: 'move_speed',
    ticks: 8,
    inputs: [key(1, 'right', 'down')],
    setup,
    expect: (s, t) => {
      const t0 = tuning(t.world)
      const tr = from(s.trace, 0)
      t.eq(tr.length, 8, '8 tick 8 个采样（移动前采样）')
      t.near(tr[7]!.x - tr[0]!.x, (t0.physics.move * 7) / 60, 0.01, '按住 → 7 tick：x 前进 = 150 px/s × 7/60 s（17.5 px）')
      t.near(tr[7]!.y, 17 * t0.tile - t0.physics.feel.height / 2, 0.5, '贴着地面走：y = 272 − 10')
      t.eq(num(t.world, 'facing'), 1, '朝向右')
      t.eq(num(t.world, 'hp'), t0.player.hp, '起点安全：没受伤')
    },
  }),
  defineProbe({
    id: 'full_jump_height',
    ticks: 120,
    inputs: [key(20, 'a', 'down')],
    setup: (world) => standOn(world, 40, 15), // C 段第一级台阶（38–43 列，无敌人），原地满跳
    expect: (s, t) => {
      const t0 = tuning(t.world)
      const jumpTr = from(s.trace, 19) // f=20 的输入在 tick 19 注入：那一步移动前的采样 = 起跳落点
      t.between(peakHeight(jumpTr), 56, 62, '长按满跳高度 ≈ 59 px（连续解 jump²/2g = 56，半隐式欧拉略高）= 3.7 格')
      t.eq(countRises(jumpTr), 1, '只起跳一次')
      t.eq(num(t.world, 'jumps'), 1, 'jumps 计数 1')
      t.eq(num(t.world, 'landings'), 2, '落地两次：放置后落 1 px 算一次 + 跳跃落地一次（每次落地尘土）')
      t.truthy(t.world.get(findTagged(t.world, 'player'), CharacterState)!.grounded, '最后落回台阶 grounded')
      t.near(s.trace[s.trace.length - 1]!.x, 40 * t0.tile + t0.tile / 2, 0.5, '原地跳：x 不变')
      t.eq(t.eventCount('sfx', (e) => (e.payload as { key: string }).key === 'jump'), 1, 'jump 音效事件 1 次')
      t.eq(num(t.world, 'coins'), 1, '台阶上方那枚金币（第 40 列第 13 行）站着就够得到 → 顺手吃掉 1 枚')
      t.eq(num(t.world, 'fxEmitted'), t0.fx.counts.jump + 2 * t0.fx.counts.land + t0.fx.counts.coin, '粒子发射数 = 跳跃 4 + 2 次落地 × 8 + 金币火花 12')
      t.eq(num(t.world, 'deaths'), 0, '没死')
    },
  }),
  defineProbe({
    id: 'short_hop_is_lower',
    ticks: 90,
    inputs: [key(20, 'a', 'down'), key(23, 'a', 'up')],
    setup: (world) => standOn(world, 40, 15),
    expect: (s, t) => {
      const h = peakHeight(from(s.trace, 19))
      t.between(h, 22, 34, '轻点 3 tick 的矮跳高度 ∈ [22, 34] px（可变跳高：松开 × 0.45）')
      t.lt(h, 52, '矮跳显著低于满跳 59')
      t.eq(countRises(s.trace), 1, '只跳一次')
      t.truthy(t.world.get(findTagged(t.world, 'player'), CharacterState)!.grounded, '矮跳也落回地面')
    },
  }),
  defineProbe({
    id: 'coyote_time',
    ticks: 60,
    inputs: [key(1, 'right', 'down'), key(11, 'a', 'down'), key(30, 'a', 'up')],
    setup: (world) => standOn(world, 5, 16), // 第一格台阶（顶面 y = 256，右缘 x = 96）
    expect: (s, t) => {
      const rises = riseIdx(s.trace)
      t.eq(rises.length, 1, '走出台阶后 0.1 s 内按跳 → 仍起跳一次（土狼时间）')
      const i = rises[0] ?? 0
      t.gt(s.trace[i]!.x, 96 + 6, '起跳那一刻已经走出台阶右缘（中心 > 102）')
      t.gt(s.trace[i - 1]!.y, 256 - 10, '起跳前一刻已经在下落（离开顶面）')
      t.gte(s.trace[i - 1]!.vy, 0, '起跳前不是上升状态')
      t.lt(s.trace[i + 1]!.y, s.trace[i]!.y, '起跳后下一步开始上升（采样在移动前）')
    },
  }),
  defineProbe({
    id: 'jump_buffer',
    ticks: 60,
    inputs: [key(11, 'a', 'down'), key(13, 'a', 'up')],
    setup: (world) => {
      const t = tuning(world)
      return place(world, 17 * t.tile, 17 * t.tile - t.physics.feel.height / 2 - 40) // 悬在 B1 平台上方 40 px，约 14 tick 落地
    },
    expect: (s, t) => {
      const tt = tuning(t.world)
      const rises = riseIdx(s.trace)
      t.eq(rises.length, 1, '落地前 0.12 s 内按跳 → 落地后立刻起跳一次（跳跃缓冲）')
      const i = rises[0] ?? 0
      t.between(s.trace[i]!.f, 12, 18, '起跳发生在落地的下一 tick（12–18）')
      t.gt(s.trace[i - 1]!.vy, 0, '起跳前一 tick 还在下落（落地发生在那一步的移动里）')
      t.near(s.trace[i]!.y, 17 * tt.tile - tt.physics.feel.height / 2, 0.5, '起跳那一步从地面开始（缓冲在落地后消费）')
      t.eq(num(t.world, 'jumps'), 1, 'jumps 1（缓冲只消费一次）')
    },
  }),

  // ── 瓦片碰撞 ───────────────────────────────────────────────────────────────
  defineProbe({
    id: 'tile_collision_blocks',
    ticks: 240,
    inputs: [key(1, 'right', 'down')],
    setup,
    expect: (_s, t) => {
      const tt = tuning(t.world)
      const pid = findTagged(t.world, 'player')
      const p = t.world.get(pid, Position)!
      t.near(p.x, 5 * tt.tile - tt.physics.feel.width / 2, 0.5, '一直往右走 → 被第一格台阶（x = 80）挡在 74（不穿透）')
      t.near(p.y, 17 * tt.tile - tt.physics.feel.height / 2, 0.5, '站在地面顶面：y = 272 − 10')
      t.truthy(t.world.get(pid, CharacterState)!.hittingWall, 'CharacterState.hittingWall 镜像')
      t.eq(num(t.world, 'hp'), tt.player.hp, '台阶另一侧的敌人够不到玩家：HP 不变')
      t.eq(num(t.world, 'deaths'), 0, '没死')
      t.gt(t.world.count({ name: 'Collider' } as never), 20, '合并后的地形碰撞体已生成')
    },
  }),

  // ── 金币 ───────────────────────────────────────────────────────────────────
  defineProbe({
    id: 'coin_pickup',
    ticks: 60,
    inputs: [key(1, 'right', 'down')],
    setup: (world) => standOn(world, 6, 17), // 第一枚金币在第 7 列（走两步就吃到）
    expect: (_s, t) => {
      const tt = tuning(t.world)
      t.eq(num(t.world, 'coins'), 3, '一直往右走吃完起点高原的 3 枚金币')
      t.gt(t.collisionPairCount('player', 'coin'), 0, 'player × coin 碰撞对')
      t.eq(t.eventCount('sfx', (e) => (e.payload as { key: string }).key === 'pickup'), 3, 'pickup 音效事件 3 次')
      t.gte(num(t.world, 'fxEmitted'), 3 * tt.fx.counts.coin, '每枚金币一次金色火花（≥ 36 粒）')
      t.eq(textOf(t.world, 'coins'), `${tt.texts.coins} 3`, 'HUD 金币文案 x 3')
      t.world.step()
      t.eq(num(t.world, 'audioPlayed') + num(t.world, 'audioDropped'), t.eventCount('sfx'), '播放 + 丢弃 = sfx 事件数')
      t.gt(num(t.world, 'audioPlayed'), 0, '按过键 → 已解锁 → 真的播放了')
    },
  }),

  // ── 敌人：受伤 ─────────────────────────────────────────────────────────────
  defineProbe({
    id: 'enemy_contact_hurts',
    ticks: 40,
    setup: (world) => standOn(world, 9, 17), // 站在第一只甲虫（第 10 列，向左巡）旁边
    expect: (s, t) => {
      const tt = tuning(t.world)
      t.eq(num(t.world, 'hp'), tt.player.hp - 1, '碰到甲虫：HP −1')
      t.gt(num(t.world, 'invulnUntil'), 0, '受伤后进入无敌')
      t.gt(t.collisionPairCount('player', 'enemy'), 0, 'player × enemy 碰撞对')
      t.eq(t.eventCount('sfx', (e) => (e.payload as { key: string }).key === 'hurt'), 1, 'hurt 音效 1 次（无敌期内不重复扣血）')
      t.eq(num(t.world, 'shakeSeq'), 1, '震屏序列 +1')
      t.eq(num(t.world, 'deaths'), 0, '没死')
      t.lt(s.trace[s.trace.length - 1]!.x, s.trace[0]!.x, '被击退向左')
      t.eq(textOf(t.world, 'hp'), `${tt.texts.hp} 2/3`, 'HUD HP 2/3')
    },
  }),
  defineProbe({
    id: 'enemy_death_respawn',
    ticks: 120,
    setup: (world) => {
      world.blackboard.set('hp', 1)
      return standOn(world, 9, 17)
    },
    expect: (s, t) => {
      const tt = tuning(t.world)
      t.eq(num(t.world, 'deaths'), 1, 'HP 归零 → 死亡一次')
      t.eq(num(t.world, 'lives'), tt.player.lives - 1, '命 −1')
      t.eq(num(t.world, 'hp'), tt.player.hp, '重生后 HP 回满')
      t.falsy(t.world.blackboard.get('dying'), '重生完成')
      t.near(s.trace[s.trace.length - 1]!.x, 2 * tt.tile + tt.tile / 2, 1, '重生回起点（x ≈ 40）')
      t.near(s.trace[s.trace.length - 1]!.y, 17 * tt.tile - tt.physics.feel.height / 2, 1, '站在起点地面上')
      t.eq(t.eventCount('sfx', (e) => (e.payload as { key: string }).key === 'die'), 1, 'die 音效 1 次')
      const hearts = t.world.blackboard.get('_hearts') as number[]
      t.eq(t.world.get(hearts[2]!, Visual)!.key, 'heartLost', 'HUD 第三颗心变灰')
      const cam = t.world.get(findTagged(t.world, 'camera'), Camera)!
      t.near(cam.x, 240, 1, '重生时相机钳在左边界（半屏 240）')
    },
  }),
  defineProbe({
    id: 'game_over',
    ticks: 200,
    setup: (world) => {
      world.blackboard.set('hp', 1)
      world.blackboard.set('lives', 1)
      return standOn(world, 9, 17)
    },
    expect: (_s, t) => {
      t.truthy(t.world.blackboard.get('gameOver'), '最后一条命耗尽 → gameOver')
      t.lt(t.world.tick, 200, 'isOver → 提前停止')
      t.lte(t.world.tick, num(t.world, 'overTick') + 1, '停止发生在 gameOver 的同一 tick 内')
      t.eq(num(t.world, 'lives'), 0, 'lives 0')
      t.eq(textOf(t.world, 'banner'), tuning(t.world).texts.lose, '横幅 GAME OVER')
      t.eq(t.world.blackboard.get('bgm'), null, 'bgm 停止请求')
    },
  }),
  defineProbe({
    id: 'stomp_enemy',
    ticks: 80,
    setup: (world) => {
      const tt = tuning(world)
      return place(world, 10 * tt.tile + tt.tile / 2, 17 * tt.tile - tt.physics.feel.height / 2 - 24) // 从甲虫头顶 24 px 落下
    },
    expect: (s, t) => {
      t.eq(num(t.world, 'stomps'), 1, '从上方踩到 → stomps 1')
      t.eq(num(t.world, 'hp'), tuning(t.world).player.hp, '踩踏不受伤')
      t.eq(num(t.world, 'deaths'), 0, '没死')
      t.eq(t.eventCount('sfx', (e) => (e.payload as { key: string }).key === 'stomp'), 1, 'stomp 音效 1 次')
      const bounced = s.trace.some((p) => p.vy < -100)
      t.truthy(bounced, '踩到后反弹（vy < −100）')
      t.eq(t.world.count(Patrol), 4, '被踩扁的甲虫 24 tick 后移除：剩 4 只')
    },
  }),

  // ── 掉坑 / 过关 ────────────────────────────────────────────────────────────
  defineProbe({
    id: 'pit_death_respawn',
    ticks: 120,
    setup: (world) => place(world, 19.5 * tuning(world).tile, 15 * tuning(world).tile), // 第一道坑（第 19–20 列）上方
    expect: (s, t) => {
      const tt = tuning(t.world)
      t.eq(num(t.world, 'deaths'), 1, '掉出地图 → 死亡一次')
      t.eq(num(t.world, 'lives'), tt.player.lives - 1, '命 −1')
      t.near(s.trace[s.trace.length - 1]!.x, 2 * tt.tile + tt.tile / 2, 1, '重生回起点')
      t.eq(num(t.world, 'hp'), tt.player.hp, 'HP 回满')
    },
  }),
  defineProbe({
    id: 'flag_wins',
    ticks: 10,
    setup: (world) => {
      const tt = tuning(world)
      return place(world, 114 * tt.tile + tt.tile / 2, 5 * tt.tile - tt.physics.feel.height / 2 - 1) // 站在峰顶旗帜处
    },
    expect: (_s, t) => {
      const tt = tuning(t.world)
      t.truthy(t.world.blackboard.get('won'), '碰到旗帜 → won')
      t.falsy(t.world.blackboard.get('gameOver'), '不是 game over')
      t.lt(t.world.tick, 10, 'isOver → 提前停止')
      t.gt(t.collisionPairCount('player', 'flag'), 0, 'player × flag 碰撞对')
      t.eq(t.eventCount('sfx', (e) => (e.payload as { key: string }).key === 'win'), 1, 'win 号角 1 次')
      t.eq(textOf(t.world, 'banner'), tt.texts.win, '横幅 PEAK REACHED!')
      t.gte(num(t.world, 'fxEmitted'), tt.fx.counts.win, '过关彩纸')
      t.eq(num(t.world, 'timeTicks'), num(t.world, 'overTick'), '计时停在过关那一 tick')
      for (let i = 0; i < 120; i++) t.world.step() // 过关后相机继续平滑跟随 → 收敛到峰顶的钳位位置
      const cam = t.world.get(findTagged(t.world, 'camera'), Camera)!
      t.near(cam.y, 135, 1, '峰顶：相机钳在上边界（半屏 135）')
      t.near(cam.x, 1920 - 240, 1, '峰顶靠右：相机钳在右边界（1920 − 半屏 240 = 1680）')
    },
  }),

  // ── 相机 ───────────────────────────────────────────────────────────────────
  defineProbe({
    id: 'camera_clamp_and_follow',
    ticks: 90,
    inputs: [key(30, 'right', 'down')],
    setup: (world) => {
      const tt = tuning(world)
      return place(world, 38 * tt.tile + tt.physics.feel.width / 2 + 1, 15 * tt.tile - tt.physics.feel.height / 2 - 1) // C 段第一级台阶左缘
    },
    expect: (_s, t) => {
      const tt = tuning(t.world)
      const cam = t.world.get(findTagged(t.world, 'camera'), Camera)!
      t.near(cam.y, 320 - 135, 1, '相机钳在下边界（320 − 半屏 135 = 185）')
      const pid = findTagged(t.world, 'player')
      const px = t.world.get(pid, Position)!.x
      t.near(px, 42 * tt.tile - tt.physics.feel.width / 2, 0.5, '跑到第二级台阶前停住（x = 666）')
      t.near(cam.x, px, 2, '玩家停下后相机收敛到玩家 x（平滑跟随）')
      t.gt(cam.x, 38 * tt.tile, '相机跟着向右卷动，离开了起点位置（> 608）')
      t.lte(cam.x, 1920 - 240, '相机不越过右边界')
    },
  }),

  // ── 快照回滚 ───────────────────────────────────────────────────────────────
  defineProbe({
    id: 'snapshot_restore_replay',
    ticks: 90,
    inputs: [key(1, 'right', 'down'), key(10, 'a', 'down'), key(30, 'a', 'up')],
    setup,
    expect: (_s, t) => {
      const w = t.world
      t.noErrors('90 tick 无异常')
      t.eq(num(w, 'jumps'), 1, '跑动中跳过一次（控制器有土狼 / 缓冲状态）')
      const snap = w.snapshot()
      const h0 = w.hash()
      t.truthy(w.get(findTagged(w, 'player'), CharacterState)!.grounded, '快照时玩家站在地上（镜像状态非默认值）')
      w.setInput({ axes: { x: 1 }, buttons: { a: true } })
      for (let i = 0; i < 45; i++) w.step()
      const hA = w.hash()
      const jumpsA = num(w, 'jumps')
      t.gt(jumpsA, 1, '回放段里又跳了')
      w.restore(snap)
      t.eq(w.hash(), h0, 'restore 后哈希回到快照值')
      t.eq(num(w, 'jumps'), 1, 'restore 后计数回退')
      w.setInput({ axes: { x: 1 }, buttons: { a: true } })
      for (let i = 0; i < 45; i++) w.step()
      t.eq(w.hash(), hA, '同输入再跑 45 tick：哈希与第一次一致（控制器 / 粒子 rng 流 / impacts 都可还原）')
      t.eq(num(w, 'jumps'), jumpsA, '计数一致')
    },
  }),

  // ── 资产预算 + 视觉注册表 ─────────────────────────────────────────────────
  defineProbe({
    id: 'asset_budget_and_view',
    ticks: 2,
    setup,
    expect: (_s, t) => {
      const w = t.world
      const forge = w.blackboard.get('_forge') as ForgeResult
      t.eq(num(w, 'forgeIssues'), 0, 'forge.yaml 的资产预算全过（探针 / 预算 issues = 0）')
      t.eq(num(w, 'forgeAssets'), 15, '8 张图 + 7 个音效')
      t.eq(forge.images.length, 8, '8 张图（hero / enemy / coin / flag / deco / mountain / heart / terrain）')
      const hero = forge.images.find((i) => i.key === 'hero')!
      t.eq(hero.frames, 8, 'hero 8 帧（idle 2 + walk 4 + jump + fall）')
      t.lte(hero.probe.paletteSize, 10, 'hero 调色板 ≤ 10 色')
      const pixels = w.blackboard.get('_pixels') as Map<string, unknown>
      t.eq(['hero_0', 'hero_7', 'enemy_2', 'coin_3', 'flag_1', 'deco_5', 'terrain_4', 'mountain', 'heart'].every((k) => pixels.has(k)), true, '切片后的全部帧 + 单图都在像素表里')
      for (const a of forge.audio) {
        t.lt(a.probe.peak, 0.98, `${a.key} peak < 0.98`)
        t.eq(a.probe.clipped, 0, `${a.key} 无削波`)
        t.between(a.probe.rmsDb, -23, -6, `${a.key} rmsDb 在预算内`)
      }
      const clips = w.data.get<AnimationsData>('animations')
      for (const [name, c] of Object.entries(clips)) for (let f = 0; f < c.frames; f++) t.truthy(view[`${c.sheet}_${c.offset + f}`], `clip ${name} 第 ${f} 帧 ${c.sheet}_${c.offset + f} 已注册视觉`)
      let missing = ''
      w.query(Visual, (_id, v) => {
        if (!view[v.key]) missing = v.key
      })
      t.eq(missing, '', '当前每个实体的 Visual.key 都在注册表里（没有品红占位）')
      t.eq(num(w, 'entityCount') > 0, true, '实体数指标已镜像')
    },
  }),

  // ── 重开按钮（UI）────────────────────────────────────────────────────────
  defineProbe({
    id: 'restart_button',
    ticks: 60,
    inputs: [
      { f: 10, type: 'pointer', id: 1, phase: 'down', x: 448, y: 18 },
      { f: 12, type: 'pointer', id: 1, phase: 'up', x: 448, y: 18 },
      key(30, 'start', 'down'),
    ],
    setup,
    expect: (_s, t) => {
      t.eq(num(t.world, 'restarts'), 2, '点 RESTART 按钮 + 按 Esc(start) → 重开请求 2 次')
      t.truthy(t.world.blackboard.get('restartRequested'), 'restartRequested 标记（壳据此整页重载）')
      t.gt(t.eventCount('ui:tap'), 0, 'ui:tap 事件经 uiSystem 分发')
      const ui = t.world.blackboard.get('_ui') as { button: EntityId }
      t.truthy(t.world.get(ui.button, { name: 'UiRect' } as never), '按钮是 UiRect 控件')
      t.eq(num(t.world, 'lives'), tuning(t.world).player.lives, '重开请求不改变逻辑状态（由壳重载）')
    },
  }),
]
