import { DEFAULT_TILE_PALETTE, type TilePalette, type TileLayerViews } from '@neg/render-pixi'
import { mountDemo, type HudRow, type Shell } from '../../_shared/web/shell'
import api from '../api.json'
import { demo } from '../demo'
import { view } from '../view'
import entitiesJson from '../data/entities.yaml'
import level01 from '../data/levels/level01.json'
import tuningJson from '../data/tuning.yaml'

/** 瓦片调色板：默认色表 + 淡网格线（调试可见） */
const palette: TilePalette = { ...DEFAULT_TILE_PALETTE, grid: 0x000000 }

const shell: Shell = mountDemo(demo, view, {
  tiles: palette,
  data: { tuning: tuningJson, entities: entitiesJson, 'levels/level01': level01 },
  api,
  hud: (world): HudRow[] => [
    ['rects / solid cells', `${world.blackboard.get('rects')} / ${world.blackboard.get('cells')}`],
    ['statics', Number(world.blackboard.get('solids') ?? 0)],
    ['px / py', `${world.blackboard.get('px')} / ${world.blackboard.get('py')}`],
    ['grounded / wall', `${world.blackboard.get('grounded')} / ${world.blackboard.get('wall')}`],
    ['jumps / coins', `${world.blackboard.get('jumps')} / ${world.blackboard.get('coins')}`],
    ['anim frame (tick ms)', Number(world.blackboard.get('animFrame') ?? -1)],
    ['gid range', String(world.blackboard.get('gidRange') ?? '')],
    ['tile 3 source rect', String(world.blackboard.get('srcRect') ?? '')],
    ['controls', '←→ move · Space jump · 2 coins = over'],
    ['tile views', String((shell.renderer.tiles as TileLayerViews).sync(world, 400, 240).tiles)],
  ],
})
void shell
