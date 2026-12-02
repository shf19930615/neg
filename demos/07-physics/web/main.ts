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
    ['grounded', String(world.blackboard.get('grounded') ?? false)],
    ['coyote left (s)', Number(world.blackboard.get('coyote') ?? 0)],
    ['buffer left (s)', Number(world.blackboard.get('buffer') ?? 0)],
    ['landed this tick', String(world.blackboard.get('landedThisTick') ?? false)],
    ['px / py', `${world.blackboard.get('px')} / ${world.blackboard.get('py')}`],
    ['mirror grounded', String(world.blackboard.get('mirrorGrounded') ?? '-')],
    ['coins', Number(world.blackboard.get('coins') ?? 0)],
    ['topdown hit / x', `${world.blackboard.get('topdownHit')} / ${world.blackboard.get('topdownX')}`],
    ['controls', '←→ move · Space/↑ jump (tap = short, hold = full) · 3 coins = over'],
  ],
})
void shell
