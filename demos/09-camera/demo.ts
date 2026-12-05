import {
  Camera, Position, Tag, Velocity, activeCamera, cameraSet, cameraSystem, clampCamera, cullRect, defineScene, defineSystem, screenToWorld, viewportRect, worldToScreen,
  type CameraData, type World,
} from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { findTagged, round3 } from '../_shared/kit'
import { bots } from './bots'
import { probes } from './probes'
import { view } from './view'
import type { TuningData } from './content'

/**
 * 09-camera —— 1200×600 的世界里撒 40 个点；主相机（优先级 1）用指数平滑跟随玩家并钳在世界边界内；
 * 小地图相机（优先级 0，右上角视口，zoom 0.12）与画中画相机（优先级 1，左下角视口，zoom 2，跟着右下角标记）：
 * render-pixi 把主相机直接画到画布，其余相机各渲染进 RenderTexture 贴到自己的视口（多相机合成）。
 * ↑↓ 缩放；玩家 ←→↑↓ 移动（WASD）。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

export const scene = defineScene({
  name: 'camera',
  systems: [
    cameraSystem(400, 300),
    defineSystem('pre', 'zoom', (world) => {
      const act = activeCamera(world)
      if (!act) return
      if (world.input.pressed.x) act.cam.zoom = Math.max(0.5, act.cam.zoom - 0.25)
      if (world.input.pressed.y) act.cam.zoom = Math.min(2, act.cam.zoom + 0.25)
    }),
    defineSystem('sim', 'player', (world, dt) => {
      const t = tuning(world)
      const id = findTagged(world, 'player')
      const p = world.get(id, Position)
      const v = world.get(id, Velocity)
      if (!p || !v) return
      v.vx = world.input.axes.x * t.player.speed
      v.vy = world.input.axes.y * t.player.speed
      p.x = Math.max(8, Math.min(t.world.w - 8, p.x + v.vx * dt))
      p.y = Math.max(8, Math.min(t.world.h - 8, p.y + v.vy * dt))
    }),
    defineSystem('cleanup', 'stats', (world) => {
      const t = tuning(world)
      const act = activeCamera(world)
      if (!act) return
      const cam: CameraData = act.cam
      const cul = cullRect(cam, t.view.w, t.view.h)
      world.blackboard.set('cam', [round3(cam.x), round3(cam.y), cam.zoom])
      world.blackboard.set('camZoom', cam.zoom)
      world.blackboard.set('cull', [round3(cul.x), round3(cul.y), round3(cul.w), round3(cul.h)])
      const pid = findTagged(world, 'player')
      const pp = world.get(pid, Position)!
      world.blackboard.set('lagDist', round3(Math.hypot(cam.x - pp.x, cam.y - pp.y))) // 跟随滞后（simulate 指标）
      const s = worldToScreen(cam, t.view.w, t.view.h, pp.x, pp.y)
      world.blackboard.set('playerScreen', [round3(s.x), round3(s.y)])
      let mini = -1
      world.query(Camera, (id, c) => {
        if (c.priority === 0) mini = id
      })
      const mcam = mini >= 0 ? world.get(mini, Camera) : undefined
      world.blackboard.set('minimapViewport', mcam ? [mcam.vx, mcam.vy, mcam.vw, mcam.vh] : null)
      const vp = mcam ? viewportRect(mcam, t.view.w, t.view.h) : null
      world.blackboard.set('minimapRect', vp ? [round3(vp.x), round3(vp.y), round3(vp.w), round3(vp.h)] : null)
      // 屏幕中心点反算回世界 = 相机中心
      const back = screenToWorld(cam, t.view.w, t.view.h, t.view.w / 2, t.view.h / 2)
      world.blackboard.set('centerBack', [round3(back.x), round3(back.y)])
    }),
  ],
  setup(world) {
    const t = tuning(world)
    const r = world.rng.stream('dots')
    for (let i = 0; i < t.dots; i++) world.spawnFrom('dot', { Position: { x: r.range(20, t.world.w - 20), y: r.range(20, t.world.h - 20) } })
    world.spawnFrom('marker', { Position: { x: 0, y: 0 } })
    world.spawnFrom('marker', { Position: { x: t.world.w - 40, y: t.world.h - 40 } })
    const player = world.spawnFrom('player')
    world.spawn(Camera({ priority: 2, target: player, smooth: t.main.smooth, zoom: t.main.zoom, bounds: { x: 0, y: 0, w: t.world.w, h: t.world.h }, x: 600, y: 300 }), Tag({ value: 'mainCam' }))
    const pp = world.get(player, Position)!
    world.spawn(Camera({ priority: 1, ...t.pip, target: player, smooth: 0, x: pp.x, y: pp.y }), Tag({ value: 'pipCam' })) // 硬跟随：放大 2 倍时平滑滞后会变成 45 px，玩家会跑到框边
    // 小地图：中心 = 世界中心，zoom 让整张世界正好装进视口框
    world.spawn(Camera({ priority: 0, ...t.minimap, x: t.world.w / 2, y: t.world.h / 2 }), Tag({ value: 'minimapCam' }))
    // 视口外框由 render-pixi 的多相机合成绘制（不再用黑色矩形占位）
    const vp = viewportRect({ ...Camera().data, ...t.minimap }, t.view.w, t.view.h)
    const pv = viewportRect({ ...Camera().data, ...t.pip }, t.view.w, t.view.h)
    world.blackboard.set('pipRect', [round3(pv.x), round3(pv.y), round3(pv.w), round3(pv.h)])
    void vp
    world.blackboard.set('cameraCount', cameraSet(world).size)
  },
})

/** 把相机硬设到某处并钳位（probe 用） */
export function placeCamera(world: World, x: number, y: number): void {
  const act = activeCamera(world)
  if (!act) return
  act.cam.x = x
  act.cam.y = y
  clampCamera(act.cam, 400, 300)
}

export const demo: DemoDef = {
  id: '09-camera',
  title: 'Camera：跟随 / 钳位 / 世界↔屏幕 / 优先级 / 剔除',
  modules: ['camera'],
  components: [Camera],
  scene,
  view,
  viewSize: { w: 400, h: 300 },
  background: 0x0f1115,
  bots,
  probes,
  // 平衡闭环标准参数：design/constraints.ts 的区间以 runs 5 × 600 tick 的报告为依据
  // 页面验收指南（壳渲染"应看到 / 试一试"，功能验收一键跑 probes）
  guide: {
    shouldSee: ['主视图：40 个蓝点 + 角落标记，黄色玩家（相机平滑跟随，略有滞后）', '右上角小地图：整张 1200×600 世界缩进 92×46 的框（玩家是中间的黄点），不裁切', '左下角画中画：跟着玩家放大 2 倍（主视图中心区域的放大镜）', 'HUD：cam / cull / lagDist / camZoom / cameras 3'],
    try: [
      {
        do: 'WASD 走到角落',
        expect: '主相机钳在世界边界内停下（HUD cam / cull）',
      },
      {
        do: '按 C / V（按钮 x / y）',
        expect: '缩小 / 放大 0.25（范围 0.5–2）',
      },
      {
        do: '跑动中看 HUD lagDist',
        expect: '稳态 ≈ 速度 / 平滑 = 22.5 px',
      },
    ],
  },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 90, seed: 1, bot: 'mover' },
}
