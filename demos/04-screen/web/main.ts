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
    const fit = world.blackboard.get('fit') as Record<string, number | string>
    const content = world.blackboard.get('content') as Record<string, number>
    const safe = world.blackboard.get('safeRect') as Record<string, number>
    return [
      ['mode', String(fit?.mode ?? '-')],
      ['scale', Number(fit?.scale ?? 0)],
      ['offset', `${fit?.offsetX ?? 0}, ${fit?.offsetY ?? 0}`],
      ['view (design)', `${fit?.viewW ?? 0} × ${fit?.viewH ?? 0}`],
      ['content rect (canvas)', `${content?.x ?? 0},${content?.y ?? 0} ${content?.w ?? 0}×${content?.h ?? 0}`],
      ['safe area (design)', `${safe?.x ?? 0},${safe?.y ?? 0} ${safe?.w ?? 0}×${safe?.h ?? 0}`],
      ['view center', (world.blackboard.get('viewCenter') as number[] | undefined)?.join(',') ?? '-'],
      ['keys', '1-4 = a/b/x/y 模式 · →/↓ 下一个模式'],
    ]
  },
})

// 画布尺寸来自真实画布（窗口变化时更新），L0 的 fit 系统据此重算
const canvas = shell.canvas
const push = (): void => {
  shell.game.world.blackboard.set('canvas', { w: canvas.width, h: canvas.height })
  shell.platform.requestAnimationFrame(push)
}
shell.platform.requestAnimationFrame(push)
void shell
