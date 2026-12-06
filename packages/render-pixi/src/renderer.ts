import { Application, Container, Graphics, RenderTexture, Sprite, Text as PixiText, type IApplicationOptions } from 'pixi.js'
import { buildFrame, cameraSet, Collider, UiRect, type CameraSet, type EntityId, type FrameStats, type VisualRegistry, type VisualSpec, type World } from '@neg/engine'
import { TileLayerViews, type TilePalette } from './tiles'
import { ParticleViews } from './particles'
import type { Renderer } from '@neg/platform'
import { circleTexture, TextureStore } from './textures'

/**
 * PixiJS v7 后端。只做一件事：读 L0 状态（按 alpha 插值）→ 显示对象 → app.render()。
 * - world 层 / screen 层（HUD，不随相机）；多相机：主相机直接画，其余相机各渲染进 RenderTexture 贴到自己的视口
 * - 批次数 = batch 插件 flush 次数（可测的 draw call 代理指标）
 * - fx（震屏）只在 enableFx 时生效；截图 / 确定性模式关闭
 */

export type { VisualSpec, VisualRegistry } from '@neg/engine'

export interface PixiRendererOptions {
  visuals: VisualRegistry
  width: number
  height: number
  background?: number
  enableFx?: boolean
  textures?: TextureStore
  resolution?: number
  /** 瓦片调色板（TileLayer 实体） */
  tiles?: TilePalette
}

export interface RenderStats {
  views: number
  visible: number
  batches: number
  culled: number
  texts: number
}

type CameraDataLike = { x: number; y: number; zoom: number; vx: number; vy: number; vw: number; vh: number }

interface View {
  display: Container
  key: string
  spec: VisualSpec
  sizeKey: string
  /** 规格尺寸 / 纹理尺寸（圆形共享纹理按直径缩放）；精灵 / 文字 / 图形 = 1 */
  baseScaleX: number
  baseScaleY: number
  /** 当前显示的文字（变更时原地改 PixiText.text，不重建视图） */
  text: string
}

function sizeOf(spec: VisualSpec, collider: { w: number; h: number; r: number } | undefined, ui: { w: number; h: number } | undefined, r0: number, w0: number, h0: number): { w: number; h: number; r: number } {
  if (spec.type === 'circle') {
    const r = spec.radius ?? (collider && collider.r > 0 ? collider.r : r0)
    return { w: r * 2, h: r * 2, r }
  }
  // 矩形视图：spec 尺寸 → 控件矩形（UiRect，面板 / 按钮按布局画）→ Collider（调试画碰撞盒）→ 默认。
  // 精灵不走这里（见 sync：不看 Collider）
  const w = spec.w ?? ui?.w ?? (collider && collider.w > 0 ? collider.w : w0)
  const h = spec.h ?? ui?.h ?? (collider && collider.h > 0 ? collider.h : h0)
  return { w, h, r: 0 }
}

export class PixiRenderer implements Renderer {
  app: Application | null = null
  readonly textures: TextureStore
  private readonly worldLayer = new Container()
  private readonly screenLayer = new Container()
  private readonly views = new Map<EntityId, View>()
  private particles!: ParticleViews
  private readonly seen = new Set<EntityId>()
  private readonly opts: PixiRendererOptions
  private batches = 0
  private shakeFrames = 0
  private shakeMag = 0
  private camX = 0
  private camY = 0
  private tileViews!: TileLayerViews
  /** 非主相机的视口：世界层渲染进 RenderTexture，再贴到屏幕层对应视口 */
  private readonly subViews = new Map<EntityId, { sprite: Sprite; frame: Graphics; rt: RenderTexture; w: number; h: number }>()
  private lastStats: RenderStats = { views: 0, visible: 0, batches: 0, culled: 0, texts: 0 }
  private frameStats: FrameStats = { total: 0, visible: 0, culled: 0, world: 0, screen: 0, texts: 0 }
  get tiles(): TileLayerViews {
    return this.tileViews
  }
  /** 粒子视图（表现层；数据来自 L0 的 particlesOf） */
  get particleViews(): ParticleViews {
    return this.particles
  }
  /** 剔除余量（px）；Infinity = 关闭剔除（demo 开关用） */
  cullMargin = 96

