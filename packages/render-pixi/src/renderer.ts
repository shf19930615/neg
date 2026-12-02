import { Application, Container, Graphics, Sprite, type IApplicationOptions } from 'pixi.js'
import { activeCamera, Collider, Position, UiRect, Visual, type EntityId, type World } from '@neg/engine'
import { TileLayerViews, type TilePalette } from './tiles'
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
}

interface View {
  display: Graphics | Sprite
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
  private readonly seen = new Set<EntityId>()
  private readonly opts: PixiRendererOptions
  private batches = 0
  private shakeFrames = 0
  private shakeMag = 0
  private camX = 0
  private camY = 0
  private tileViews!: TileLayerViews
  private lastStats: RenderStats = { views: 0, visible: 0, batches: 0 }
  get tiles(): TileLayerViews {
    return this.tileViews
  }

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
    world.query(Position, Visual, (id, p, v) => {
      this.seen.add(id)
      const spec = this.opts.visuals[v.key]
      if (!spec) return // 未注册的视觉键：不画
      const collider = world.get(id, Collider)
      const ui = world.get(id, UiRect)
      const size = sizeOf(spec, collider, ui, 16, 32, 32)
      const sizeKey = `${size.w}x${size.h}`
      let view = this.views.get(id)
      if (!view || view.key !== v.key || view.spec !== spec || view.sizeKey !== sizeKey) {
        if (view) view.display.destroy()
        view = this.makeView(v.key, spec, size)
        this.views.set(id, view)
      }
      const layer = v.space === 'screen' ? this.screenLayer : this.worldLayer
      if (view.display.parent !== layer) layer.addChild(view.display)
      const x = p.px + (p.x - p.px) * alpha
      const y = p.py + (p.y - p.py) * alpha
      view.display.position.set(x + v.ox, y + v.oy)
      view.display.rotation = v.rotation
      view.display.scale.set(v.scale * (v.flipX ? -1 : 1), v.scale)
      view.display.zIndex = v.z
    })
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
    this.lastStats = { views: this.views.size, visible: this.seen.size, batches: this.batches }
  }

  private makeView(key: string, spec: VisualSpec, size: { w: number; h: number; r: number }): View {
    let display: Graphics | Sprite
    if (spec.type === 'sprite') {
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
    return { display, key, spec, sizeKey: `${size.w}x${size.h}` }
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
    this.app?.destroy(true, { children: true })
    this.app = null
  }

  /** 最近一帧的渲染统计 */
  stats(): RenderStats {
    return this.lastStats
  }
}
