import type { HoverState } from '@neg/engine'
import { mountDemo, type HudRow, type Shell } from '../../_shared/web/shell'
import api from '../api.json'
import { demo } from '../demo'
import { view } from '../view'
import entitiesJson from '../data/entities.yaml'
import tuningJson from '../data/tuning.yaml'

const shell: Shell = mountDemo(demo, view, {
  data: { tuning: tuningJson, entities: entitiesJson },
  api,
  hud: (world): HudRow[] => {
    // HUD 在第一步之前就可能渲染（ready 后立刻开始）：blackboard 键可能还没有
    const g = (world.blackboard.get('gestures') as Array<{ type: string; x: number; y: number }> | undefined) ?? []
    const held = (world.blackboard.get('held') as string[] | undefined) ?? []
    // 悬停位置：没有按下的鼠标也在（设计坐标）；离开画布 / 触屏 = null
    const mouse: HoverState | null = world.input.mouse
    return [
      ['axes', `${world.input.axes.x},${world.input.axes.y}`],
      ['held', held.join(',') || '-'],
      ['pressed this tick', Object.entries(world.input.pressed).filter(([, v]) => v).map(([k]) => k).join(',') || '-'],
      ['pointers down', Number(world.blackboard.get('pointersDown') ?? 0)],
      ['mouse (hover)', mouse ? `${Math.round(mouse.x)},${Math.round(mouse.y)}` : '-'],
      ['in center (unblocked)', Number(world.blackboard.get('inCenter') ?? 0)],
      ['gestures this tick', g.map((x) => `${x.type}@${Math.round(x.x)},${Math.round(x.y)}`).join(' ') || '-'],
      ['counts', ['tap', 'longPress', 'swipe', 'pinch'].map((k) => `${k}:${world.blackboard.get(`count_${k}`) ?? 0}`).join(' ')],
      ['flashes', Number(world.blackboard.get('flashes') ?? 0)],
      ['long-press held ticks', Number(world.blackboard.get('longHeldTicks') ?? 0)],
      ['cursor x', Number(world.blackboard.get('cursorX') ?? 0)],
      ['tip', 'tap / hold / swipe / pinch on canvas · WASD move · Space flash'],
    ]
  },
})
void shell
