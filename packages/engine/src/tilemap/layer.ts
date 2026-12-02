import { defineComponent } from '../world/component'

/**
 * 瓦片图层组件（表现层读取）：引用 data 里的地图（key）与图层名；瓦片按 gid 着色 / 贴图，按相机剔除，按 tick 做瓦片动画。
 * 实体不需要 Position（地图原点 = 世界原点）。
 */
export interface TileLayerData {
  /** world.data 的 key，如 'levels/level01' */
  map: string
  /** Tiled 图层名 */
  layer: string
  z: number
  /** 可选：调色板 key（表现层 TextureStore / 调色板名）；缺省按 gid 哈希着色 */
  palette: string
}

export const TileLayer = defineComponent<TileLayerData>('TileLayer', (i) => ({ map: '', layer: '', z: 0, palette: '', ...i }))
