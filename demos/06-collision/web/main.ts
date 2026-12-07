import { mountDemo, type HudRow, type Shell } from '@neg/shell'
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
    ['gate begin/stay/end', `${world.blackboard.get('gateBegin')} / ${world.blackboard.get('gateStay')} / ${world.blackboard.get('gateEnd')}`],
    ['gate in solids/colliders', `${world.blackboard.get('gateInSolids')} / ${world.blackboard.get('gateInColliders')}`],
    ['laser dist / hit', `${world.blackboard.get('laserDist')} / ${world.blackboard.get('laserHit')}`],
    ['mean speed', Number(world.blackboard.get('meanSpeed') ?? 0)],
    ['statics (StaticGrid)', Number(world.blackboard.get('statics') ?? 0)],
    ['manual broadphase cells', Number(world.blackboard.get('manualCells') ?? 0)],
    ['colliders', Number(world.blackboard.get('cells') ?? 0)],
    ['layers', 'ball=layer(1) wall=layer(2) ghost=layer(3) mask 0'],
  ],
})
void shell
