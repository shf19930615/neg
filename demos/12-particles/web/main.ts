import { particleCount } from '@neg/engine'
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
    ['particles', particleCount(world)],
    ['fire / fountain / burst', `${String(world.blackboard.get('fireCount'))} / ${String(world.blackboard.get('fountainCount'))} / ${String(world.blackboard.get('burstCount'))}`],
    ['bursts', Number(world.blackboard.get('bursts') ?? 0)],
    ['peak', Number(world.blackboard.get('peak') ?? 0)],
    ['paused', world.blackboard.get('paused') ? Boolean(world.blackboard.get('paused')) : null],
    ['dragging', String(world.blackboard.get('dragging') || '-')],
    ['controls', '按住发射器拖动 · 空白处 tap / 空格 放烟花 · X 暂停'],
    ['note', '粒子不进哈希；particles 随机流进哈希 → 同 seed 回放一致'],
  ],
})
void shell
