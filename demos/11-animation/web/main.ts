import { mountDemo, type HudRow, type Shell } from '../../_shared/web/shell'
import api from '../api.json'
import { demo } from '../demo'
import { view } from '../view'
import animationsJson from '../data/animations.yaml'
import entitiesJson from '../data/entities.yaml'
import tuningJson from '../data/tuning.yaml'

const shell: Shell = mountDemo(demo, view, {
  data: { tuning: tuningJson, entities: entitiesJson, animations: animationsJson },
  api,
  hud: (world): HudRow[] => [
    ['hero clip', String(world.blackboard.get('heroClip') ?? '-')],
    ['hero frame', Number(world.blackboard.get('heroFrame') ?? 0)],
    ['hero speed', Number(world.blackboard.get('heroSpeed') ?? 0)],
    ['hero x', Number(world.blackboard.get('heroX') ?? 0)],
    ['hit frame / done', `${String(world.blackboard.get('hitFrame'))} / ${world.blackboard.get('hitDone') ? 'done' : 'playing'}`],
    ['hit ends / replays', `${String(world.blackboard.get('hitEnds'))} / ${String(world.blackboard.get('replays'))}`],
    ['controls', 'X walk · Y spin · Enter idle · B speedScale · A 木桩播 hit'],
    ['note', '每个角色下方一排帧槽 = clip.frames，黄色是当前帧'],
  ],
})
void shell
