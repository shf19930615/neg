import { Container, Graphics } from 'pixi.js'
import { activeCamera, cullRect, flipsOf, gidOf, parseTiledMap, tileAnimationFrame, tileRangeOf, type EntityId, type World } from '@neg/engine'

/**
 * 瓦片图层视图：每个带 TileLayer 组件的实体一个 Graphics；只画相机可见范围内的瓦片；
 * 颜色由 gid 决定（无贴图时按 gid 哈希取调色板色；有贴图时按 tileSourceRect 切 frame —— B7 资产管线接入）。
 * 确定性：动画帧用 world.tick 换算的毫秒，不用墙钟。
 */

export interface TilePalette {
  /** 基色表（按 gid 取模） */
  colors: number[]
  /** 网格线（调试；0 = 不画） */
  grid?: number
}

export const DEFAULT_TILE_PALETTE: TilePalette = { colors: [0x000000, 0x4b5563, 0x4ade80, 0x60a5fa, 0xfbbf24, 0xf472b6, 0xa78bfa, 0x34d399, 0xfb923c, 0x94a3b8] }

function colorFor(gid: number, p: TilePalette): number {
  return p.colors[gid % p.colors.length] ?? 0x000000
}

interface LayerView {
  g: Graphics
  key: string
}

export class TileLayerViews {
  private readonly views = new Map<EntityId, LayerView>()
  private readonly palette: TilePalette

  constructor(private readonly parent: Container, palette: TilePalette = DEFAULT_TILE_PALETTE) {
    this.palette = palette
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
      const animList = Object.entries(anims)
      const timeMs = world.tick * world.fixedDt * 1000
      // 重绘键：可见范围 + 本范围内的动画帧
      let animKey = ''
      for (const [local, anim] of animList) animKey += `${local}:${tileAnimationFrame(anim, timeMs)};`
      const key = `${range.c0},${range.c1},${range.r0},${range.r1}|${animKey}`
      let v = this.views.get(id)
      if (!v) {
        v = { g: new Graphics(), key: '' }
        this.parent.addChild(v.g)
      }
      v.g.zIndex = l.z
      if (v.key === key) return
      v.key = key
      v.g.clear()
      const ts = map.tilesets[0]!
      const pal = this.palette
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
          // 翻转：以瓦片中心为轴镜像（对纯色矩形不可见，但贴图时可见；此处为语义完整保留）
          const dx = f.h ? x + map.tileWidth : x
          const dy = f.v ? y + map.tileHeight : y
          v.g.beginFill(color)
          v.g.drawRect(dx, dy, f.h ? -map.tileWidth : map.tileWidth, f.v ? -map.tileHeight : map.tileHeight)
          v.g.endFill()
          if (pal.grid) v.g.lineStyle(1, pal.grid, 0.15).drawRect(x, y, map.tileWidth, map.tileHeight)
          tiles++
        }
      }
    })
    for (const [id, v] of this.views) {
      if (!seen.has(id)) {
        v.g.destroy()
        this.views.delete(id)
      }
    }
    return { layers: this.views.size, tiles }
  }

  destroy(): void {
    for (const v of this.views.values()) v.g.destroy()
    this.views.clear()
  }
}
