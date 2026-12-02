import { FIXED_DT, Visual, type World } from '@neg/engine'
import { KEY_AXES, KEY_BUTTONS, silentAudio, type Game, type WindowLike } from '@neg/platform'
import { TextureStore, type PixiRendererOptions, type RenderStats, type VisualRegistry } from '@neg/render-pixi'
import { mountDemo, type HudRow, type Shell } from '../../_shared/web/shell'
import api from '../api.json'
import { demo, tuning } from '../demo'
import { bots } from '../bots'
import { view } from '../view'
import { findTagged, round3 } from '../../_shared/kit'
import * as surface from './platform'

// yaml 已由 @neg/content/vite 插件在编译期按 content.ts 的 schema 校验
import entitiesJson from '../data/entities.yaml'
import tuningJson from '../data/tuning.yaml'

const data = { tuning: tuningJson, entities: entitiesJson }

/** 棋盘格占位纹理（B7 资产管线接入后由图集替换） */
function makeTextures(): TextureStore {
  const ts = new TextureStore()
  ts.checker('checker', 24, 24, 0x39404d, 0x9aa3b2, 6)
  return ts
}

const shell: Shell = mountDemo(demo, view as VisualRegistry, {
  data,
  api,
  textures: makeTextures(),
  hud: (world: World, game: Game, stats: RenderStats): HudRow[] => {
    const t = tuning(world)
    const rect = world.get(findTagged(world, 'rect'), Visual)
    return [
      ['rect.rotation', round3(rect?.rotation ?? 0)],
      ['rectX', Number(world.blackboard.get('rectX') ?? 0)],
      ['speed', `${t.rect.speed}${world.input.axes.x > 0 ? ' ×2' : ''}`],
      ['views/visible', `${stats.views}/${stats.visible}`],
      ['batches', stats.batches],
      ['env', surface.describeEnv(shell.platform.env)],
      ['input', surface.inputSummary(shell.platform.input, world.input)],
      ['storage', surface.storageSummary(shell.storage)],
      ['audio', surface.audioSummary(shell.platform.audio, 'sfx')],
      ['analytics', surface.analyticsSummary(shell.platform.analytics)],
      ['lifecycle', surface.lifecycleSummary(shell.platform.lifecycle)],
      ['renderer', surface.rendererSummary(shell.renderer)],
      ['bot', surface.botSummary(bots['spinner'] ?? null)],
      ['options', surface.optionsSummary({ platform: shell.platform, scene: demo.scene, renderer: shell.renderer, canvas: shell.canvas })],
      ['game', surface.gameSummary(game)],
      ['canvas', surface.canvasSummary(shell.canvas)],
      ['window', surface.windowSummary(window as unknown as WindowLike)],
      ['platform', surface.platformSummary(shell.platform)],
      ['hud loop', surface.loopSummary(shell.hudLoop)],
      ['keys', `${Object.keys(KEY_AXES).length} axis keys · ${Object.keys(KEY_BUTTONS).length} button keys`],
      ['sim loop', `${game.running ? 'running' : 'stopped'} · ${round3(FIXED_DT)}s`],
    ]
  },
})

// harness 接通一览：smoke 的职责就是把平台层 / 渲染层的每个入口都真实调用一次
const rendererOptions: PixiRendererOptions = { visuals: view, width: demo.viewSize!.w, height: demo.viewSize!.h, background: demo.background, enableFx: true }
void rendererOptions
void silentAudio.play('smoke') // 占位音频桥：静音，不抛错
void shell.textures.keys()
void shell.input.releaseAll() // WebInput：清空按住态
void shell.storage.remove('probe') // WebStorage：前缀隔离
console.info('[00-smoke]', demo.id, shell.renderer.stats(), shell.platform.env.target)
