import { Application, Container, Graphics, NineSlicePlane, RenderTexture, Sprite, Text as PixiText, type IApplicationOptions } from 'pixi.js'
import { BUILTIN_FONT, buildFrame, cameraSet, Collider, UiRect, uiClipRect, type BitmapFont, type BitmapTextAlign, type CameraSet, type EntityId, type FrameItem, type FrameStats, type VisualRegistry, type VisualSpec, type World } from '@neg/engine'
import { BitmapTextView } from './bitmap-text'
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
  /** 位图字体表（名字 → BitmapFont；data/fonts.yaml 经 parseFontFile）：bitmapText 视图按 spec.font 取，没有 = 内置 3×5 */
  fonts?: Readonly<Record<string, BitmapFont>>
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
  /** 滚动视口裁剪矩形（uiClipRect）的 key；变了才换 mask */
  clipKey: string
  /** type = bitmapText 时的排版视图（文字变了只重排精灵） */
  bitmap?: BitmapTextView
}

/** 矩形视图的几何体（以中心为原点）：新建与原地重画共用同一份 */
function drawRect(g: Graphics, spec: { type: 'rect'; color: number; stroke?: number; strokeWidth?: number }, size: { w: number; h: number }): void {
  g.clear()
  g.beginFill(spec.color)
  g.drawRect(-size.w / 2, -size.h / 2, size.w, size.h)
  g.endFill()
  if (spec.stroke !== undefined) {
    g.lineStyle(spec.strokeWidth ?? 2, spec.stroke)
    g.drawRect(-size.w / 2, -size.h / 2, size.w, size.h)
  }
}