  constructor(opts: PixiRendererOptions) {
    this.opts = opts
    this.textures = opts.textures ?? new TextureStore()
  }

  async init(canvas: HTMLCanvasElement): Promise<void> {
    const options: Partial<IApplicationOptions> = {
      view: canvas,
      width: this.opts.width,
      height: this.opts.height,
      background: this.opts.background ?? 0x1a1d23,
      antialias: true,
      resolution: this.opts.resolution ?? 1,
      autoDensity: true,
    }
    const app = new Application(options)
    app.ticker.stop()
    app.stage.addChild(this.worldLayer, this.screenLayer)
    this.worldLayer.sortableChildren = true
    this.screenLayer.sortableChildren = true
    this.textures.attach(app.renderer)
    this.tileViews = new TileLayerViews(this.worldLayer, this.opts.tiles)
    this.particles = new ParticleViews(this.worldLayer, circleTexture())
    // 批次计数：包裹 batch 插件的 flush（每次 flush = 一次批量提交）
    const plugins = (app.renderer as unknown as { plugins: Record<string, { flush(): void }> }).plugins
    const batch = plugins['batch']
    if (batch) {
      const original = batch.flush.bind(batch)
      batch.flush = () => {
        this.batches++
        original()
      }
    }
    this.app = app
    await Promise.resolve()
  }

  sync(world: World, alpha: number): void {
    const app = this.app
    if (!app) return
    this.seen.clear()
    this.batches = 0
    // 多相机：剔除要覆盖所有相机的可见集合（并集）→ 不剔除；单相机：按 cullMargin 剔除
    const set0 = cameraSet(world)
    const frame = buildFrame(world, set0.active?.cam ?? null, this.opts.width, this.opts.height, alpha, set0.size > 1 ? 1e9 : this.cullMargin)
    for (const item of frame.items) {
      this.seen.add(item.id)
      const spec = this.opts.visuals[item.key]
      if (!spec) continue // 未注册的视觉键：不画
      const collider = world.get(item.id, Collider)
      const ui = world.get(item.id, UiRect)
      const text = item.text ?? ''
      // 精灵的画法尺寸只认 spec.w/h 与控件矩形（UiRect），不看 Collider：碰撞盒常常比美术大 / 小。
      // 曾对精灵也走 Collider 回退：带 32×32 碰撞盒、没写 w/h 的 16×16 装饰星被画成 2 倍大（三游戏适合度回归抓到）
      const spriteW = spec.type === 'sprite' ? (spec.w ?? ui?.w) : undefined
      const spriteH = spec.type === 'sprite' ? (spec.h ?? ui?.h) : undefined
      const size = spec.type === 'sprite' ? { w: spriteW ?? 0, h: spriteH ?? 0, r: 0 } : sizeOf(spec, collider, ui, 16, 32, 32)
      // 重建键不含文字内容：文字变了只改 PixiText.text（Pixi 只在字符串真的变了时重新栅格化）。
      // 曾把 text 放进键 → HUD 文字每 tick 变一次就销毁 + 新建一个 Text（canvas 栅格化 + 纹理上传 + GC）：
      // 几百实体的游戏里 HUD 一行就吃掉一半帧预算（T3 swarm-arena / climb-peak）
      const sizeKey = `${spriteW ?? size.w}x${spriteH ?? size.h}|${item.textSize}|${item.textColor}`
      let view = this.views.get(item.id)
      if (!view || view.key !== item.key || view.spec !== spec || view.sizeKey !== sizeKey) {
        if (view) view.display.destroy()
        view = this.makeView(item.key, spec, size, sizeKey, text, item.textSize, item.textColor)
        this.views.set(item.id, view)
      } else if (view.text !== text) {
        view.text = text
        if (view.display instanceof PixiText) view.display.text = text
      }
      const layer = item.space === 'screen' ? this.screenLayer : this.worldLayer
      if (view.display.parent !== layer) layer.addChild(view.display)
      view.display.position.set(item.x, item.y)
      view.display.rotation = item.rotation
      view.display.scale.set(item.scaleX * view.baseScaleX, item.scaleY * view.baseScaleY)
      view.display.zIndex = item.z
    }
    this.frameStats = frame.stats
    for (const [id, view] of this.views) {
      if (!this.seen.has(id)) {
        view.display.destroy()
        this.views.delete(id)
      }
    }
    let shakeX = 0
    let shakeY = 0
    if (this.shakeFrames > 0) {
      this.shakeFrames--
      // eslint-disable-next-line no-restricted-properties -- 表现层震屏不影响 L0；deterministic 模式 enableFx=false 不会到这里
      shakeX = (Math.random() * 2 - 1) * this.shakeMag
      // eslint-disable-next-line no-restricted-properties -- 同上
      shakeY = (Math.random() * 2 - 1) * this.shakeMag
    }
    this.tileViews.sync(world, this.opts.width, this.opts.height)
    this.particles.sync(world)
    // 相机：主相机直接画到画布；其余相机各渲染进自己的视口（RenderTexture 合成 —— 不依赖 GL viewport/scissor，SwiftShader 下稳定）
    const set = set0
    this.syncSubCameras(set)
    this.applyCamera(set.active?.cam ?? null, shakeX, shakeY)
    app.render()
    const fs = this.frameStats
    this.lastStats = { views: this.views.size, visible: fs.visible, batches: this.batches, culled: fs.culled, texts: fs.texts }
  }

