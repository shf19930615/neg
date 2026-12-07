import { FIXED_DT, Visual, parseFontFile, type World } from '@neg/engine'
import { FrameTimes, KEY_AXES, KEY_BUTTONS, silentAudio, type Game, type PerfStats, type PerfStatsLike, type WindowLike } from '@neg/platform'
import { TextureStore, type PixiRendererOptions, type RenderStats, type VisualRegistry } from '@neg/render-pixi'
import { mountDemo, type HudRow, type Shell } from '@neg/shell'
import api from '../api.json'
import { demo, tuning } from '../demo'
import { bots } from '../bots'
import { view } from '../view'
import { findTagged, round3 } from '../../_shared/kit'
import * as surface from './platform'

// yaml 已由 @neg/content/vite 插件在编译期按 content.ts 的 schema 校验
import entitiesJson from '../data/entities.yaml'
import tuningJson from '../data/tuning.yaml'
import fontsJson from '../data/fonts.yaml'

const data = { tuning: tuningJson, entities: entitiesJson, fonts: fontsJson }
const fonts = parseFontFile(fontsJson)

/** 棋盘格占位纹理（B7 资产管线接入后由图集替换） */
function makeTextures(): TextureStore {
  const ts = new TextureStore()
  ts.checker('checker', 24, 24, 0x39404d, 0x9aa3b2, 6)
  return ts
}

/** 壳层的短窗口帧时间（HUD 每帧推一次 rAF 间隔）；Game.perf 是 startGame 自己的环形缓冲 */
const hudFrames = new FrameTimes(120)
// eslint-disable-next-line no-restricted-properties -- 同上：壳层度量的起点
let hudLast = performance.now()

const shell: Shell = mountDemo(demo, view as VisualRegistry, {
  data,
  fonts,
  api,
  textures: makeTextures(),
  hud: (world: World, game: Game, stats: RenderStats): HudRow[] => {
    const t = tuning(world)
    const rect = world.get(findTagged(world, 'rect'), Visual)
    // 帧时间：Game.perf（startGame 的环形缓冲）+ 壳自己的短窗口（FrameTimes 直接用）—— neg stress 在真实 Chromium 里读的就是前者
    // eslint-disable-next-line no-restricted-properties -- 壳层帧时间度量：表现态（HUD），不进逻辑 / 哈希
    const now = performance.now()
    hudFrames.push((now - hudLast) / 1000)
    hudLast = now
    const gamePerf: PerfStatsLike = game.perf()
    const gameWork: PerfStatsLike = game.work()
    const recent: PerfStats = hudFrames.stats()
    return [
      ['frame p50/p95', `${gamePerf.p50.toFixed(1)} / ${gamePerf.p95.toFixed(1)} ms · 掉帧 ${gamePerf.over16}（壳窗口 ${recent.samples} 帧 p95 ${recent.p95.toFixed(1)}）`],
      ['work p50/p95', `${gameWork.p50.toFixed(2)} / ${gameWork.p95.toFixed(2)} ms · 超 17 ms ${gameWork.over16}（每帧主线程成本：与节奏分开看）`],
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