function sizeOf(spec: VisualSpec, collider: { w: number; h: number; r: number } | undefined, ui: { w: number; h: number } | undefined, r0: number, w0: number, h0: number): { w: number; h: number; r: number } {
  if (spec.type === 'circle') {
    const r = spec.radius ?? (collider && collider.r > 0 ? collider.r : r0)
    return { w: r * 2, h: r * 2, r }
  }
  // 矩形视图：spec 尺寸 → 控件矩形（UiRect，面板 / 按钮按布局画）→ Collider（调试画碰撞盒）→ 默认。
  // 精灵不走这里（见 sync：不看 Collider）
  const sized = spec.type === 'rect' || spec.type === 'text' ? spec : undefined // bitmapText 的尺寸由字模决定
  const w = sized?.w ?? ui?.w ?? (collider && collider.w > 0 ? collider.w : w0)
  const h = sized?.h ?? ui?.h ?? (collider && collider.h > 0 ? collider.h : h0)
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
  /** 滚动视口的裁剪遮罩（按矩形共享；纯矩形 → Pixi 走 scissor，不用模板缓冲） */
  private readonly masks = new Map<string, Graphics>()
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
  private rebuildCount = 0
  /** 视口尺寸：构造时的 opts.width / height，resize() 会改（曾只改 Pixi 的画布，剔除 / 相机 / 瓦片继续用旧尺寸） */
  private viewW: number
  private viewH: number
  /** 视图被销毁重建的累计次数（首建不计）：帧动画 / 变色不应该让它增长 —— 直播回归测试的观测点 */
  get rebuilds(): number {
    return this.rebuildCount
  }

  constructor(opts: PixiRendererOptions) {
    this.opts = opts
    this.textures = opts.textures ?? new TextureStore()
    this.viewW = opts.width
    this.viewH = opts.height
  }

  /** 当前视口尺寸（设计像素）：resize() 之后的值 —— 剔除 / 相机 / 瓦片都以它为准 */
  get viewport(): { w: number; h: number } {
    return { w: this.viewW, h: this.viewH }
  }

  async init(canvas: HTMLCanvasElement): Promise<void> {
    const options: Partial<IApplicationOptions> = {
      view: canvas,
      width: this.opts.width,
      height: this.opts.height,
      background: this.opts.background ?? 0x1a1d23,
      antialias: true,
      resolution: this.opts.resolution ?? 1,
      // autoDensity 会让 Pixi 把 canvas.style.width/height 写成分辨率像素：壳的 fit（CSS 适配）与它打架 → 画布 CSS 尺寸只由 @neg/shell 的 applyFit 管
      autoDensity: false,
    }
    const app = new Application(options)
    app.ticker.stop()
    app.stage.addChild(this.worldLayer, this.screenLayer)
    this.worldLayer.sortableChildren = true
    this.screenLayer.sortableChildren = true
    this.textures.attach(app.renderer)
    this.tileViews = new TileLayerViews(this.worldLayer, this.opts.tiles, this.textures)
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
    const frame = buildFrame(world, set0.active?.cam ?? null, this.viewW, this.viewH, alpha, set0.size > 1 ? 1e9 : this.cullMargin)
    for (const item of frame.items) {
      this.seen.add(item.id)
      const spec = this.opts.visuals[item.key]
      if (!spec) continue // 未注册的视觉键：不画
      const collider = world.get(item.id, Collider)
      const ui = world.get(item.id, UiRect)
      const text = item.text ?? ''
      // 精灵的画法尺寸只认 spec.w/h 与控件矩形（UiRect），不看 Collider：碰撞盒常常比美术大 / 小。
      // 曾对精灵也走 Collider 回退：带 32×32 碰撞盒、没写 w/h 的 16×16 装饰星被画成 2 倍大（三游戏适合度回归抓到）
      const margin = spec.type === 'nineSlice' ? (spec.margin ?? 0) : 0
      const spriteW = spec.type === 'sprite' ? (spec.w ?? ui?.w) : spec.type === 'nineSlice' ? (spec.w ?? (ui ? ui.w + 2 * margin : undefined)) : undefined
      const spriteH = spec.type === 'sprite' ? (spec.h ?? ui?.h) : spec.type === 'nineSlice' ? (spec.h ?? (ui ? ui.h + 2 * margin : undefined)) : undefined
      const size = spec.type === 'sprite' || spec.type === 'nineSlice' ? { w: spriteW ?? 0, h: spriteH ?? 0, r: 0 } : sizeOf(spec, collider, ui, 16, 32, 32)
      // 重建键不含文字内容：文字变了只改 PixiText.text（Pixi 只在字符串真的变了时重新栅格化）。
      // 曾把 text 放进键 → HUD 文字每 tick 变一次就销毁 + 新建一个 Text（canvas 栅格化 + 纹理上传 + GC）：
      // 几百实体的游戏里 HUD 一行就吃掉一半帧预算（T3 swarm-arena / climb-peak）
      // 位图文字的颜色每帧经 tint 应用（Text.color 变化不重建）
      // 九宫格的键不含尺寸：改 UiRect 尺寸只原地改 width/height（sync），不重建
      const sizeKey = spec.type === 'nineSlice' ? `ns|${spec.left}|${spec.top}|${spec.right}|${spec.bottom}` : `${spriteW ?? size.w}x${spriteH ?? size.h}|${item.textSize}|${spec.type === 'bitmapText' ? `font:${spec.font ?? ''}` : item.textColor}`
      let view = this.views.get(item.id)
      if (!view) {
        view = this.makeView(item.key, spec, size, sizeKey, text, item.textSize, item.textColor)
        this.views.set(item.id, view)
      } else if (view.key !== item.key || view.spec !== spec || view.sizeKey !== sizeKey) {
        // 同类型之间换 key / 尺寸：复用显示对象，只换纹理 / 颜色（帧动画每几 tick 换一次 Visual.key —— 曾每次销毁重建，T3 swarm-arena）
        if (!this.reuseView(view, item, spec, size, sizeKey, text)) {
          view.display.destroy()
          this.rebuildCount++
          view = this.makeView(item.key, spec, size, sizeKey, text, item.textSize, item.textColor)
          this.views.set(item.id, view)
        }
      } else if (view.text !== text) {
        view.text = text
        if (view.display instanceof PixiText) view.display.text = text
      }
      // 位图文字：每帧对一次内容 / 颜色（没变就什么都不做）。着色优先级：Visual.tint → 规格 color → Text.color
      if (view.bitmap) {
        const bs = view.spec as { color?: number; scale?: number; align?: BitmapTextAlign; font?: string }
        view.bitmap.setText(text, bs.scale ?? 1, item.tint ?? bs.color ?? item.textColor, bs.align ?? 'left', this.fontOf(bs.font), this.textures)
      }
      const layer = item.space === 'screen' ? this.screenLayer : this.worldLayer
      if (view.display.parent !== layer) layer.addChild(view.display)
      view.display.position.set(item.x, item.y)
      view.display.rotation = item.rotation
      view.display.scale.set(item.scaleX * view.baseScaleX, item.scaleY * view.baseScaleY)
      view.display.zIndex = item.z
      // 九宫格：尺寸按 UiRect（+ 留白）每帧对一次，中心对到 Position
      if (view.display instanceof NineSlicePlane) this.sizeNineSlice(view.display, spec as { texture?: string }, size, item.key)
      // 滚动视口裁剪：实体在某个 UiScroll 视口里 → 用视口矩形当 mask（矩形变了才换）
      const clip = item.space === 'screen' ? uiClipRect(world, item.id) : null
      const clipKey = clip ? `${clip.x}|${clip.y}|${clip.w}|${clip.h}` : ''
      if (view.clipKey !== clipKey) {
        view.clipKey = clipKey
        view.display.mask = clip ? this.maskFor(clip) : null
      }
      // 逐实体透明度 / 着色（Visual.alpha / Visual.tint）：受击闪白、无敌变色、淡出不再靠换 key 与缩放凑
      view.display.alpha = item.alpha ?? 1
      const own = item.tint ?? (spec.type === 'sprite' || spec.type === 'nineSlice' ? spec.tint : spec.type === 'circle' ? spec.color : undefined)
      // 着色对象：精灵 / 九宫格 = 自己；圆 = 最上面那个（无描边时就是自己，有描边时是盖在描边上的填充）；矩形 = Graphics 本身（tint 与填充色相乘，白 = 不变）
      const tinted =
        spec.type === 'circle' && view.display.children.length > 0
          ? (view.display.children[view.display.children.length - 1] as Sprite)
          : view.display instanceof Sprite || view.display instanceof NineSlicePlane || (spec.type === 'rect' && view.display instanceof Graphics)
            ? view.display
            : null
      if (tinted) {
        if (spec.type === 'rect') tinted.tint = item.tint ?? 0xffffff
        else if (own !== undefined) tinted.tint = own
      }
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
    this.tileViews.sync(world, this.viewW, this.viewH)
    this.particles.sync(world)
    // 相机：主相机直接画到画布；其余相机各渲染进自己的视口（RenderTexture 合成 —— 不依赖 GL viewport/scissor，SwiftShader 下稳定）
    const set = set0
    this.syncSubCameras(set)
    this.applyCamera(set.active?.cam ?? null, shakeX, shakeY)
    app.render()
    const fs = this.frameStats
    this.lastStats = { views: this.views.size, visible: fs.visible, batches: this.batches, culled: fs.culled, texts: fs.texts }
  }

  /**
   * 换 key / 尺寸时尽量复用显示对象（只换纹理 / 颜色 / 缩放），返回 false = 结构不同，必须重建。
   * 能复用的：精灵 ↔ 精灵（帧动画）、圆 ↔ 圆（半径变了）。矩形 ↔ 任何：Graphics 的几何体要重画 → 重建
   */
  private reuseView(view: View, item: FrameItem, spec: VisualSpec, size: { w: number; h: number; r: number }, sizeKey: string, text: string): boolean {
    if (spec.type === 'sprite' && view.spec.type === 'sprite' && view.display instanceof Sprite) {
      const s = view.display
      s.texture = this.textures.get(spec.texture ?? item.key)
      s.scale.set(1, 1)
      if (size.w > 0 && size.h > 0) {
        s.width = size.w
        s.height = size.h
      }
      view.baseScaleX = s.scale.x
      view.baseScaleY = s.scale.y
    } else if (spec.type === 'circle' && view.spec.type === 'circle') {
      if ((spec.stroke === undefined) !== (view.spec.stroke === undefined)) return false // 有无描边 = 结构不同
      const tex = circleTexture()
      if (spec.stroke !== undefined && view.display.children.length > 0) {
        const k = (size.r * 2 + (spec.strokeWidth ?? 2) * 2) / (size.r * 2)
        ;(view.display.children[0] as Sprite).scale.set(k, k)
      }
      view.baseScaleX = view.baseScaleY = (size.r * 2) / tex.width
    } else if (spec.type === 'bitmapText' && view.spec.type === 'bitmapText' && view.bitmap) {
      // 内容 / 颜色每帧同步（见 sync），换规格只需要改字段
    } else if (spec.type === 'rect' && view.spec.type === 'rect' && view.display instanceof Graphics) {
      drawRect(view.display, spec, size) // 原地重画：动态宽度的条每 tick 改 UiRect.w、按钮换按下态（有无描边都行），不必销毁 + 新建 Graphics
    } else if (spec.type === 'nineSlice' && view.spec.type === 'nineSlice' && view.display instanceof NineSlicePlane) {
      const p = view.display // 换主题 / 换切片：原地换纹理与四边（尺寸在 sync 里每帧对）
      p.texture = this.textures.get(spec.texture ?? item.key)
      p.leftWidth = spec.left
      p.topHeight = spec.top
      p.rightWidth = spec.right
      p.bottomHeight = spec.bottom
      p.tint = spec.tint ?? 0xffffff
    } else return false
    view.key = item.key
    view.spec = spec
    view.sizeKey = sizeKey
    view.text = text
    return true
  }

  /** spec.font → 字体表里的 BitmapFont（没登记 → 内置 3×5） */
  private fontOf(name?: string): BitmapFont {
    return (name && this.opts.fonts?.[name]) || BUILTIN_FONT
  }

  private makeView(key: string, spec: VisualSpec, size: { w: number; h: number; r: number }, sizeKey: string, text: string, textSize: number, textColor: number): View {
    let display: Container
    let baseScaleX = 1
    let baseScaleY = 1
    let bitmap: BitmapTextView | undefined
    if (spec.type === 'text') {
      const t = new PixiText(text, { fontFamily: spec.font ?? 'monospace', fontSize: spec.size ?? textSize, fill: spec.color ?? textColor })
      t.anchor.set(spec.anchor ?? 0.5)
      display = t
    } else if (spec.type === 'bitmapText') {
      bitmap = new BitmapTextView()
      bitmap.setText(text, spec.scale ?? 1, spec.color ?? textColor, spec.align ?? 'left', this.fontOf(spec.font), this.textures)
      display = bitmap.display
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
    } else if (spec.type === 'nineSlice') {
      // 九宫格：四角不缩放、中间拉伸；baseScale 恒 1，尺寸由 width/height 决定（sync 每帧按 UiRect 对）
      const plane = new NineSlicePlane(this.textures.get(spec.texture ?? key), spec.left, spec.top, spec.right, spec.bottom)
      plane.tint = spec.tint ?? 0xffffff
      this.sizeNineSlice(plane, spec, size, key)
      display = plane
    } else if (spec.type === 'circle') {
      // 圆：共享圆形纹理的 Sprite（tint 着色、按直径缩放；描边 = 底下一个更大的同色圆）—— 几百个运动的圆进一个批次。
      // 曾每个圆一个 Graphics（各自一份几何体）：neg stress ×20（200 个球）在 SwiftShader 下掉到 30 fps，而 950 个 Sprite 精灵 60 fps（当天的帧节奏对比；门禁后来改看每帧成本）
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
      drawRect(g, spec, size)
      display = g
    }
    return { display, key, spec, sizeKey, baseScaleX, baseScaleY, text, bitmap, clipKey: '' }
  }

  /** 九宫格的画法尺寸：UiRect + 2×margin（size）→ 纹理原尺寸（size 为 0）；中心对到 Position */
  private sizeNineSlice(plane: NineSlicePlane, spec: { texture?: string }, size: { w: number; h: number }, key: string): void {
    const tex = this.textures.get(spec.texture ?? key)
    const w = size.w > 0 ? size.w : tex.width
    const h = size.h > 0 ? size.h : tex.height
    if (plane.width !== w) plane.width = w
    if (plane.height !== h) plane.height = h
    plane.pivot.set(w / 2, h / 2)
  }

  /** 裁剪矩形 → 共享的矩形遮罩（按矩形缓存；Pixi 识别为纯矩形 → scissor 路径，不额外 flush） */
  private maskFor(r: { x: number; y: number; w: number; h: number }): Graphics {
    const key = `${r.x}|${r.y}|${r.w}|${r.h}`
    let g = this.masks.get(key)
    if (!g) {
      g = new Graphics()
      g.beginFill(0xffffff)
      g.drawRect(Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h))
      g.endFill()
      // 挂在屏幕层里让变换跟着更新，但永远不可见：Pixi 只在它被当作 mask 期间把 renderable 关掉 ——
      // 用它的视图全部销毁后引用计数归零，Pixi 会把 renderable 翻回 true，一个白色矩形就留在画面上盖住世界
      // （cube-hop：从我的关卡列表回到游戏，整块列表视口变成白布）。stencil / scissor 两条路径都不看 visible，照常生效
      g.visible = false
      g.zIndex = -1
      this.screenLayer.addChild(g)
      this.masks.set(key, g)
    }
    return g
  }

  /** 纹理 / 视觉注册表在首帧之后才就位时调用：销毁全部缓存视图，下一帧按新纹理重建 */
  refresh(): void {
    for (const view of this.views.values()) view.display.destroy()
    this.views.clear()
    for (const g of this.masks.values()) g.destroy()
    this.masks.clear()
    this.tileViews?.reset() // 瓦片层也要重看一次有没有 tileset 贴图（相机没动时 key 不变，否则一直是纯色）
  }

  /** 主相机 → 世界层变换（视口 = 整个画布） */
  private applyCamera(cam: CameraDataLike | null, shakeX: number, shakeY: number): void {
    if (cam) {
      const cx = cam.vx * this.viewW + (cam.vw * this.viewW) / 2
      const cy = cam.vy * this.viewH + (cam.vh * this.viewH) / 2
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
      const w = Math.max(1, Math.round(c.vw * this.viewW))
      const h = Math.max(1, Math.round(c.vh * this.viewH))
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
      v.sprite.position.set(Math.round(c.vx * this.viewW), Math.round(c.vy * this.viewH))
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

  /**
   * 改视口（横竖屏切换 / 窗口缩放）：画布与"剔除 / 相机视口 / 瓦片范围"用的尺寸一起改。
   * 曾只调 Pixi 的 renderer.resize：sync / applyCamera / tileViews 继续用构造时的尺寸，放大后只画左上角、缩小时整片被剔除。
   * 注意：只改渲染器 —— 逻辑层的视口（tuning.view / uiSystem 的 root）是数据，由壳 / 游戏自己 reloadKey
   */
  resize(w: number, h: number): void {
    if (!(w > 0 && h > 0)) throw new Error(`PixiRenderer.resize: 尺寸必须是正数（收到 ${w}×${h}）`)
    this.viewW = w
    this.viewH = h
    this.app?.renderer.resize(w, h)
  }

  destroy(): void {
    for (const view of this.views.values()) view.display.destroy()
    this.views.clear()
    for (const g of this.masks.values()) g.destroy()
    this.masks.clear()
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

  /** 结构节点数 = 场景树减去粒子容器：视图泄漏看它（活的粒子数随发射 / 死亡波动，池大小有界） */
  get structuralNodeCount(): number {
    return this.nodeCount - this.particles.nodeCount
  }

  stats(): RenderStats {
    return this.lastStats
  }
}
