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
    ['grounded', String(world.blackboard.get('grounded') ?? false)],
    ['coyote left (s)', Number(world.blackboard.get('coyote') ?? 0)],
    ['buffer left (s)', Number(world.blackboard.get('buffer') ?? 0)],
    ['landed this tick', String(world.blackboard.get('landedThisTick') ?? false)],
    ['px / py', `${world.blackboard.get('px')} / ${world.blackboard.get('py')}`],
    ['mirror grounded', String(world.blackboard.get('mirrorGrounded') ?? '-')],
    ['drop left (s)', Number(world.blackboard.get('drop') ?? 0)],
    ['riding / vy', `${world.blackboard.get('riding')} / ${world.blackboard.get('rideVy')}`],
    ['mover dist', Number(world.blackboard.get('moverDist') ?? -1)],
    ['zone begins', Number(world.blackboard.get('zoneBegins') ?? 0)],
    ['coins', Number(world.blackboard.get('coins') ?? 0)],
    ['topdown hit / x', `${world.blackboard.get('topdownHit')} / ${world.blackboard.get('topdownX')}`],
    ['controls', '←→ move · Space/↑ jump (tap = short, hold = full) · ↓+Space = drop through one-way · 3 coins = over'],
  ],
})
void shell
