import { mountDemo, type HudRow, type Shell } from '../../_shared/web/shell'
import api from '../api.json'
import { demo } from '../demo'
import { view } from '../view'
import entitiesJson from '../data/entities.yaml'
import tuningJson from '../data/tuning.yaml'

const shell: Shell = mountDemo(demo, view, {
  data: { tuning: tuningJson, entities: entitiesJson },
  api,
  hud: (world): HudRow[] => [
    ['active cam x,y,zoom', (world.blackboard.get('cam') as number[] | undefined)?.join(',') ?? '-'],
    ['cull rect', (world.blackboard.get('cull') as number[] | undefined)?.join(',') ?? '-'],
    ['player on screen', (world.blackboard.get('playerScreen') as number[] | undefined)?.join(',') ?? '-'],
    ['screen center → world', (world.blackboard.get('centerBack') as number[] | undefined)?.join(',') ?? '-'],
    ['minimap viewport (norm)', (world.blackboard.get('minimapViewport') as number[] | undefined)?.join(',') ?? '-'],
    ['minimap rect (design)', (world.blackboard.get('minimapRect') as number[] | undefined)?.join(',') ?? '-'],
    ['cameras', String(world.count({ name: 'Camera' } as never))],
    ['controls', 'WASD/←→↑↓ move · X 缩小 / Y 放大（0.5..2）'],
    ['note', '多相机视口合成属于表现层（未实现）；小地图相机只作为数据与外框'],
  ],
})
void shell
