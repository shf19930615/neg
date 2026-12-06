import { Container, Rectangle, Sprite, Texture } from 'pixi.js'
import { activeCamera, cullRect, flipsOf, gidOf, parseTiledMap, tileAnimationFrame, tileRangeOf, tileSourceRect, type EntityId, type TiledTileset, type World } from '@neg/engine'
import type { TextureStore } from './textures'

/**
 * 瓦片图层视图：每个带 TileLayer 组件的实体一个 Container，可见范围内的每个瓦片一个 Sprite（共享白色纹理 + tint）。
 * 只画相机可见范围内的瓦片；颜色由 gid 决定（无贴图时按 gid 取调色板色；有贴图时按 tileSourceRect 切 frame —— B7 资产管线接入）。
 * 确定性：动画帧用 world.tick 换算的毫秒，不用墙钟。
 * 曾是"每个图层一个 Graphics，范围一变就 clear + 重画几百个矩形"：卷轴游戏相机一直在动 → 几乎每帧重新三角化 + 上传几何体，
 * SwiftShader 下 30 fps（三游戏适合度测试 climb-peak）；精灵池只改 position / tint，进同一个批次。
 */

export interface TilePalette {
  /** 基色表（按 gid 取模） */
  colors: number[]
  /** 网格线（调试；0 = 不画）：每个瓦片叠两条 1 px 的半透明横线（顶边 / 底边） */
  grid?: number
}

export const DEFAULT_TILE_PALETTE: TilePalette = { colors: [0x000000, 0x4b5563, 0x4ade80, 0x60a5fa, 0xfbbf24, 0xf472b6, 0xa78bfa, 0x34d399, 0xfb923c, 0x94a3b8] }

function colorFor(gid: number, p: TilePalette): number {
  return p.colors[gid % p.colors.length] ?? 0x000000
}

interface LayerView {
  container: Container
  pool: Sprite[]
  key: string
}

export class TileLayerViews {
  private readonly views = new Map<EntityId, LayerView>()
  private readonly palette: TilePalette
  /** tileset 贴图的子纹理（key = 图集键 + 本地 tile id）：按矩形切一次，之后只换精灵的纹理 */
  private readonly frames = new Map<string, Texture>()

  constructor(
    private readonly parent: Container,
    palette: TilePalette = DEFAULT_TILE_PALETTE,
    private readonly textures: TextureStore | null = null,
  ) {
    this.palette = palette
  }

  /** tileset.image → 纹理键：取文件名去掉扩展名与目录（Tiled 里写的是相对路径，如 ../assets/terrain.png → terrain） */
  private imageKeyOf(ts: { image?: string }): string | null {
    const file = ts.image?.split(/[\\/]/).pop() ?? ''
    return file ? file.replace(/\.[^.]+$/, '') : null
  }

  /**
   * 本地 tile id 的贴图。两种约定都认：整张精灵表已上传（键 = terrain）→ 按 tileSourceRect 切子纹理（margin + spacing）；
   * 或 sliceSheet 切出的帧已上传（键 = terrain_<本地 id>）→ 直接用。都没有 / 越界 → null，退回纯色
   */
  private frame(ts: TiledTileset, key: string, local: number): Texture | null {
    const id = `${key}|${local}`
    let t = this.frames.get(id)
    if (t) return t
    if (!this.textures) return null
    if (this.textures.has(`${key}_${local}`)) t = this.textures.get(`${key}_${local}`)
    else {
      if (!this.textures.has(key)) return null
      const base = this.textures.get(key)
      const r = tileSourceRect(ts, local)
      if (r.x + r.w > base.width + 0.5 || r.y + r.h > base.height + 0.5) return null
      t = new Texture(base.baseTexture, new Rectangle(r.x, r.y, r.w, r.h))
    }
    this.frames.set(id, t)
    return t
  }

  /** 该 tileset 有没有可用的贴图（整张精灵表或切好的帧） */
  private hasImage(key: string | null): key is string {
    return !!key && !!this.textures && (this.textures.has(key) || this.textures.has(`${key}_0`))
  }

