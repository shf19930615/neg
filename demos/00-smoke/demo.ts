import { Position, Text, Visual, Tag, Velocity, defineScene, defineSystem, type World } from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { round3, wrap } from '../_shared/kit'
import type { TuningData } from './content'
import { bots } from './bots'
import { probes } from './probes'
import { view } from './view'

/**
 * 00-smoke —— harness 冒烟：平台层（WebPlatform / startGame / FixedStepLoop）、
 * 渲染后端（PixiRenderer / TextureStore）、内容层（zod schema / vite 插件）。
 * 一个向右滚动并自转的方块 + 一个静态圆 + 一个屏幕空间棋盘格精灵。bot 按住右键让它更快。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

export const scene = defineScene({
  name: 'smoke',
  systems: [
    defineSystem('sim', 'spin', (world, dt) => {
      const spin = tuning(world).rect.spin
      world.query(Visual, (_id, v) => {
        if (v.key === 'rect') v.rotation += spin * dt
      })
    }),
    defineSystem('sim', 'move', (world, dt) => {
      const t = tuning(world)
      const speed = t.rect.speed * (world.input.axes.x > 0 ? 2 : 1)
      world.query(Position, Velocity, (_id, p, v) => {
        v.vx = speed
        p.x = wrap(p.x + v.vx * dt, t.view.w)
      })
    }),
    defineSystem('cleanup', 'stats', (world) => {
      world.query(Position, Visual, Tag, (_id, p, v, tag) => {
        if (tag.value !== 'rect') return
        world.blackboard.set('rotation', round3(v.rotation))
        world.blackboard.set('rectX', round3(p.x))
      })
    }),
  ],
  setup(world) {
    const t = tuning(world)
    world.spawnFrom('rect', { Position: { x: 0, y: 60 }, Velocity: { vx: t.rect.speed, vy: 0 } })
    world.spawnFrom('circle', { Position: { x: t.circle.x, y: t.circle.y }, Collider: { r: t.circle.r } })
    world.spawn(Visual({ key: 'checker', z: 5, space: 'screen' }), Position({ x: 16, y: 16 }), Tag({ value: 'badge' }))
    // 位图字体：字形来自 data/fonts.yaml（内容层）→ parseFontFile → 壳的字体表 → bitmapText 视图按 font 取
    world.spawn(Visual({ key: 'mini', z: 5, space: 'screen' }), Position({ x: 16, y: 270 }), Text({ text: 'ok-1', size: 0, color: 0x4ade80, dx: 0, dy: 0 }), Tag({ value: 'miniText' }))
  },
})

export const demo: DemoDef = {
  id: '00-smoke',
  title: 'Smoke：平台层 + 渲染后端 + 内容层',
  modules: ['@neg/platform', '@neg/render-pixi', '@neg/content', '@neg/content/vite'],
  // smoke = harness demo：浏览器壳 @neg/shell（packages/shell/src：WebPlatform / startGame / PixiRenderer 的真实接线）计入覆盖 —— 它就是这个 demo 页面的实现
  includes: ['../../packages/shell/src/shell.ts', '../../packages/shell/src/hud.ts', '../../packages/shell/src/panel.ts', '../../packages/shell/src/guide.ts'],
  scene,
  view,
  viewSize: { w: 400, h: 300 },
  background: 0x1a1d23,
  bots,
  probes,
  // 平衡闭环标准参数：design/constraints.ts 的区间以 runs 5 × 600 tick 的报告为依据
  // 页面验收指南（壳渲染"应看到 / 试一试"，功能验收一键跑 probes）
  guide: {
    shouldSee: ['画布：一个自转的方块、一个静止的圆、一个棋盘格精灵', '右侧 HUD：tick 每帧 +1（固定步长）、hash 随状态变化、batches 1–2', '「API 覆盖」面板：platform / render-pixi / content 全 ✓'],
    try: [
      {
        do: '看 2 秒',
        expect: '方块持续自转、圆不动、控制台无报错',
      },
      {
        do: '点「运行 2 个 probe」',
        expect: '全 ✓：主循环 60 帧无异常、两次运行哈希一致',
      },
    ],
    notes: 'harness：验证 startGame / WebPlatform / FixedStepLoop / PixiRenderer / negContent 的接线。',
  },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 120, seed: 1, bot: 'spinner' },
}
