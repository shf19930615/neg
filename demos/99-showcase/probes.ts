import { Camera, Tag, Text, UiRect, defineProbe, type EntityId, type Probe, type World, type WorldSnapshot } from '@neg/engine'
import { tuning } from './demo'

interface S {
  snap: WorldSnapshot
}

const hold = (f: number) => ({ f, type: 'key' as const, button: 'a' as const, phase: 'down' as const })

const setup = (world: World): S => ({ snap: world.snapshot() })

function byTag(world: World, value: string): EntityId {
  let id: EntityId = -1
  world.query(Tag, (eid, tg) => {
    if (tg.value === value) id = eid
  })
  return id
}

function textOf(world: World, key: string): string {
  const texts = world.blackboard.get('_texts') as Record<string, number>
  return world.get(texts[key]!, Text)?.text ?? ''
}

export const probes: Probe<S>[] = [
  defineProbe({
    id: 'snapshot_restore_replay',
    ticks: 600,
    setup,
    inputs: [hold(1)],
    expect: (s, t) => {
      t.noErrors('600 tick 无异常')
      const hA = t.world.hash()
      const killsA = Number(t.world.blackboard.get('kills'))
      t.gt(killsA, 0, '守在中央连发也有击杀')
      // 回放验证：restore 到初始快照 → 同样的输入再跑 600 tick → 哈希一致（impacts / rng 流 / fx 都是哈希状态）
      t.world.restore(s.snap)
      t.eq(Number(t.world.blackboard.get('kills')), 0, 'restore 后回到初始')
      t.world.setInput({ buttons: { a: true } })
      for (let i = 0; i < 600; i++) t.world.step()
      t.eq(t.world.hash(), hA, '第二次 600 tick 的哈希与第一次一致')
      t.eq(Number(t.world.blackboard.get('kills')), killsA, '击杀数与第一次一致')
    },
  }),
  defineProbe({
    id: 'gameplay_600',
    ticks: 600,
    setup,
    inputs: [hold(1)],
    expect: (_s, t) => {
      const tt = tuning(t.world)
      const b = (k: string): number => Number(t.world.blackboard.get(k))
      t.eq(b('wave'), 3, '第 60 / 270 / 480 tick 各一波 → wave 3')
      t.eq(t.eventCount('wave'), 3, 'wave 事件 3 次')
      t.gte(b('shots'), Math.floor(600 / tt.player.fireCooldown) - 2, `连发 600 tick：shots ${b('shots')} ≈ 600 / 冷却`)
      t.gt(b('kills'), 0, '有击杀')
      t.gt(b('score'), 0, '有得分')
      t.eq(b('score') % 10, 0, '得分都是 10 的倍数')
      t.gte(b('bulletHits'), b('kills'), '每次击杀至少一次命中')
      t.gt(t.collisionPairCount('bullet', 'enemy'), 0, '子弹 × 敌人碰撞对')
      t.eq(b('bulletHits') <= t.collisionPairCount('bullet', 'enemy') + b('kills'), true, '命中数 ≤ 碰撞对数 + 击杀（tank 需多命中）')
      t.eq(b('hits') + b('hp') <= tt.player.hp + b('powerups'), true, '受击 + 当前血量 ≤ 初始血量 + 回血')
      t.truthy(b('kills') + b('escaped') <= 6 + 8 + 10, '击杀 + 漏网 ≤ 三波敌人总数（4+2·wave）')
      // 音频：播放 + 丢弃 = sfx 事件数；第一次按键解锁
      t.truthy(t.world.blackboard.get('audioUnlocked'), '按住 a 的第一步解锁')
      t.eq(b('audioPlayed') + b('audioDropped'), t.eventCount('sfx'), '播放 + 丢弃 = sfx 事件数')
      t.eq(b('audioDropped'), 0, '解锁后音量 > 0 → 全部交付')
      t.eq(t.world.blackboard.get('bgm'), 'theme', 'bgm 请求')
      t.eq(t.world.blackboard.get('audioVolume'), { master: 1, sfx: 0.8, music: 0.5 }, '音量来自 tuning')
      // 表现：相机变焦回落后为 1；HUD 文本
      let camZoom = 0
      t.world.query(Camera, (_id, c) => {
        camZoom = c.zoom
      })
      t.gte(camZoom, 1, 'zoom ≥ 1')
      t.lte(camZoom, 1 + tt.fx.zoomAmount, 'zoom ≤ 1 + zoomAmount')
      t.truthy(textOf(t.world, 'score').startsWith(`score ${b('score')}`), `HUD: ${textOf(t.world, 'score')}`)
      t.truthy(textOf(t.world, 'wave').includes(`wave ${b('wave')}`), `HUD: ${textOf(t.world, 'wave')}`)
      t.eq(textOf(t.world, 'banner'), '', '未结束：无横幅')
      t.falsy(t.world.blackboard.get('gameOver'), '未结束')
      // 实体数有界（出界 / 击杀的都已 despawn）
      t.lt(t.world.count(Tag), 120, '实体数有界')
    },
  }),
  defineProbe({
    id: 'game_over_flow',
    ticks: 400,
    setup: (world) => {
      // 血量设为 1，并让一只 dart 直冲玩家 → 必死
      world.blackboard.set('hp', 1)
      const px = 200
      const py = 260
      const id = world.spawnFrom('dart', { Position: { x: px, y: py - 70 }, Animator: { clip: 'spawn' } })
      world.blackboard.set(`_speed_${id}`, 40) // 70 px / 40 px/s ≈ 105 tick → 第一波（60）之后才死
      return { snap: world.snapshot() }
    },
    expect: (_s, t) => {
      const b = (k: string): number => Number(t.world.blackboard.get(k))
      t.eq(t.world.blackboard.get('gameOver'), true, '玩家死亡 → gameOver')
      t.between(b('overTick'), 80, 100, `overTick ${b('overTick')}`)
      t.lt(t.world.tick, 400, 'isOver → 提前停止')
      t.lte(t.world.tick, b('overTick') + 2, '停止发生在 gameOver 的同一两 tick 内')
      t.eq([b('hp'), b('hits')], [0, 1], 'hp 0，受击 1 次')
      t.eq(textOf(t.world, 'banner'), 'GAME OVER', '横幅文字')
      t.eq(t.world.blackboard.get('bgm'), null, 'bgm 停止请求')
      t.eq(b('audioPlayed'), 0, '没有手势 → 未解锁 → 没有播放')
      t.eq(b('audioDropped'), t.eventCount('sfx'), '全部丢弃 = sfx 事件数')
      t.falsy(t.world.blackboard.get('audioUnlocked'), '未解锁')
      for (let i = 0; i < 300; i++) t.world.step() // isOver 不拦 world.step：验证死亡后不再刷波
      t.eq(b('wave'), 1, '死亡（≈90 tick）后不再刷波：只有第 60 tick 的第一波')
      t.eq(b('powerupsSpawned'), 0, '死亡后也不再刷道具（第一个在 600 tick）')
    },
  }),
  defineProbe({
    id: 'powerups_and_ui',
    ticks: 900,
    setup,
    inputs: [
      hold(1),
      { f: 100, type: 'pointer', id: 1, phase: 'down', x: 132, y: 50 },
      { f: 101, type: 'pointer', id: 1, phase: 'up', x: 132, y: 50 },
      { f: 200, type: 'pointer', id: 2, phase: 'down', x: 86, y: 56 },
      { f: 205, type: 'pointer', id: 2, phase: 'move', x: 40, y: 56 },
      { f: 206, type: 'pointer', id: 2, phase: 'up', x: 40, y: 56 },
    ],
    expect: (_s, t) => {
      const tt = tuning(t.world)
      const b = (k: string): number => Number(t.world.blackboard.get(k))
      t.eq(b('powerupsSpawned'), 1, '第 600 tick 刷一个道具（位置随机）')
      t.between(b('powerups'), 0, 1, `收集到的道具 ${b('powerups')}（位置随机，守在中央未必接到）`)
      t.eq(b('restarts'), 1, '点击重开按钮 → restarts 1')
      t.truthy(t.world.blackboard.get('restartRequested'), 'restartRequested 标记（壳据此重载）')
      const vol = t.world.blackboard.get('audioVolume') as { master: number; sfx: number; music: number }
      const expectVol = (40 - tt.ui.slider.x) / tt.ui.slider.w
      t.near(vol.music, expectVol, 0.03, `拖动滑杆到 x=40 → music 音量 ${vol.music.toFixed(3)}`)
      t.eq(vol.master, 1, 'master 未动')
      const fillId = byTag(t.world, 'fill')
      t.eq(Math.round(t.world.get(fillId, UiRect)!.w), Math.round(tt.ui.slider.w * vol.music), '滑杆填充宽度 = 轨道宽 × 比例')
      t.eq(Math.round(tt.ui.slider.w * expectVol), Math.round(tt.ui.slider.w * vol.music), '音量比例与拖动位置一致')
      t.eq(b('audioPlayed') + b('audioDropped'), t.eventCount('sfx'), '播放 + 丢弃 = sfx 事件数')
      t.gt(b('shots'), 60, '全程连发')
    },
  }),
]