  sync(world: World, viewW: number, viewH: number): { layers: number; tiles: number } {
    const cam = activeCamera(world)?.cam ?? null
    const cull = cam ? cullRect(cam, viewW, viewH) : { x: 0, y: 0, w: viewW, h: viewH }
    const seen = new Set<EntityId>()
    let tiles = 0
    world.query({ name: 'TileLayer' } as never, (id, layer) => {
      seen.add(id)
      const l = layer as { map: string; layer: string; z: number }
      // data 里可能是原始 Tiled JSON（也允许直接放解析后的地图）：parseTiledMap 幂等
      const map = parseTiledMap(world.data.get<unknown>(l.map))
      const tl = map.layers.find((x) => x.name === l.layer)
      if (!tl) return
      const range = tileRangeOf(map, cull, 1)
      const anims = map.animations
      const timeMs = world.tick * world.fixedDt * 1000
      // 重绘键：可见范围 + 本范围内的动画帧
      let animKey = ''
      for (const [local, anim] of Object.entries(anims)) animKey += `${local}:${tileAnimationFrame(anim, timeMs)};`
      const ts = map.tilesets[0]!
      // tileset.image 指向的纹理已上传 → 按矩形切子纹理画贴图瓦片；没有（08-tilemap 的无图地图、纹理还没上传）→ 调色板纯色
      const imageKey = this.imageKeyOf(ts)
      const textured = imageKey !== null && this.hasImage(imageKey)
      const key = `${range.c0},${range.c1},${range.r0},${range.r1}|${animKey}|${textured ? imageKey : ''}`
      let v = this.views.get(id)
      if (!v) {
        v = { container: new Container(), pool: [], key: '' }
        this.parent.addChild(v.container)
        // 必须登记：曾漏掉这一行 → 每次 sync 都新建一个 Container + 几百个精灵挂到世界层，旧的永远留着（单帧截图看不出来；
        // TileLayer 贴图的直播回归用 layers = 1 抓到）
        this.views.set(id, v)
      }
      v.container.zIndex = l.z
      if (v.key === key) return
      v.key = key
      const pal = this.palette
      let k = 0
      const take = (): Sprite => {
        let s = v.pool[k]
        if (!s) {
          s = new Sprite(Texture.WHITE)
          v.pool[k] = s
          v.container.addChild(s)
        }
        k++
        s.visible = true
        return s
      }
      for (let r = range.r0; r < range.r1; r++) {
        for (let c = range.c0; c < range.c1; c++) {
          const cell = tl.cells[r * map.width + c] ?? 0
          const gid = gidOf(cell)
          if (gid === 0) continue
          let local = gid - ts.firstgid
          const anim = anims[local]
          if (anim) local = tileAnimationFrame(anim, timeMs)
          const color = colorFor(local + 1, pal)
          const x = c * map.tileWidth
          const y = r * map.tileHeight
          const f = flipsOf(cell)
          // 翻转：以瓦片中心为轴镜像
          const s = take()
          const frame = textured ? this.frame(ts, imageKey!, local) : null
          s.texture = frame ?? Texture.WHITE
          s.alpha = 1
          s.tint = frame ? 0xffffff : color // 贴图瓦片不染色（tint 是乘法，白色 = 原样）
          s.position.set(f.h ? x + map.tileWidth : x, f.v ? y + map.tileHeight : y)
          // scale = 瓦片尺寸 ÷ 纹理尺寸（Texture.WHITE 是 16×16；曾直接写瓦片尺寸 → 每个瓦片 256 px 高）
          const kx = map.tileWidth / (frame ? frame.width : Texture.WHITE.width)
          const ky = map.tileHeight / (frame ? frame.height : Texture.WHITE.height)
          s.scale.set(f.h ? -kx : kx, f.v ? -ky : ky)
          if (pal.grid) {
            for (const gy of [y, y + map.tileHeight - 1]) {
              const g = take()
              g.tint = pal.grid
              g.alpha = 0.15
              g.position.set(x, gy)
              g.scale.set(map.tileWidth / Texture.WHITE.width, 1 / Texture.WHITE.height)
            }
          }
          tiles++
        }
      }
      // 多出来的池成员隐藏（池不缩小：按最大可见瓦片数复用）
      for (let i = k; i < v.pool.length; i++) v.pool[i]!.visible = false
    })
    for (const [id, v] of this.views) {
      if (!seen.has(id)) {
        v.container.destroy({ children: true })
        this.views.delete(id)
      }
    }
    return { layers: this.views.size, tiles }
  }

  /** 当前用 tileset 贴图画的可见瓦片数（0 = 调色板纯色：地图没有 image，或纹理还没上传） */
  get texturedTiles(): number {
    let n = 0
    for (const v of this.views.values()) for (const s of v.pool) if (s.visible && s.alpha === 1 && s.texture !== Texture.WHITE) n++
    return n
  }

  /** 纹理晚到（首帧之后才上传）时调用：下一次 sync 即使相机没动也重新布局，从纯色换成贴图 */
  reset(): void {
    for (const v of this.views.values()) v.key = ''
  }

  /** 池里的精灵总数（测试 / soak：有界，不随帧数增长） */
  get pooled(): number {
    let n = 0
    for (const v of this.views.values()) n += v.pool.length
    return n
  }

  destroy(): void {
    for (const v of this.views.values()) v.container.destroy({ children: true })
    this.views.clear()
    this.frames.clear()
  }
}
