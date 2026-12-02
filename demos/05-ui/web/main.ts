import { Position } from '@neg/engine'
import { mountDemo, type HudRow, type Shell } from '../../_shared/web/shell'
import { findTagged, round3 } from '../../_shared/kit'
import api from '../api.json'
import { demo } from '../demo'
import { view } from '../view'
import entitiesJson from '../data/entities.yaml'
import tuningJson from '../data/tuning.yaml'

const shell: Shell = mountDemo(demo, view, {
  data: { tuning: tuningJson, entities: entitiesJson },
  api,
  hud: (world): HudRow[] => {
    const ev = world.blackboard.get('uiEvents') as Record<string, number>
    const dot = world.get(findTagged(world, 'dot'), Position)
    return [
      ['clicks', Number(world.blackboard.get('clicks') ?? 0)],
      ['toggles', Number(world.blackboard.get('toggles') ?? 0)],
      ['slider', Number(world.blackboard.get('slider') ?? 0)],
      ['dragging / pressed', `${world.blackboard.get('dragging')} / ${world.blackboard.get('pressed')}`],
      ['checked', String(world.blackboard.get('checked') ?? false)],
      ['ui events', `↓${ev?.downs ?? 0} ↑${ev?.ups ?? 0} tap ${ev?.taps ?? 0} cancel ${ev?.cancels ?? 0}`],
      ['blocked pointers', Number(world.blackboard.get('blocked') ?? 0)],
      ['dot', `${round3(dot?.x ?? 0)},${round3(dot?.y ?? 0)}`],
      ['tip', '按钮 / 滑杆 / 开关 可点；面板阻挡指针；空白处按住 → 粉点跟随'],
    ]
  },
})
void shell
