import { Position, Tag, Text, Velocity, Visual, defineProbe, type EntityId, type Probe, type World } from '@neg/engine'
import { tuning } from './demo'

/**
 * 每个核心机制一条带数字的 probe（neg probe / vitest / 页面「运行 N 个 probe」是同一份代码）。
 * 口径：ticks 从 0 起；第 T tick 的碰撞在 post 求解、下一 tick 的 pre 处理（击杀 / 受伤落在 T+1）。
 */

interface S {
  /** 存档 JSON（World.restore 会别名快照里的组件数据：第二次 restore 同一快照拿到的是被改过的状态 → 用 save/ load 的字符串兜住，见 FRICTION #1） */
  save: string
}

const b = (world: World, key: string): number => Number(world.blackboard.get(key) ?? 0)

function countTag(world: World, tag: string): number {
  let n = 0
  world.query(Tag, (_id, t) => {
    if (t.value === tag) n++
  })
  return n
}

function hudText(world: World, key: string): string {
  const texts = world.blackboard.get('_arena') as { texts: Record<string, EntityId>; over: { texts: Record<string, EntityId> } }
  const id = texts.texts[key] ?? texts.over.texts[key] ?? -1
  return world.get(id, Text)?.text ?? ''
}

/** 不刷波（把下一波推到无限远） */
const noWaves = (world: World): void => {
  world.blackboard.set('nextWaveTick', 1e9)
  world.blackboard.set('nextPickupTick', 1e9)
}

const key = (f: number, button: 'right' | 'up' | 'a', phase: 'down' | 'up') => ({ f, type: 'key' as const, button, phase })

