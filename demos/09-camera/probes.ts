import {
  Camera, Position, activeCamera, cameraFollow, cameraSet, camerasOf, cameraSystem, clampCamera, cullRect, defineProbe, screenToWorld, viewportRect, worldToScreen,
  type CameraData, type CameraEntry, type CameraSet, type Probe, type System, type World,
} from '@neg/engine'
import { findTagged } from '../_shared/kit'
import { placeCamera, tuning } from './demo'

interface S {
  cam: CameraData
}

const setup = (world: World): S => ({ cam: activeCamera(world)!.cam })

export const probes: Probe<S>[] = [
  defineProbe({
    id: 'priority_and_follow',
    ticks: 120,
    inputs: [{ f: 1, type: 'key', button: 'right', phase: 'down' }],
    setup,
    expect: (_s, t) => {
      const w = t.world
      const act = activeCamera(w)!
      t.eq(act.cam.priority, 2, '活动相机 = 优先级 2（主相机）')
      t.eq(w.count(Camera), 3, '三个相机实体：主 / 画中画 / 小地图')
      const set: CameraSet = cameraSet(w)
      const list: CameraEntry[] = camerasOf(w)
      t.eq(set.size, 3, 'cameraSet.size 3')
      t.truthy(list.length === 3 && list[0]!.id === set.active!.id && list.every((e, i) => e.id === set.cameras[i]!.id && e.cam === set.cameras[i]!.cam), 'camerasOf 与 cameraSet.cameras 同序同项（每次调用返回新数组，按 id / cam 比较）')
      t.eq(set.cameras.map((e) => e.cam.priority), [2, 1, 0], 'camerasOf / cameraSet 按优先级降序')
      t.truthy(set.active === set.cameras[0] && set.active.id === act.id, 'active = 第一个 = activeCamera')
      t.eq(w.blackboard.get('cameraCount'), 3, 'HUD cameraCount')
      const pid = findTagged(w, 'player')
      const p = w.get(pid, Position)!
      // 指数平滑的稳态滞后 = 速度 / smooth = 180 / 8 = 22.5
      t.near(Math.abs(act.cam.x - p.x), 180 / 8, 2, '稳态滞后 ≈ v / smooth = 22.5')
      t.gt(act.cam.x, 700, '玩家向右跑了，相机也跟着到了右侧')
      // 平滑收敛：距目标越来越小
      t.lt(Math.abs(act.cam.x - p.x), Math.abs(600 - p.x) / 10, '滞后远小于初始距离')
    },
  }),
  defineProbe({
    id: 'clamp_at_corner',
    ticks: 240,
    setup,
    expect: (_s, t) => {
      const w = t.world
      placeCamera(w, -10000, -10000)
      const act = activeCamera(w)!.cam
      t.eq([act.x, act.y], [200, 150], '钳到世界左上：半个视口 (200,150)')
      placeCamera(w, 10000, 10000)
      t.eq([activeCamera(w)!.cam.x, activeCamera(w)!.cam.y], [1000, 450], '钳到世界右下 (1200−200, 600−150)')
      act.zoom = 2
      placeCamera(w, 10000, 10000)
      t.eq([activeCamera(w)!.cam.x, activeCamera(w)!.cam.y], [1100, 525], 'zoom 2：半视口减半 → (1100, 525)')
      act.zoom = 1
      const cull: ReturnType<typeof cullRect> = cullRect(act, 400, 300)
      t.eq(cull, { x: 900, y: 375, w: 400, h: 300 }, 'cullRect 以相机为中心')
      t.eq(w.blackboard.get('cull'), [400, 150, 400, 300], 'HUD cull 是上一 tick 的（相机在 600,300 时）')
    },
  }),
  defineProbe({
    id: 'coordinates',
    ticks: 1,
    setup,
    expect: (s, t) => {
      const cam: CameraData = { ...s.cam, x: 100, y: 50, zoom: 2 }
      t.eq(worldToScreen(cam, 400, 300, 100, 50), { x: 200, y: 150 }, '世界中心 → 屏幕中心')
      t.eq(worldToScreen(cam, 400, 300, 110, 50), { x: 220, y: 150 }, 'zoom 2')
      t.eq(screenToWorld(cam, 400, 300, 220, 150), { x: 110, y: 50 }, '屏幕 → 世界（互逆）')
      const pip: CameraData = { ...cam, vx: 0.75, vy: 0, vw: 0.25, vh: 0.25, zoom: 0.5 }
      t.eq(viewportRect(pip, 400, 300), { x: 300, y: 0, w: 100, h: 75 }, 'viewportRect：右上角视口')
      const mp: CameraData = { ...Camera().data, vx: 0.75, vy: 0.02, vw: 0.23, vh: 0.1533333 }
      t.near(viewportRect(mp, 400, 300).h, 46, 0.01, 'tuning 的小地图视口：92×46 = 世界 1200×600 的比例')
      t.near(worldToScreen(mp, 400, 300, 0, 0).y, 29, 0.01, '小地图视口中心 (300+46, 6+23)')
      t.eq(t.world.blackboard.get('minimapRect'), [300, 6, 92, 46], 'HUD 小地图视口（tuning）')
      // 小地图装下整张世界：世界四角都落在视口框内（zoom × 世界尺寸 = 框）
      const tt0 = tuning(t.world)
      let miniCam: CameraData | null = null
      t.world.query(Camera, (_id, c) => {
        if (c.priority === 0) miniCam = c
      })
      t.near(miniCam!.zoom * tt0.world.w, 92, 0.01, '世界宽度 × zoom = 框宽 92')
      t.near(miniCam!.zoom * tt0.world.h, 46, 0.01, '世界高度 × zoom = 框高 46')
      t.eq([miniCam!.x, miniCam!.y], [tt0.world.w / 2, tt0.world.h / 2], '小地图相机对准世界中心')
      // 画中画跟着玩家（zoom 2）
      let pipCam: CameraData | null = null
      t.world.query(Camera, (_id, c) => {
        if (c.priority === 1) pipCam = c
      })
      const pl = t.world.get(findTagged(t.world, 'player'), Position)!
      t.eq([pipCam!.target, pipCam!.zoom], [findTagged(t.world, 'player'), 2], '画中画：target = 玩家，zoom 2')
      t.lt(Math.hypot(pipCam!.x - pl.x, pipCam!.y - pl.y), 2, '画中画相机跟在玩家身边')
      let mini = -1
      t.world.query(Camera, (id, c) => {
        if (c.priority === 0) mini = id
      })
      t.truthy(mini > 0, '小地图相机实体')
    },
  }),
  defineProbe({
    id: 'follow_math_and_hash',
    ticks: 1,
    setup,
    expect: (s, t) => {
      const a: CameraData = { ...s.cam, smooth: 8, x: 0, y: 0 }
      cameraFollow(a, 100, 0, 1 / 60)
      const one = a.x
      const b: CameraData = { ...s.cam, smooth: 8, x: 0, y: 0 }
      cameraFollow(b, 100, 0, 1 / 120)
      cameraFollow(b, 100, 0, 1 / 120)
      t.near(one, b.x, 1e-9, '帧率无关：一步 1/60 ≈ 两步 1/120')
      const hard: CameraData = { ...s.cam, smooth: 0 }
      cameraFollow(hard, 42, 7, 1 / 60)
      t.eq([hard.x, hard.y], [42, 7], 'smooth 0 = 硬跟随')
      const nb: CameraData = { ...s.cam, bounds: null, x: 12345 }
      clampCamera(nb, 400, 300)
      t.eq(nb.x, 12345, '无边界不钳位')
      const small: CameraData = { ...s.cam, bounds: { x: 0, y: 0, w: 100, h: 50 }, x: 999, y: 999 }
      clampCamera(small, 400, 300)
      t.eq([small.x, small.y], [50, 25], '边界比视图小 → 居中')
      const w = t.world
      const h1 = w.hash()
      s.cam.x += 0.5
      t.truthy(w.hash() !== h1, '相机是组件：进哈希')
      s.cam.x -= 0.5
      const sys: System = cameraSystem(400, 300)
      t.eq([sys.name, sys.stage], ['camera', 'pre'], 'cameraSystem 在 pre 阶段')
    },
  }),
]
