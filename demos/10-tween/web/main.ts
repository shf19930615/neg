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
    ['easings', Number(world.blackboard.get('eases') ?? 0)],
    ['active tweens', Number(world.blackboard.get('active') ?? 0)],
    ['sequence dot x,y', (world.blackboard.get('seq') as number[] | undefined)?.join(',') ?? '-'],
    ['yoyo dot x', Number(world.blackboard.get('yoyoX') ?? 0)],
    ['note', '画廊 31 点各用一种缓动 repeat+yoyo；黄点 sequence（右→下→左）；粉点 sineInOut yoyo'],
  ],
})
void shell
