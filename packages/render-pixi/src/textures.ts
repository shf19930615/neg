import { Rectangle, Texture, type IRenderer } from 'pixi.js'
import type { PixelBuffer } from '@neg/engine'

/**
 * 纹理库：按 key 存取 PIXI 纹理。
 * B0：纯色（Texture.WHITE + tint）与程序化棋盘格占位；资产管线接入后（B7）由图集填充。
 * 缺失的 key 返回醒目的品红占位并只警告一次 —— 资源没接上时必须一眼看出来。
 */
let circle: Texture | null = null

/** 共享的白色圆形纹理（64×64，边缘 1 px 抗锯齿）：circle 视觉与粒子都用它 + tint / 缩放 —— 几百个圆进同一个批次，而不是每个一个 Graphics 几何体 */
export function circleTexture(doc: Document = globalThis.document): Texture {
  if (circle) return circle
  if (!doc) return Texture.WHITE
  const size = 64
  const canvas = doc.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2)
    ctx.fill()
  }
  circle = Texture.from(canvas)
  return circle
}

export class TextureStore {
  private readonly textures = new Map<string, Texture>()
  private readonly warned = new Set<string>()
  private _fallback: Texture | null = null
  renderer: IRenderer | null = null

  constructor(private readonly document: Document = globalThis.document) {}

  attach(renderer: IRenderer): void {
    this.renderer = renderer
  }

  put(key: string, texture: Texture): void {
    this.textures.set(key, texture)
  }

  has(key: string): boolean {
    return this.textures.has(key)
  }

  keys(): string[] {
    return [...this.textures.keys()].sort()
  }

  /** 纯色纹理（共享 WHITE，颜色由精灵 tint 决定） */
  solid(color: number): Texture {
    void color
    return Texture.WHITE
  }

  /** 程序化棋盘格占位纹理 */
  checker(key: string, w: number, h: number, c1: number, c2: number, cell = 8): Texture {
    const existing = this.textures.get(key)
    if (existing) return existing
    const canvas = this.document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (ctx) {
      for (let y = 0; y < h; y += cell) {
        for (let x = 0; x < w; x += cell) {
          ctx.fillStyle = ((x / cell + y / cell) & 1) === 0 ? hex(c1) : hex(c2)
          ctx.fillRect(x, y, cell, cell)
        }
      }
    }
    const tex = Texture.from(canvas)
    this.textures.set(key, tex)
    return tex
  }

  /** 取纹理；不存在 → 品红占位（警告一次） */
  get(key: string): Texture {
    const t = this.textures.get(key)
    if (t) return t
    if (!this.warned.has(key)) {
      this.warned.add(key)
      console.warn(`[neg:render] texture "${key}" missing — using magenta placeholder`)
    }
    return this.fallback()
  }

  /** L0 PixelBuffer（RGBA，与 ImageData 同构）→ 纹理；scale > 1 时最近邻放大（像素风）。缺失 2d 上下文 → 品红占位 */
  fromPixels(key: string, buf: PixelBuffer, scale = 1): Texture {
    const existing = this.textures.get(key)
    if (existing) return existing
    const src = this.document.createElement('canvas')
    src.width = buf.w
    src.height = buf.h
    const sctx = src.getContext('2d')
    if (!sctx) return this.fallback()
    const img = sctx.createImageData(buf.w, buf.h)
    img.data.set(buf.data)
    sctx.putImageData(img, 0, 0)
    let out: HTMLCanvasElement | OffscreenCanvas = src
    if (scale !== 1) {
      out = this.document.createElement('canvas')
      out.width = buf.w * scale
      out.height = buf.h * scale
      const octx = out.getContext('2d')
      if (!octx) return this.fallback()
      octx.imageSmoothingEnabled = false
      octx.drawImage(src, 0, 0, out.width, out.height)
    }
    const tex = Texture.from(out)
    this.textures.set(key, tex)
    return tex
  }

  /**
   * 图集上传：整张 PixelBuffer 作为一张纹理，再按矩形切出子纹理（key = rect.key）。
   * 这是 L0 packAtlas 的表现层终点：打包 → 上传一次 → 精灵引用子矩形（draw call 友好）。
   */
  fromAtlas(key: string, buf: PixelBuffer, rects: ReadonlyArray<{ key: string; x: number; y: number; w: number; h: number }>, scale = 1): void {
    const base = this.fromPixels(`__atlas__:${key}`, buf, scale)
    for (const r of rects) this.put(r.key, new Texture(base.baseTexture, new Rectangle(r.x * scale, r.y * scale, r.w * scale, r.h * scale)))
  }

  private fallback(): Texture {
    if (!this._fallback) this._fallback = this.checker('__missing__', 16, 16, 0xff00ff, 0x000000, 4)
    return this._fallback
  }

  destroy(): void {
    for (const t of this.textures.values()) t.destroy(true)
    this.textures.clear()
  }
}

function hex(c: number): string {
  return `#${c.toString(16).padStart(6, '0')}`
}
