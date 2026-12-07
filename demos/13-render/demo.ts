import { Camera, Emitter, Position, Tag, Text, Visual, activeCamera, buildFrame, cameraSystem, clamp, defineScene, defineSystem, particleSystem, type EntityId, type World } from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { findTagged } from '../_shared/kit'
import { bots } from './bots'
import { probes } from './probes'
import { view } from './view'
import type { TuningData } from './content'

/**
 * 13-render —— 120 个精灵铺满 800×600（比 400×300 视口大）+ 10 个文字标签 + 3 个屏幕层 HUD + hero（带火焰尾迹）。
 * 相机跟随 hero：buildFrame 的 culled / visible 随移动持续变化；页面按 C 关闭剔除（renderer.cullMargin）对比。
 * 每.tick 用 buildFrame 算一遍统计镜像进 blackboard（可无头断言）。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

export const HUD_TEXTS = ['NEG render', 'buildFrame: cull / sort / text', 'arrows move · C toggle cull (page)'] as const

export const scene = defineScene({
  name: '13-render',
  systems: [
    cameraSystem(400, 300),
    particleSystem(),
    defineSystem('sim', 'renderStats', (world, dt) => {
      const t = tuning(world)
      const hero = findTagged(world, 'hero')
      const p = world.get(hero, Position)!
      p.x = clamp(p.x + world.input.axes.x * t.hero.speed * dt, 16, t.field.w - 16)
      p.y = clamp(p.y + world.input.axes.y * t.hero.speed * dt, 16, t.field.h - 16)
      const cam = activeCamera(world)?.cam ?? null
      const frame = buildFrame(world, cam, t.view.w, t.view.h)
      const noCull = buildFrame(world, cam, t.view.w, t.view.h, 1, 1e9)
      const s = frame.stats
      world.blackboard.set('total', s.total)
      world.blackboard.set('visible', s.visible)
      world.blackboard.set('culled', s.culled)
      world.blackboard.set('texts', s.texts)
      world.blackboard.set('visibleNoCull', noCull.stats.visible)
      world.blackboard.set('drawn', frame.items.length)
      world.blackboard.set('camXY', [Math.round(cam?.x ?? 0), Math.round(cam?.y ?? 0)])
      const label = world.get(findTagged(world, 'heroLabel'), Text)
      if (label) label.text = `hero ${Math.round(p.x)},${Math.round(p.y)}`
      const bitmapLabel = world.get(findTagged(world, 'bitmapLabel'), Text)
      if (bitmapLabel) bitmapLabel.text = `TICK ${world.tick}`
      // 中文字模（zh12）：内容每 tick 变也只重排精灵
      const zh = world.get(findTagged(world, 'zhLabel'), Text)
      if (zh) zh.text = `精灵 ${s.visible}`
      const zhT = world.get(findTagged(world, 'zhTitle'), Text)
      if (zhT) zhT.text = '渲染'
      // HUD 文字（屏幕层）：显示本帧剔除统计
      let i = 0
      world.query(Text, (id, td) => {
        const v = world.get(id, Visual)
        if (v?.space !== 'screen') return
        if (world.get(id, Tag)?.value === 'zhTitle') return // 中文标题也是屏幕层，但不参与 HUD 轮换
        td.text = i === 0 ? `drawn ${s.visible} / ${s.total} · culled ${s.culled}` : i === 1 ? `texts ${s.texts} · batches see HUD` : HUD_TEXTS[2]!
        i++
      })
    }),
  ],
  setup(world) {
    const t = tuning(world)
    const f = t.field
    // 负载倍率（neg stress：?stress=L）：精灵数 ×L —— 网格每边 ×√L；L=8 ≈ 950 个精灵
    const L = world.data.has('stress') ? Math.max(1, world.data.get<number>('stress')) : 1
    const cols = Math.max(1, Math.round(f.cols * Math.sqrt(L)))
    const rows = Math.max(1, Math.round(f.rows * Math.sqrt(L)))
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        world.spawnFrom('orb', {
          Position: { x: (c + 0.5) * (f.w / cols), y: (r + 0.5) * (f.h / rows) },
          Visual: { key: 'orb', z: (c + r) % 2 === 0 ? f.zBase : f.zAlt },
        })
      }
    }
    // 逐实体着色 / 透明度（Visual.tint / Visual.alpha）：三个红色半透明的"幽灵"精灵 ——
    // 受击闪白、无敌变色、淡出不再靠换 key（视图重建）与缩放凑（T3 swarm-arena / climb-peak）
    for (let i = 0; i < 3; i++) {
      world.spawnFrom('orb', { Position: { x: 200 + i * 44, y: 290 }, Visual: { key: 'orb', z: 5, tint: 0xff0000, alpha: 0.5 } })
    }
    // 位图文字：字形来自 L0 的 3×5 字模（FONT_3X5）—— 无头 Chromium 没有中文字体也能画，内容每 tick 变也不重新栅格化
    world.spawnFrom('label', { Position: { x: 330, y: 432 }, Visual: { key: 'bitmap', z: 90 }, Text: { text: 'TICK 0', size: 0, color: 0x4ade80, dx: 0, dy: 0 }, Tag: { value: 'bitmapLabel' } })
    world.spawnFrom('zhTitle')
    world.spawnFrom('zhLabel', { Position: { x: 330, y: 410 }, Text: { text: '精灵 0', size: 0, color: 0x4ade80, dx: 0, dy: 0 } })
    for (let i = 0; i < t.labels; i++) {
      world.spawnFrom('label', {
        Position: { x: 40 + i * 76, y: 30 + i * 56 },
        Text: { text: `#${i}`, size: 10 + i, color: 0xcbd5e1, dx: 0, dy: 0 },
      })
    }
    HUD_TEXTS.forEach((text, i) => world.spawnFrom('hud', { Position: { x: 8, y: 12 + i * 14 }, Text: { text, size: 11, color: 0x93c5fd, dx: 0, dy: 0 } }))
    const hero = world.spawnFrom('hero', { Position: { x: t.hero.x, y: t.hero.y }, Emitter: { preset: 'fire', rate: t.hero.trailRate } })
    world.spawnFrom('label', {
      Position: { x: t.hero.x, y: t.hero.y - 18 },
      Text: { text: 'hero', size: 10, color: 0xfde68a, dx: 0, dy: 0 },
      Tag: { value: 'heroLabel' },
    })
    const camId = world.spawn(Camera({ target: hero, bounds: { x: 0, y: 0, w: f.w, h: f.h }, smooth: t.camera.smooth }))
    const cam = world.get(camId, Camera)!
    cam.x = t.hero.x
    cam.y = t.hero.y // 初始就对准 hero（否则前 1 s 从原点滑过来）
    world.blackboard.set('orbs', f.cols * f.rows)
    world.blackboard.set('camPriority', world.get(firstCamera(world), Camera)!.priority)
  },
})

function firstCamera(world: World): EntityId {
  let id: EntityId = -1
  world.query(Camera, (cid) => {
    if (id < 0) id = cid
  })
  return id
}

export const components = [Emitter, Camera]

export const demo: DemoDef = {
  id: '13-render',
  title: 'Render：buildFrame 剔除 / 排序 / 文字 / 120 精灵',
  modules: ['render', '@neg/render-pixi'],
  components,
  scene,
  view,
  viewSize: { w: 400, h: 300 },
  background: 0x0f1115,
  bots,
  probes,
  // 绘制预算（neg screenshot 实测 Pixi batches / buildFrame visible）：120 精灵 + 文字 + HUD 应在 4 个批次内
  // 平衡闭环标准参数：design/constraints.ts 的区间以 runs 5 × 600 tick 的报告为依据
  // 页面验收指南（壳渲染"应看到 / 试一试"，功能验收一键跑 probes）
  guide: {
    shouldSee: ['120 个棋盘精灵铺满 800×600 + 文字标签 + 左上三行 HUD + 带火焰尾迹的 hero + 下方三个红色半透明精灵（Visual.tint / alpha）', 'HUD：buildFrame 的 visible / culled / texts 与渲染器的 visible / batches'],
    try: [
      {
        do: '方向键移动',
        expect: '相机跟随，visible / culled 随位置变化',
      },
      {
        do: '按 C',
        expect: '关闭剔除：画面更满、L0 数字不变、batches 上升',
      },
      {
        do: '点「运行 probe」',
        expect: 'visible + culled = total、与 cullRect 手算一致、排序、插值、文字全 ✓',
      },
    ],
  },
  // T4 压力标准参数（neg stress）：×8 ≈ 950 个精灵；每帧成本 p50 2.0 / p95 2.8 ms、1 批次（2026-12-06；机器被占用时 5.3 / 6.3）。软件光栅化下的成本是真机上界
  stress: { level: 8, seconds: 10, soak: 30, bot: 'runner' },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 90, bot: 'runner', seed: 1, budget: { maxBatches: 4, minVisible: 20 } },
}
