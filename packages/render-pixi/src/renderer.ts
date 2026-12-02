import { Application, Container, Graphics, Sprite, Text as PixiText, type IApplicationOptions } from 'pixi.js'
import { activeCamera, buildFrame, Collider, UiRect, type EntityId, type FrameStats, type World } from '@neg/engine'
import { TileLayerViews, type TilePalette } from './tiles'
import { ParticleViews } from './particles'
import type { Renderer } from '@neg/platform'
import { TextureStore } from './textures'

/**
 * PixiJS v7 后端。只做一件事：读 L0 状态（按 alpha 插值）→ 显示对象 → app.render()。
 * - world 层 / screen 层（HUD，不随相机）
 * - 批次数 = batch 插件 flush 次数（可测的 draw call 代理指标）
 * - fx（震屏）只在 enableFx 时生效；截图 / 确定性模式关闭
 */

export type VisualSpec =
  | { type: 'circle'; color: number; radius?: number; stroke?: number; strokeWidth?: number }
  | { type: 'rect'; color: number; w?: number; h?: number; stroke?: number; strokeWidth?: number }
  | { type: 'sprite'; texture?: string; w?: number; h?: number; tint?: number }
  /** 文本视图：内容来自引擎 Text 组件；size 不填则用 Text.size；anchor 0.5 = 居中（默认），0 = 左上对齐（HUD） */
  | { type: 'text'; font?: string; color?: number; size?: number; w?: number; h?: number; anchor?: number }

export type VisualRegistry = Record<string, VisualSpec>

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

interface View {
  display: Graphics | Sprite | PixiText
  key: string
  spec: VisualSpec
  sizeKey: string
}

function sizeOf(spec: VisualSpec, collider: { w: number; h: number; r: number } | undefined, ui: { w: number; h: number } | undefined, r0: number, w0: number, h0: number): { w: number; h: number; r: number } {
  if (spec.type === 'circle') {
    const r = spec.radius ?? (collider && collider.r > 0 ? collider.r : r0)
    return { w: r * 2, h: r * 2, r }
  }
  // 控件（UiRect）按布局尺寸画；其次 spec 尺寸；再次 Collider；最后默认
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
    this.particles = new ParticleViews(this.worldLayer)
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
    const act0 = activeCamera(world)
    const frame = buildFrame(world, act0?.cam ?? null, this.opts.width, this.opts.height, alpha, this.cullMargin)
    for (const item of frame.items) {
      this.seen.add(item.id)
      const spec = this.opts.visuals[item.key]
      if (!spec) continue // 未注册的视觉键：不画
      const collider = world.get(item.id, Collider)
      const ui = world.get(item.id, UiRect)
      const text = item.text ?? ''
      const size = sizeOf(spec, collider, ui, 16, 32, 32)
      const sizeKey = `${size.w}x${size.h}|${item.textSize}|${item.textColor}|${text}`
      let view = this.views.get(item.id)
      if (!view || view.key !== item.key || view.spec !== spec || view.sizeKey !== sizeKey) {
        if (view) view.display.destroy()
        view = this.makeView(item.key, spec, size, text, item.textSize, item.textColor)
        this.views.set(item.id, view)
      }
      const layer = item.space === 'screen' ? this.screenLayer : this.worldLayer
      if (view.display.parent !== layer) layer.addChild(view.display)
      view.display.position.set(item.x, item.y)
      view.display.rotation = item.rotation
      view.display.scale.set(item.scaleX, item.scaleY)
      view.display.zIndex = item.z
    }
    this.frameStats = frame.stats
    for (const [id, view] of this.views) {
      if (!this.seen.has(id)) {
        view.display.destroy()
        this.views.delete(id)
      }
    }
    // 相机：活动相机的中心 / 缩放应用到世界层（屏幕层不受影响）
    const act = activeCamera(world)
    if (act) {
      const c = act.cam
      const cx = c.vx * this.opts.width + (c.vw * this.opts.width) / 2
      const cy = c.vy * this.opts.height + (c.vh * this.opts.height) / 2
      this.worldLayer.scale.set(c.zoom)
      this.camX = cx - c.x * c.zoom
      this.camY = cy - c.y * c.zoom
    } else {
      this.worldLayer.scale.set(1)
      this.camX = 0
      this.camY = 0
    }
    this.tileViews.sync(world, this.opts.width, this.opts.height)
    this.particles.sync(world)
    if (this.shakeFrames > 0) {
      this.shakeFrames--
      // eslint-disable-next-line no-restricted-properties -- 表现层震屏不影响 L0；deterministic 模式 enableFx=false 不会到这里
      const dx = (Math.random() * 2 - 1) * this.shakeMag
      // eslint-disable-next-line no-restricted-properties -- 同上
      const dy = (Math.random() * 2 - 1) * this.shakeMag
      this.worldLayer.position.set(this.camX + dx, this.camY + dy)
    } else {
      this.worldLayer.position.set(this.camX, this.camY)
    }
    app.render()
    const fs = this.frameStats
    this.lastStats = { views: this.views.size, visible: fs.visible, batches: this.batches, culled: fs.culled, texts: fs.texts }
  }

  private makeView(key: string, spec: VisualSpec, size: { w: number; h: number; r: number }, text: string, textSize: number, textColor: number): View {
    let display: Graphics | Sprite | PixiText
    if (spec.type === 'text') {
      const t = new PixiText(text, { fontFamily: spec.font ?? 'monospace', fontSize: spec.size ?? textSize, fill: spec.color ?? textColor })
      t.anchor.set(spec.anchor ?? 0.5)
      display = t
    } else if (spec.type === 'sprite') {
      const sprite = new Sprite(this.textures.get(spec.texture ?? key))
      sprite.anchor.set(0.5)
      sprite.width = size.w
      sprite.height = size.h
      sprite.tint = spec.tint ?? 0xffffff
      display = sprite
    } else {
      const g = new Graphics()
      if (spec.type === 'circle') {
        g.beginFill(spec.color)
        g.drawCircle(0, 0, size.r)
        g.endFill()
        if (spec.stroke !== undefined) {
          g.lineStyle(spec.strokeWidth ?? 2, spec.stroke)
          g.drawCircle(0, 0, size.r)
        }
      } else {
        g.beginFill(spec.color)
        g.drawRect(-size.w / 2, -size.h / 2, size.w, size.h)
        g.endFill()
        if (spec.stroke !== undefined) {
          g.lineStyle(spec.strokeWidth ?? 2, spec.stroke)
          g.drawRect(-size.w / 2, -size.h / 2, size.w, size.h)
        }
      }
      display = g
    }
    return { display, key, spec, sizeKey: `${size.w}x${size.h}|${textSize}|${textColor}|${text}` }
  }

  /** 纹理 / 视觉注册表在首帧之后才就位时调用：销毁全部缓存视图，下一帧按新纹理重建 */
  refresh(): void {
    for (const view of this.views.values()) view.display.destroy()
    this.views.clear()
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
    this.app?.destroy(true, { children: true })
    this.app = null
  }

  /** 最近一帧的渲染统计 */
  stats(): RenderStats {
    return this.lastStats
  }
}
