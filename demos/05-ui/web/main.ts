import { Position, createPixels, setPixel, type PixelBuffer } from '@neg/engine'
import { mountDemo, type HudRow, type Shell } from '@neg/shell'
import { findTagged, round3 } from '../../_shared/kit'
import api from '../api.json'
import { demo } from '../demo'
import { view } from '../view'
import entitiesJson from '../data/entities.yaml'
import tuningJson from '../data/tuning.yaml'

/** 九宫格源图：24×24 圆角胶囊（四边各 10 px 固定不拉伸，中间 4×4 拉伸）—— 任何尺寸的按钮都用它 */
function pill9(): PixelBuffer {
  const buf = createPixels(24, 24)
  const inside = (x: number, y: number): boolean => {
    const r = 10
    const cx = x < r ? r : x > 23 - r ? 23 - r : x
    const cy = y < r ? r : y > 23 - r ? 23 - r : y
    return (x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r - 2
  }
  for (let y = 0; y < 24; y++) {
    for (let x = 0; x < 24; x++) {
      if (!inside(x, y)) continue
      const edge = !inside(x + 1, y) || !inside(x - 1, y) || !inside(x, y + 1) || !inside(x, y - 1)
      const c = edge ? 0x1d4ed8 : y < 12 ? 0x93c5fd : 0x60a5fa
      setPixel(buf, x, y, c, 255)
    }
  }
  return buf
}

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
      ['kit', `tab ${world.blackboard.get('tab')} · stepper ${world.blackboard.get('stepper')} · scroll ${world.blackboard.get('scroll')} · changes ${world.blackboard.get('changes')} · rowClicks ${world.blackboard.get('rowClicks')} · pillTaps ${world.blackboard.get('pillTaps')} · pageWindow ${world.blackboard.get('pageWindow')}`],
      ['blocked pointers', Number(world.blackboard.get('blocked') ?? 0)],
      ['dot', `${round3(dot?.x ?? 0)},${round3(dot?.y ?? 0)}`],
      ['tip', '左侧：按钮 / 滑杆 / 开关 可点，面板阻挡指针，空白处按住 → 粉点跟随；右侧：页签 / 步进 / 拖动列表 / 九宫格按钮'],
    ]
  },
})
shell.textures.fromPixels('pill9', pill9()) // 九宫格源图在首帧前就位（kitPill 视图）
void shell
