import { Position, Tag } from '@neg/engine'
import { mountDemo, type HudRow, type Shell } from '../../_shared/web/shell'
import { findTagged, round3 } from '../../_shared/kit'
import api from '../api.json'
import { demo, tuning } from '../demo'
import { view } from '../view'
import entitiesJson from '../data/entities.yaml'
import tuningJson from '../data/tuning.yaml'

const shell: Shell = mountDemo(demo, view, {
  data: { tuning: tuningJson, entities: entitiesJson },
  api,
  hud: (world): HudRow[] => {
    const t = tuning(world)
    const stats = world.stats()
    const probe = world.get(findTagged(world, 'probe'), Position)
    return [
      ['snapshot every', t.snapshotEvery],
      ['rewind at', t.rewindAt],
      ['rewinds', Number(world.blackboard.get('rewinds') ?? 0)],
      ['entities', stats.entities],
      ['dying this tick', Number(world.blackboard.get('dying') ?? 0)],
      ['probe x', round3(probe?.x ?? 0)],
      ['probe detects', Number(world.blackboard.get('detects') ?? 0)],
      ['sensor range', `${t.sensor.range} px（光束）`],
      ['querySolids 全屏 / mask=2', `${world.blackboard.get('solids')} / ${world.blackboard.get('solidsMasked')}`],
      ['dump rows', Number(world.blackboard.get('dumpRows') ?? 0)],
      ['event types', Object.keys(world.eventCounts()).sort().join(',')],
      ['systems', world.systems().pre.length + world.systems().sim.length + world.systems().post.length + world.systems().cleanup.length],
      ['nested probe', String(world.blackboard.get('probeReport') ?? '').split('\n')[0] ?? ''],
      ['first tags', world.dump([Tag.name], 4).map((r) => (r[Tag.name] as { value: string } | undefined)?.value).join(',')],
    ]
  },
})
void shell
