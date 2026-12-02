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
    ['pairs (this tick)', Number(world.blackboard.get('pairs') ?? 0)],
    ['begin / stay / end', `${world.blackboard.get('begin')} / ${world.blackboard.get('stay')} / ${world.blackboard.get('end')}`],
    ['ball×ball / wall / post', `${world.blackboard.get('ballBall')} / ${world.blackboard.get('ballWall')} / ${world.blackboard.get('ballPost')}`],
    ['mean speed', Number(world.blackboard.get('meanSpeed') ?? 0)],
    ['statics (StaticGrid)', Number(world.blackboard.get('statics') ?? 0)],
    ['manual broadphase cells', Number(world.blackboard.get('manualCells') ?? 0)],
    ['colliders', Number(world.blackboard.get('cells') ?? 0)],
    ['layers', 'ball=layer(1) wall=layer(2) ghost=layer(3) mask 0'],
  ],
})
void shell
