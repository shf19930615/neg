import { rectFromCenter, v2, type Rect, type Vec2 } from '../core/math'
import { defineComponent, defineSystem, type EntityId, type System, type World } from '../world'

/**
 * 相机（L0 纯数据 + 纯数学）：相机是实体上的 Camera 组件，参与哈希；
 * activeCamera 取优先级最高的；跟随用帧率无关的指数平滑；钳位考虑视口与缩放。
 * 表现层（render-pixi）把 activeCamera 的变换应用到世界层；多相机合成（scissor）属于表现层。
 */

export interface CameraData {
  /** 相机中心（世界坐标） */
  x: number
  y: number
  zoom: number
  /** 归一化视口（相对设计尺寸），(0,0,1,1) = 全屏 */
  vx: number
  vy: number
  vw: number
  vh: number
  /** 越大越后画（活动相机 = 最大优先级） */
  priority: number
  /** 跟随目标实体（Tag/EntityId；-1 = 不跟随） */
  target: EntityId
  /** 平滑系数（越大跟得越紧；0 = 硬跟随） */
  smooth: number
  /** 世界边界钳位（null = 不钳位） */
  bounds: Rect | null
}

export const Camera = defineComponent<CameraData>('Camera', (i) => ({ x: 0, y: 0, zoom: 1, vx: 0, vy: 0, vw: 1, vh: 1, priority: 0, target: -1, smooth: 8, bounds: null, ...i }))

/** 帧率无关跟随：相机中心向目标做指数平滑 */
export function cameraFollow(cam: CameraData, tx: number, ty: number, dt: number): void {
  if (cam.smooth <= 0) {
    cam.x = tx
    cam.y = ty
    return
  }
  const k = 1 - Math.exp(-cam.smooth * dt)
  cam.x += (tx - cam.x) * k
  cam.y += (ty - cam.y) * k
}

/** 把相机钳在世界边界内（考虑视口与缩放）；边界比视图小则居中 */
export function clampCamera(cam: CameraData, viewW: number, viewH: number): void {
  const b = cam.bounds
  if (!b) return
  const halfW = (viewW * cam.vw) / 2 / cam.zoom
  const halfH = (viewH * cam.vh) / 2 / cam.zoom
  if (b.w <= halfW * 2) cam.x = b.x + b.w / 2
  else cam.x = Math.max(b.x + halfW, Math.min(b.x + b.w - halfW, cam.x))
  if (b.h <= halfH * 2) cam.y = b.y + b.h / 2
  else cam.y = Math.max(b.y + halfH, Math.min(b.y + b.h - halfH, cam.y))
}

/** 世界 → 屏幕（设计坐标；视口左上 = (vx·W, vy·H)） */
export function worldToScreen(cam: CameraData, viewW: number, viewH: number, x: number, y: number): Vec2 {
  const ox = cam.vx * viewW + (cam.vw * viewW) / 2
  const oy = cam.vy * viewH + (cam.vh * viewH) / 2
  return v2(ox + (x - cam.x) * cam.zoom, oy + (y - cam.y) * cam.zoom)
}

/** 屏幕 → 世界 */
export function screenToWorld(cam: CameraData, viewW: number, viewH: number, sx: number, sy: number): Vec2 {
  const ox = cam.vx * viewW + (cam.vw * viewW) / 2
  const oy = cam.vy * viewH + (cam.vh * viewH) / 2
  return v2(cam.x + (sx - ox) / cam.zoom, cam.y + (sy - oy) / cam.zoom)
}

/** 相机可见的世界矩形（用于剔除） */
export function cullRect(cam: CameraData, viewW: number, viewH: number): Rect {
  const w = (cam.vw * viewW) / cam.zoom
  const h = (cam.vh * viewH) / cam.zoom
  return rectFromCenter(cam.x, cam.y, w, h)
}

/** 视口在屏幕上的矩形（设计坐标） */
export function viewportRect(cam: CameraData, viewW: number, viewH: number): Rect {
  return { x: cam.vx * viewW, y: cam.vy * viewH, w: cam.vw * viewW, h: cam.vh * viewH }
}

/** 活动相机：优先级最高者（平局取 id 小者） */
/** 相机集合里的一项（纯数据快照） */
export interface CameraEntry {
  id: EntityId
  cam: CameraData
}

/** 相机集合：按优先级降序（同优先级按 id 升序，确定性）；active = 第一个（主相机） */
export interface CameraSet {
  cameras: CameraEntry[]
  active: CameraEntry | null
  size: number
}

/** 全部相机，优先级降序 */
export function camerasOf(world: World): CameraEntry[] {
  const out: CameraEntry[] = []
  world.query(Camera, (id, cam) => {
    out.push({ id, cam })
  })
  return out.sort((a, b) => b.cam.priority - a.cam.priority || a.id - b.id)
}

/** 相机集合快照（表现层：主相机直接画，其余相机各画进自己的视口） */
export function cameraSet(world: World): CameraSet {
  const cameras = camerasOf(world)
  return { cameras, active: cameras[0] ?? null, size: cameras.length }
}

export function activeCamera(world: World): CameraEntry | null {
  return camerasOf(world)[0] ?? null
}

/** 相机系统（pre 阶段）：跟随目标 + 钳位 */
export function cameraSystem(viewW: number, viewH: number): System {
  return defineSystem('pre', 'camera', (world, dt) => {
    world.query(Camera, (_id, cam) => {
      if (cam.target >= 0) {
        const p = world.get(cam.target, { name: 'Position' } as never) as { x: number; y: number } | undefined
        if (p) cameraFollow(cam, p.x, p.y, dt)
      }
      clampCamera(cam, viewW, viewH)
    })
  })
}