export const probes: Probe<S>[] = [
  // 1 · 移动：直线速度、斜向归一化、边界钳位
  defineProbe({
    id: 'player_move',
    ticks: 60,
    inputs: [key(1, 'right', 'down')],
    setup: (world) => {
      noWaves(world)
      return { save: world.save() }
    },
    expect: (s, t) => {
      const w = t.world
      const tt = tuning(w)
      const pid = w.ids().find((id) => w.get(id, Tag)?.value === 'player')!
      const px = (): number => w.get(pid, Position)!.x
      const py = (): number => w.get(pid, Position)!.y
      t.near(px(), tt.player.x + tt.player.speed, 1, `按住 → 1 s：x = 起点 + speed（${px().toFixed(1)}）`)
      t.near(py(), tt.player.y, 1e-6, 'y 不变')
      t.eq(b(w, 'shots'), 8, '顺带：60 tick 自动射击 8 发（冷却 8）')
      // 斜向：归一化 → 位移 = speed × cos45（restore 会重建组件存储：位置要重新取）
      w.load(s.save)
      w.setInput({ axes: { x: 1, y: -1 } })
      for (let i = 0; i < 60; i++) w.step()
      const diag = tt.player.speed / Math.SQRT2
      t.near(px(), tt.player.x + diag, 1, `右上 1 s：x = 起点 + speed/√2（${px().toFixed(1)}）`)
      t.near(py(), tt.player.y - diag, 1, 'y = 起点 − speed/√2（斜向不加速）')
      // 钳位：向左 2 s → 停在 radius
      w.load(s.save)
      w.setInput({ axes: { x: -1, y: 0 } })
      for (let i = 0; i < 120; i++) w.step()
      t.near(px(), tt.player.radius, 1e-6, '撞左墙：x 钳在 player.radius')
      t.eq(b(w, 'hits'), 0, '没有敌人 → 没有受击')
    },
  }),

  // 2 · 瞄准与子弹：鼠标方向、射速、出界销毁、子弹速度
  defineProbe({
    id: 'auto_fire_bullets',
    ticks: 60,
    setup: (world) => {
      noWaves(world)
      world.setInput({ mouse: { x: 440, y: 180 } }) // 悬停鼠标走 L0 输入（曾是私有键 _mouse）
      return { save: world.save() }
    },
    expect: (s, t) => {
      const w = t.world
      const tt = tuning(w)
      t.eq(b(w, 'shots'), 8, '60 tick：第 0/8/…/56 tick 各一发 → 8 发')
      t.near(b(w, 'aimAngle'), 0, 1e-9, '鼠标在正右方 → 瞄准角 0')
      t.eq(b(w, 'bulletsAlive'), 5, '场上 5 发：前 3 发已飞出右边界（420 px/s × 35 tick > 246 px）销毁')
      t.eq(b(w, 'bulletHits'), 0, '没有敌人 → 0 命中')
      let bullets = 0
      let allRight = true
      w.query(Velocity, Tag, (_id, v, tg) => {
        if (tg.value !== 'bullet') return
        bullets++
        if (Math.abs(v.vx - tt.bullet.speed) > 1e-6 || Math.abs(v.vy) > 1e-6) allRight = false
      })
      t.eq(bullets, 5, '5 个子弹实体')
      t.truthy(allRight, '全部子弹速度 = (420, 0)：朝鼠标方向')
      t.eq(b(w, 'audioPlayed') + b(w, 'audioDropped'), t.eventCount('sfx'), '播放 + 丢弃 = sfx 事件数')
      t.eq(t.eventCount('sfx'), 8, '每发子弹一声 shoot')
      // 指针瞄准（触屏 / 鼠标按下）：朝上射
      w.load(s.save)
      w.setInput({ pointers: [{ id: 1, x: 240, y: 60, down: true }] })
      for (let i = 0; i < 12; i++) w.step()
      t.near(b(w, 'aimAngle'), -Math.PI / 2, 1e-9, '指针在正上方 → 瞄准角 −π/2')
      let up = 0
      w.query(Velocity, Tag, (_id, v, tg) => {
        if (tg.value === 'bullet' && Math.abs(v.vy + tt.bullet.speed) < 1e-6 && Math.abs(v.vx) < 1e-6) up++
      })
      t.gt(up, 0, '子弹朝上飞（速度 (0, −420)）')
      t.truthy(w.blackboard.get('audioUnlocked'), '指针按下解锁音频')
    },
  }),

  // 3 · 波次：第 60 tick 第一波、600 tick 后第二波、数量递增、从场外涌出、不开枪时站桩一定会被撞
  defineProbe({
    id: 'wave_spawn',
    ticks: 661,
    setup: (world) => {
      world.blackboard.set('hp', 99) // 站桩不会死：看完整两波
      world.blackboard.set('fireTimer', 1e9) // 不开枪：敌人一定能走到玩家跟前
      return { save: world.save() }
    },
    expect: (s, t) => {
      const w = t.world
      const tt = tuning(w)
      t.eq(b(w, 'wave'), 2, '第 60 / 660 tick 各一波 → wave 2')
      t.eq(t.eventCount('wave'), 2, 'wave 事件 2 次')
      const counts = t.events.filter((e) => e.type === 'wave').map((e) => (e.payload as { count: number }).count)
      const w1 = tt.waves.countBase
      const w2 = w1 + tt.waves.countPerWave
      t.eq(counts, [w1, w2], `波次数量 ${String(w1)} → ${String(w2)}（countBase → + countPerWave，递增）`)
      t.eq(b(w, 'spawned'), w1 + w2, `累计生成 ${String(w1 + w2)}`)
      t.eq(b(w, 'kills') + b(w, 'hits') + b(w, 'enemiesAlive'), w1 + w2, '对账：击杀 + 撞玩家自毁 + 存活 = 生成')
      t.eq(b(w, 'kills'), 0, '不开枪 → 0 击杀')
      t.gte(b(w, 'hits'), 1, '不开枪的站桩会被撞到（第一波 ≈ 第 330 tick 到达）')
      t.lt(b(w, 'hits'), w1 + w2, '第二波还没全部到达：受击 < 生成数')
      t.eq(99 - b(w, 'hp'), b(w, 'hits'), '每次受击扣 1 血')
      t.gte(t.collisionPairCount('enemy', 'player'), b(w, 'hits'), '敌人 × 玩家 碰撞 begin ≥ 受击次数（无敌期内碰到只挤不死）')
      // 回到第一波刚出现的时刻：全部敌人在场地外
      w.load(s.save)
      w.blackboard.set('hp', 99)
      w.blackboard.set('fireTimer', 1e9)
      for (let i = 0; i < 61; i++) w.step()
      t.eq(b(w, 'enemiesAlive'), tt.waves.countBase, `第 61 tick：第一波 ${String(tt.waves.countBase)} 只全部存活`)
      let outside = 0
      w.query(Position, Tag, (_id, p, tg) => {
        if (tg.value === 'enemy' && (p.x < 0 || p.x > tt.view.w || p.y < 0 || p.y > tt.view.h)) outside++
      })
      t.eq(outside, tt.waves.countBase, '全部从四条边缘外出生')
    },
  }),

  // 4 · 击杀计分与连击：倍率档位、连击窗口超时归零
  defineProbe({
    id: 'kill_score_combo',
    ticks: 120,
    setup: (world) => {
      noWaves(world)
      world.setInput({ mouse: { x: 440, y: 180 } }) // 悬停鼠标走 L0 输入（曾是私有键 _mouse）
      world.blackboard.set('combo', 9)
      world.blackboard.set('comboTimer', 150)
      for (const x of [300, 340, 380]) world.spawnFrom('grunt', { Position: { x, y: 180 }, Foe: { kind: 'grunt', speed: 0, phase: 0, flashUntil: 0 } })
      return { save: world.save() }
    },
    expect: (_s, t) => {
      const w = t.world
      t.eq(b(w, 'kills'), 3, '三只静止的虫子依次被打死')
      t.eq(b(w, 'score'), 60, '连击从 9 起：三次击杀都 ≥ 10 连 → 倍率 ×2 → 10×2×3 = 60')
      t.eq([b(w, 'combo'), b(w, 'maxCombo')], [12, 12], '连击 9 → 12')
      t.between(b(w, 'comboTimer'), 60, 70, `最后一次击杀在第 34–35 tick（虫子有 2 px 的摆动）：comboTimer ${b(w, 'comboTimer')} = 150 − (120 − 击杀 tick)`)
      t.eq(b(w, 'shots'), 15, '120 tick 自动射击 15 发（每 8 tick）')
      t.eq(b(w, 'bulletHits'), 3, '三发命中（虫子 1 血）')
      t.eq(t.collisionPairCount('bullet', 'enemy'), 3, '子弹 × 敌人 碰撞对 3')
      t.eq(t.collisionPairCount('enemy', 'player'), 0, '静止虫子没碰到玩家')
      t.eq(t.eventCount('sfx'), b(w, 'shots') + 3, 'sfx = 每发 shoot + 每次击杀 explode')
      t.eq(b(w, 'audioPlayed') + b(w, 'audioDropped'), t.eventCount('sfx'), '播放 + 丢弃 = sfx 事件数')
      t.eq(t.eventCount('wave'), 0, '不刷波')
      t.truthy(hudText(w, 'score').includes(`SCORE ${String(b(w, 'score'))}`), `HUD：${hudText(w, 'score')}`)
      t.truthy(hudText(w, 'combo').includes('COMBO x12'), `HUD：${hudText(w, 'combo')}`)
      // 超时：再走 comboTimer tick → 连击归零、分数不变
      const left = b(w, 'comboTimer')
      for (let i = 0; i < left; i++) w.step()
      t.eq([b(w, 'combo'), b(w, 'comboTimer')], [0, 0], `连击窗口结束（再走 ${String(left)} tick）→ 归零`)
      t.eq(b(w, 'score'), 60, '归零不影响已得分')
      t.eq(hudText(w, 'combo'), '', 'HUD 连击行清空')
    },
  }),

  // 5 · 受伤与死亡 → 结算面板 → 重开（按钮 tap / 空格）
  defineProbe({
    id: 'player_hit_game_over_restart',
    ticks: 400,
    setup: (world) => {
      noWaves(world)
      world.blackboard.set('nextWaveTick', 40) // 死后不应再刷波
      world.blackboard.set('hp', 1)
      world.blackboard.set('score', 123)
      world.blackboard.set('fireTimer', 1e9) // 不开枪：让敌人撞到玩家
      world.spawnFrom('grunt', { Position: { x: 240, y: 210 }, Foe: { kind: 'grunt', speed: 60, phase: 0, flashUntil: 0 } })
      return { save: world.save() }
    },
    expect: (_s, t) => {
      const w = t.world
      const tt = tuning(w)
      t.eq(w.blackboard.get('gameOver'), true, 'hp 1 被撞 → gameOver')
      t.between(b(w, 'overTick'), 15, 20, `overTick ${b(w, 'overTick')}（30 px 外以 60 px/s 撞入 ≈ 第 16 tick 碰撞）`)
      t.eq(w.tick, b(w, 'overTick') + 1, 'isOver → 当 tick 停止（step 末 tick +1）')
      t.eq([b(w, 'hp'), b(w, 'hits'), b(w, 'enemiesAlive')], [0, 1, 0], 'hp 0、受击 1、撞人的敌人自毁')
      t.eq(t.collisionPairCount('enemy', 'player'), 1, '敌人 × 玩家 碰撞对 1')
      t.eq(b(w, 'bestScore'), 123, '最佳成绩记录')
      t.eq(hudText(w, 'title'), 'GAME OVER', '结算面板标题')
      t.truthy(hudText(w, 'score').includes('SCORE 123'), `结算面板：${hudText(w, 'score')}`)
      t.truthy(hudText(w, 'best').includes('BEST 123'), `结算面板：${hudText(w, 'best')}`)
      t.eq(w.blackboard.get('bgm'), null, 'bgm 停止请求')
      t.eq(t.events.filter((e) => e.type === 'sfx' && (e.payload as { key: string }).key === 'gameover').length, 1, 'gameover 音效 1 次')
      t.eq(b(w, 'audioPlayed') + b(w, 'audioDropped'), t.eventCount('sfx'), '播放 + 丢弃 = sfx 事件数')
      for (let i = 0; i < 100; i++) w.step()
      t.eq(b(w, 'wave'), 0, '死亡后不再刷波（第 40 tick 的波没有出现）')
      // 点 RESTART：按下 → 抬起（tap）→ 下一 tick 重置
      const cx = tt.ui.button.x + tt.ui.button.w / 2
      const cy = tt.ui.button.y + tt.ui.button.h / 2
      w.setInput({ pointers: [{ id: 1, x: cx, y: cy, down: true }] })
      w.step()
      t.eq(countTag(w, 'restart'), 1, '按钮存在')
      w.setInput({ pointers: [{ id: 1, x: cx, y: cy, down: false }] })
      w.step()
      t.eq(b(w, 'restarts'), 1, 'tap → restarts 1')
      t.truthy(w.blackboard.get('restartRequested'), '重开请求已登记（下一 tick 执行）')
      w.step()
      const resetTick = w.tick - 1
      t.eq(w.blackboard.get('gameOver'), false, '重开：gameOver 清除')
      t.eq([b(w, 'hp'), b(w, 'score'), b(w, 'wave'), b(w, 'kills')], [tt.player.hp, 0, 0, 0], '重开：hp 满、分数 / 波次 / 击杀归零')
      t.falsy(w.blackboard.get('restartRequested'), '请求已消费')
      t.eq([countTag(w, 'restart'), countTag(w, 'overPanel')], [0, 0], '结算面板与按钮已移除')
      t.eq(b(w, 'bestScore'), 123, '最佳成绩跨局保留')
      t.eq(w.blackboard.get('bgm'), 'theme', '重开后 bgm 重新请求')
      t.eq(b(w, 'nextWaveTick'), resetTick + tt.waves.firstTick, '第一波在重开后 1 s（tick 锚在重开时刻，不是 0）')
      t.eq(hudText(w, 'hp'), `HP ${String(tt.player.hp)}/${String(tt.player.hp)}`, 'HUD 血量回到满')
      // 空格重开
      w.blackboard.set('gameOver', true)
      w.setInput({ buttons: { a: true } })
      w.step()
      w.step()
      t.eq(b(w, 'restarts'), 2, '空格（a）也能重开')
      t.eq(w.blackboard.get('gameOver'), false, '第二次重开完成')
    },
  }),

  // 6 · 道具：回血 / 三向散射（限时）/ 过期消失
  defineProbe({
    id: 'pickup_heal_spread',
    ticks: 61,
    setup: (world) => {
      noWaves(world)
      world.blackboard.set('hp', 1)
      world.setInput({ mouse: { x: 440, y: 180 } }) // 悬停鼠标走 L0 输入（曾是私有键 _mouse）
      world.spawnFrom('pickup', { Position: { x: 240, y: 180 }, Visual: { key: 'pickup-heal' }, Pickup: { kind: 'heal', expiresAt: 1000 } })
      world.spawnFrom('pickup', { Position: { x: 244, y: 180 }, Visual: { key: 'pickup-spread' }, Pickup: { kind: 'spread', expiresAt: 1000 } })
      world.spawnFrom('pickup', { Position: { x: 60, y: 60 }, Visual: { key: 'pickup-rapid' }, Pickup: { kind: 'rapid', expiresAt: 50 } })
      return { save: world.save() }
    },
    expect: (_s, t) => {
      const w = t.world
      const tt = tuning(w)
      t.eq(b(w, 'hp'), 2, '回血 +1（1 → 2）')
      t.eq([b(w, 'pickups'), b(w, 'heals'), b(w, 'spreads')], [2, 1, 1], '拾取 2 个：回血 1、散射 1')
      t.eq(b(w, 'spreadUntil'), 1 + tt.bullet.spreadTicks, '散射从第 1 tick 生效、持续 600 tick')
      t.eq(b(w, 'shots'), 22, '第 0 tick 单发 1 + 之后 7 次三连 21 = 22（道具在第 1 tick 才生效）')
      t.eq(t.collisionPairCount('pickup', 'player'), 2, '道具 × 玩家 碰撞对 2')
      t.eq(b(w, 'pickupsAlive'), 0, '远处的连发道具第 50 tick 过期消失')
      t.eq(t.eventCount('pickup'), 2, 'pickup 事件 2 次')
      t.eq(b(w, 'audioPlayed') + b(w, 'audioDropped'), t.eventCount('sfx'), '播放 + 丢弃 = sfx 事件数')
      // 散射到期：第 600 tick 仍是三连，第 608 tick 回到单发
      while (w.tick < 601) w.step()
      const before = b(w, 'shots')
      while (w.tick < 609) w.step()
      t.eq(b(w, 'shots'), before + 1, '到期后每次只发 1 发')
    },
  }),

  // 7 · 碰撞对分组：掩码正确（谁撞谁、谁不撞谁）—— 开枪 400 tick 看子弹×敌人；不开枪再看敌人×玩家
  defineProbe({
    id: 'collision_pairs',
    ticks: 400,
    setup: (world) => {
      world.blackboard.set('hp', 99)
      return { save: world.save() }
    },
    expect: (s, t) => {
      const w = t.world
      t.gt(t.collisionPairCount('bullet', 'enemy'), 0, '子弹 × 敌人：有')
      t.gt(b(w, 'kills'), 0, '站桩自动瞄准：第一波在到达前就被打光')
      t.eq(b(w, 'hits'), 0, '第一波对站桩没有威胁（开枪时）')
      t.eq(t.collisionPairCount('enemy', 'enemy'), 0, '敌人 × 敌人：0（分离是转向力，不进碰撞求解）')
      t.eq(t.collisionPairCount('bullet', 'bullet'), 0, '子弹 × 子弹：0')
      t.eq(t.collisionPairCount('bullet', 'player'), 0, '子弹 × 玩家：0（不会打自己）')
      t.eq(t.collisionPairCount('pickup', 'player'), 0, '第 900 tick 才有道具：前 400 tick 无')
      t.gte(b(w, 'bulletHits'), b(w, 'kills'), '每次击杀至少一次命中')
      t.eq(b(w, 'kills') + b(w, 'hits') + b(w, 'enemiesAlive'), b(w, 'spawned'), '对账：击杀 + 自毁 + 存活 = 生成')
      t.eq(b(w, 'wave'), 1, '第 60 tick 一波（第二波 660）')
      // 不开枪：敌人走到跟前 → 敌人 × 玩家
      w.load(s.save)
      w.blackboard.set('hp', 99)
      w.blackboard.set('fireTimer', 1e9)
      for (let i = 0; i < 400; i++) w.step()
      t.gt(t.collisionPairCount('enemy', 'player'), 0, '敌人 × 玩家：有（不开枪的站桩被撞）')
      t.gte(b(w, 'hits'), 1, '受击 ≥ 1')
      t.eq(99 - b(w, 'hp'), b(w, 'hits'), '受击次数 = 扣血次数')
    },
  }),

  // 8 · 快照回放：snapshot → 700 → restore → 700 → 同哈希（impacts / rng 流 / 连击 / 粒子发射累计器都在哈希里）
  defineProbe({
    id: 'snapshot_rollback_replay',
    ticks: 700,
    setup: (world) => ({ save: world.save() }),
    expect: (s, t) => {
      const w = t.world
      const tt = tuning(w)
      t.noErrors('700 tick 无异常')
      const hA = w.hash()
      const killsA = b(w, 'kills')
      t.gt(killsA, 0, '自动瞄准有击杀')
      t.truthy(b(w, 'hits') + b(w, 'hp') <= tt.player.hp + b(w, 'heals'), '受击 + 当前血量 ≤ 初始血量 + 回血')
      w.load(s.save)
      t.eq([b(w, 'kills'), b(w, 'wave'), b(w, 'enemiesAlive')], [0, 0, 0], 'restore 后回到初始')
      t.falsy(w.blackboard.get('gameOver'), '初始未结束')
      for (let i = 0; i < 700; i++) w.step()
      t.eq(w.hash(), hA, '第二次 700 tick 的哈希与第一次一致')
      t.eq(b(w, 'kills'), killsA, '击杀数与第一次一致')
    },
  }),

  // 9 · 资产预算：forge 探针 / 预算全过
  defineProbe({
    id: 'forge_budget',
    ticks: 1,
    setup: (world) => ({ save: world.save() }),
    expect: (_s, t) => {
      t.eq(t.world.blackboard.get('forgeIssues'), 0, 'forge.yaml 的 16 个资产预算全过')
      t.eq(t.world.blackboard.get('forgeAssets'), 16, '9 张图 + 7 段音频')
    },
  }),

  // 10 · 压力负载（?stress=5）：敌人 ×5、波间隔 ÷5、子弹三向 + 冷却 ÷5；同屏几百实体、可见数有界
  defineProbe({
    id: 'stress_load',
    ticks: 1000,
    setup: (world) => {
      world.data.replace({ ...world.data.toJSON(), stress: 5 })
      return { save: world.save() }
    },
    expect: (_s, t) => {
      const w = t.world
      const tt = tuning(w)
      const L = 5
      const per = tt.waves.countPerWave
      const waveCount = (k: number): number => (tt.waves.countBase + per * k) * L // 第 k+1 波（未截断）
      // 波次：第 60 tick 起、每 120 tick 一波 → 1000 tick 内 8 波；数量 ×5，但被在场上限 480 截断
      t.eq(b(w, 'wave'), 8, `×5：波间隔 ${String(tt.waves.every)} ÷ 5 = ${String(Math.round(tt.waves.every / L))} → 1000 tick 内 8 波`)
      t.eq(t.eventCount('wave'), 8, 'wave 事件 8 次')
      const counts = t.events.filter((e) => e.type === 'wave').map((e) => (e.payload as { count: number }).count)
      t.eq(counts.slice(0, 3), [waveCount(0), waveCount(1), waveCount(2)], `前三波数量 = ${String(tt.waves.countBase)} / ${String(tt.waves.countBase + per)} / ${String(tt.waves.countBase + 2 * per)} × 5`)
      t.truthy(counts[5]! < waveCount(5), `第 6 波被在场上限截断：${counts.join('/')}（未截断应为 ${String(waveCount(5))}）`)
      t.between(b(w, 'enemiesAlive'), tt.stress.maxAlive - 60, tt.stress.maxAlive, `稳态：在场敌人 ${String(b(w, 'enemiesAlive'))} ∈ [maxAlive − 60, maxAlive = ${String(tt.stress.maxAlive)}]（同屏几百实体；每波补满到上限、波间被杀掉几十只）`)
      t.eq(b(w, 'kills') + b(w, 'enemiesAlive') + b(w, 'hits'), b(w, 'spawned'), '对账：击杀 + 存活 + 自毁 = 生成（上限截断后仍成立）')
      const uncapped = Array.from({ length: 8 }, (_x, k) => waveCount(k)).reduce((a, n) => a + n, 0)
      t.lt(b(w, 'spawned'), uncapped, `累计生成 ${String(b(w, 'spawned'))} < 未截断的 ${String(uncapped)}`)
      t.eq(b(w, 'shots'), 3 * Math.floor(1000 / tt.bullet.cooldown), `子弹三向：1000 tick 每 ${String(tt.bullet.cooldown)} tick 一轮 × 3 = ${String(3 * Math.floor(1000 / tt.bullet.cooldown))} 发（×3）`)
      t.gte(b(w, 'bulletHits'), b(w, 'kills'), '子弹打进虫堆立即命中：命中 ≥ 击杀')
      t.eq([b(w, 'hits'), b(w, 'hp')], [0, tt.player.hp], '压力模式玩家无敌：负载不会因死亡掉下来')
      t.gt(b(w, 'kills'), 0, '自动瞄准仍在杀')
      const fs = t.frameStats()
      t.eq(fs.visible, fs.total, '压力下全部可见（没有剔除）')
      t.eq(fs.total, w.count(Visual), '可见 + 剔除 = 候选总数 = Visual 组件数')
      t.visibleAtLeast(tt.stress.maxAlive - 60, `绘制条目 ≥ ${String(tt.stress.maxAlive - 60)}（实际 ${fs.visible}）`)
      t.noErrors('1000 tick × 480 实体无异常')
    },
  }),
]
