import { parseFontFile } from '@neg/engine'
import { TextureStore, type ParticleViews, type PixiRenderer } from '@neg/render-pixi'
import { mountDemo, type HudRow, type Shell } from '@neg/shell'
import api from '../api.json'
import { demo } from '../demo'
import { view } from '../view'
import entitiesJson from '../data/entities.yaml'
import tuningJson from '../data/tuning.yaml'
import fontsJson from '../data/fonts.yaml'

/** 纹理（B7 资产管线接入前：程序化棋盘格 / 纯色 + tint） */
function makeTextures(): TextureStore {
  const ts = new TextureStore()
  ts.checker('orb', 16, 16, 0x60a5fa, 0x1e3a8a, 4)
  ts.put('hero', ts.solid(0xffffff))
  return ts
}

const shell: Shell = mountDemo(demo, view, {
  data: { tuning: tuningJson, entities: entitiesJson, fonts: fontsJson },
  fonts: parseFontFile(fontsJson),
  api,
  textures: makeTextures(),
  hud: (world, _game, stats): HudRow[] => {
    const renderer: PixiRenderer = shell.renderer
    const particles: ParticleViews = renderer.particleViews
    return [
    ['buildFrame total', Number(world.blackboard.get('total') ?? 0)],
    ['visible (L0, margin 64)', Number(world.blackboard.get('visible') ?? 0)],
    ['culled (L0)', Number(world.blackboard.get('culled') ?? 0)],
    ['visible if no cull', Number(world.blackboard.get('visibleNoCull') ?? 0)],
    ['texts', Number(world.blackboard.get('texts') ?? 0)],
    ['renderer visible / views', `${stats.visible} / ${stats.views}`],
    ['renderer culled / texts', `${stats.culled} / ${stats.texts}`],
    ['particle views', particles.size],
    ['cull margin (C)', renderer.cullMargin === Infinity ? 'off' : `${renderer.cullMargin}px`],
    ['controls', '方向键移动 · C 关闭/开启剔除（表现层）'],
    ['note', 'L0 统计用 margin 64；渲染器默认 96。关剔除后 L0 数字不变、画面更满'],
    ]
  },
})

window.addEventListener('keydown', (e) => {
  if (e.key !== 'c' && e.key !== 'C') return
  shell.renderer.cullMargin = shell.renderer.cullMargin === Infinity ? 96 : Infinity
})
