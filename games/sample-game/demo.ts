import { Position, SilentAudio, Tag, Visual, attachAudio, audioSystem, clamp, defineScene, defineSystem, requestSfx, runForge, sliceSheet, type ForgeSpec, type PixelBuffer, type World } from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { bots } from './bots'
import { generators } from './forge'
import { probes } from './probes'
import { view } from './view'
import type { TuningData } from './content'

/**
 * sample-game —— Sample: 脚手架自检
 * 脚手架：方向键 / AD 移动玩家去吃金币（空格播放锻造出的 pickup 音效）。
 * 把它改成你的游戏：系统在 demo.ts，数值在 data/tuning.yaml，美术 / 音效走 data/forge.yaml（neg assets gen）。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

/** 像素读取（探针 / 壳）：forge 产出的 player / coin */
export function pixelsOf(world: World, key: string): PixelBuffer | undefined {
  return (world.blackboard.get('_pixels') as Map<string, PixelBuffer>).get(key)
}

export const scene = defineScene({
  name: 'sample-game',
  systems: [
    defineSystem('sim', 'player', (world, dt) => {
      const t = tuning(world)
      world.query(Position, Tag, (_id, p, tag) => {
        if (tag.value !== 'player') return
        p.x = clamp(p.x + world.input.axes.x * t.player.speed * dt, 12, t.view.w - 12)
        if (world.input.pressed.a) requestSfx(world, 'pickup')
      })
    }),
    defineSystem('post', 'coins', (world) => {
      // 吃金币：玩家与金币重叠 → despawn + 计数（先收集再销毁：query 回调里不 despawn）
      const t = tuning(world)
      const eaten: number[] = []
      world.query(Position, Tag, (_pid, p, tag) => {
        if (tag.value !== 'player') return
        world.query(Position, Tag, (cid, c, ctag) => {
          if (ctag.value === 'coin' && Math.hypot(c.x - p.x, c.y - p.y) < t.player.radius + t.coin.radius) {
            eaten.push(cid)
            requestSfx(world, 'pickup')
          }
        })
      })
      for (const id of eaten) world.despawn(id)
      world.blackboard.set('score', Number(world.blackboard.get('score') ?? 0) + eaten.length)
    }),
    // 两帧眨眼：每 30 tick 换一帧（表现态：Visual.key 由 tick 决定，确定性）
    defineSystem('sim', 'animate', (world) => {
      const frame = Math.floor(world.tick / 30) % 2
      world.query(Position, Tag, (id, _p, tag) => {
        if (tag.value === 'player') {
          const v = world.get(id, Visual)
          if (v) v.key = 'player_' + frame
        }
      })
    }),
    defineSystem('cleanup', 'stats', (world) => {
      world.query(Position, Tag, (_id, p, tag) => {
        if (tag.value === 'player') world.blackboard.set('x', Math.round(p.x * 1000) / 1000)
      })
      world.blackboard.set('coinsLeft', (world.blackboard.get('_coinIds') as number[]).filter((id) => world.alive(id)).length)
    }),
    // 音频：L0 只请求（requestSfx），audioSystem 决定交付（无头 = SilentAudio 日志；浏览器壳换成 WebAudio）；首次按键解锁
    audioSystem(),
  ],
  isOver: (world) => world.blackboard.get('score') === 3,
  setup(world) {
    const t = tuning(world)
    attachAudio(world, new SilentAudio())
    // 资产：forge.yaml → 生成 → 探针 / 预算（neg assets gen 落盘的就是这份输出；页面从 assets/ 换入）
    const forge = runForge(world.data.get<ForgeSpec>('forge')!, { imageGens: generators, review: false })
    world.blackboard.set('_forge', forge)
    const pixels = new Map<string, PixelBuffer>()
    for (const img of forge.images) {
      // 多帧精灵表切成单帧（player_0 / player_1）：Visual.key 按 tick 切换；单图（coin）原样
      if (img.frames > 1) sliceSheet(img.buf, img.w / img.frames, img.h).forEach((f, i) => pixels.set(img.key + '_' + i, f))
      else pixels.set(img.key, img.buf)
    }
    world.blackboard.set('_pixels', pixels)
    world.blackboard.set('forgeAssets', forge.images.length + forge.audio.length)
    world.blackboard.set('forgeIssues', forge.issues.length)
    // 场景装饰：地面 + 标题 + 一排星星（画面不空白：截图健康检查要求色数 ≥ 8、墨水比 ≥ 0.5%）
    world.spawnFrom('ground', { Position: { x: t.view.w / 2, y: t.view.h - 10 } })
    world.spawnFrom('label', { Position: { x: 8, y: 16 }, Text: { text: 'Sample: 脚手架自检', size: 11, color: 0xcbd5e1, dx: 0, dy: 0 } })
    t.stars.forEach(([x, y], i) => world.spawnFrom('star', { Position: { x, y }, Visual: { key: i % 2 ? 'star' : 'starWarm' } }))
    world.spawnFrom('player', { Position: { x: t.player.x, y: t.view.h / 2 } })
    const coinIds = t.coins.map(([x, y]) => world.spawnFrom('coin', { Position: { x, y }, Visual: { key: 'coin' } }))
    world.blackboard.set('_coinIds', coinIds)
    world.blackboard.set('score', 0)
  },
})

export const components = [] // 只用内置组件（Position / Visual / Tag）

export const demo: DemoDef = {
  id: 'sample-game',
  title: "Sample: 脚手架自检",
  modules: [], // 游戏不认领引擎模块（那是 demo 的职责）
  components,
  scene,
  view,
  viewSize: { w: 400, h: 300 },
  background: 0x0f1115,
  bots,
  probes,
  guide: {
    shouldSee: ['玩家（两帧眨眼的小人）在左侧（起点 x=40，垂直居中）', '三枚金币在同一高度排成一排', 'HUD：score / x / forge 资产数'],
    try: [
      { do: '按 → 或 D 往右走，碰到金币', expect: '金币消失，HUD score +1，播放 pickup 音效（首次按键解锁音频）' },
      { do: '按空格', expect: '播放 pickup 音效（演示 requestSfx）' },
      { do: '点「运行 probe」', expect: '移动 / 吃金币 / 快照回滚 全 ✓' },
    ],
  },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 120, seed: 1, bot: 'runner' },
}