  private makeView(key: string, spec: VisualSpec, size: { w: number; h: number; r: number }, sizeKey: string, text: string, textSize: number, textColor: number): View {
    let display: Container
    let baseScaleX = 1
    let baseScaleY = 1
    if (spec.type === 'text') {
      const t = new PixiText(text, { fontFamily: spec.font ?? 'monospace', fontSize: spec.size ?? textSize, fill: spec.color ?? textColor })
      t.anchor.set(spec.anchor ?? 0.5)
      display = t
    } else if (spec.type === 'sprite') {
      const sprite = new Sprite(this.textures.get(spec.texture ?? key))
      sprite.anchor.set(0.5)
      sprite.tint = spec.tint ?? 0xffffff
      // 规格给了 w/h（或控件矩形）才缩放；没给 = 纹理原尺寸。baseScale = 目标尺寸 ÷ 纹理尺寸，sync 每 tick 按它重设 scale
      // （曾漏 → sprite 的 w/h 被忽略，永远画纹理原尺寸；三游戏适合度测试抓到）
      if (size.w > 0 && size.h > 0) {
        sprite.width = size.w
        sprite.height = size.h
      }
      baseScaleX = sprite.scale.x
      baseScaleY = sprite.scale.y
      display = sprite
    } else if (spec.type === 'circle') {
      // 圆：共享圆形纹理的 Sprite（tint 着色、按直径缩放；描边 = 底下一个更大的同色圆）—— 几百个运动的圆进一个批次。
      // 曾每个圆一个 Graphics（各自一份几何体）：neg stress ×20（200 个球）在 SwiftShader 下掉到 30 fps，而 950 个 Sprite 精灵 60 fps
      const tex = circleTexture()
      const fill = new Sprite(tex)
      fill.anchor.set(0.5)
      fill.tint = spec.color
      if (spec.stroke === undefined) {
        display = fill
      } else {
        display = new Container()
        const stroke = new Sprite(tex)
        stroke.anchor.set(0.5)
        stroke.tint = spec.stroke
        const k = (size.r * 2 + (spec.strokeWidth ?? 2) * 2) / (size.r * 2)
        stroke.scale.set(k, k)
        display.addChild(stroke, fill)
      }
      baseScaleX = baseScaleY = (size.r * 2) / tex.width
    } else {
      const g = new Graphics()
      g.beginFill(spec.color)
      g.drawRect(-size.w / 2, -size.h / 2, size.w, size.h)
      g.endFill()
      if (spec.stroke !== undefined) {
        g.lineStyle(spec.strokeWidth ?? 2, spec.stroke)
        g.drawRect(-size.w / 2, -size.h / 2, size.w, size.h)
      }
      display = g
    }
    return { display, key, spec, sizeKey, baseScaleX, baseScaleY, text }
  }

  /** 纹理 / 视觉注册表在首帧之后才就位时调用：销毁全部缓存视图，下一帧按新纹理重建 */
  refresh(): void {
    for (const view of this.views.values()) view.display.destroy()
    this.views.clear()
  }

  /** 主相机 → 世界层变换（视口 = 整个画布） */
  private applyCamera(cam: CameraDataLike | null, shakeX: number, shakeY: number): void {
    if (cam) {
      const cx = cam.vx * this.opts.width + (cam.vw * this.opts.width) / 2
      const cy = cam.vy * this.opts.height + (cam.vh * this.opts.height) / 2
      this.worldLayer.scale.set(cam.zoom)
      this.camX = cx - cam.x * cam.zoom
      this.camY = cy - cam.y * cam.zoom
    } else {
      this.worldLayer.scale.set(1)
      this.camX = 0
      this.camY = 0
    }
    this.worldLayer.position.set(this.camX + shakeX, this.camY + shakeY)
  }

  /** 非主相机：世界层按该相机变换渲染进 RenderTexture，贴到屏幕层的视口位置（带外框） */
  private syncSubCameras(set: CameraSet): void {
    const app = this.app
    if (!app) return
    const seen = new Set<EntityId>()
    for (const entry of set.cameras.slice(1)) {
      seen.add(entry.id)
      const c = entry.cam
      const w = Math.max(1, Math.round(c.vw * this.opts.width))
      const h = Math.max(1, Math.round(c.vh * this.opts.height))
      let v = this.subViews.get(entry.id)
      if (!v || v.w !== w || v.h !== h) {
        if (v) {
          v.sprite.destroy()
          v.frame.destroy()
          v.rt.destroy(true)
        }
        const rt = RenderTexture.create({ width: w, height: h, resolution: 1 })
        const sprite = new Sprite(rt)
        sprite.zIndex = -10 // 屏幕层里：HUD 之下
        const frame = new Graphics()
        frame.zIndex = -9
        this.screenLayer.addChild(sprite, frame)
        v = { sprite, frame, rt, w, h }
        this.subViews.set(entry.id, v)
      }
      // 该相机的变换：视口原点 = RenderTexture 左上
      this.worldLayer.scale.set(c.zoom)
      this.worldLayer.position.set(w / 2 - c.x * c.zoom, h / 2 - c.y * c.zoom)
      app.renderer.render(this.worldLayer, { renderTexture: v.rt, clear: true })
      v.sprite.position.set(Math.round(c.vx * this.opts.width), Math.round(c.vy * this.opts.height))
      v.frame.clear().lineStyle(1, 0x93c5fd, 0.8).drawRect(v.sprite.x - 0.5, v.sprite.y - 0.5, w + 1, h + 1)
    }
    for (const [id, v] of this.subViews) {
      if (seen.has(id)) continue
      v.sprite.destroy()
      v.frame.destroy()
      v.rt.destroy(true)
      this.subViews.delete(id)
    }
  }

  /** 震屏（纯表现）。deterministic / 截图模式下无效。 */
  shake(magnitude: number, frames = 10): void {
    if (!this.opts.enableFx) return
    this.shakeMag = magnitude
    this.shakeFrames = frames
  }

  resize(w: number, h: number): void {
    this.app?.renderer.resize(w, h)
  }

  destroy(): void {
    for (const view of this.views.values()) view.display.destroy()
    this.views.clear()
    this.tileViews.destroy()
    this.particles.destroy()
    for (const v of this.subViews.values()) {
      v.sprite.destroy()
      v.frame.destroy()
      v.rt.destroy(true)
    }
    this.subViews.clear()
    this.app?.destroy(true, { children: true })
    this.app = null
  }

  /** 最近一帧的渲染统计 */
/** 场景树里的显示对象总数（neg stress 的 soak：长跑不增长 = 没有视图泄漏） */
  get nodeCount(): number {
    const stage = this.app?.stage
    if (!stage) return 0
    let n = 0
    const walk = (c: { children: unknown[] }): void => {
      n++
      for (const ch of c.children as Array<{ children: unknown[] }>) walk(ch)
    }
    walk(stage as unknown as { children: unknown[] })
    return n
  }

  stats(): RenderStats {
    return this.lastStats
  }
}
