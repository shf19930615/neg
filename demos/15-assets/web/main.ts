import { PrefixStorage, type PixelBuffer } from '@neg/engine'
import { mountDemo, type HudRow, type Shell } from '../../_shared/web/shell'
import api from '../api.json'
import { demo, touchStorage } from '../demo'
import { view } from '../view'
import type { TuningData } from '../content'
import assetsFixedJson from '../data/assets.fixed.json'
import assetsJson from '../data/assets.json'
import entitiesJson from '../data/entities.yaml'
import filesJson from '../data/files.yaml'
import soundsJson from '../data/sounds.yaml'
import tuningJson from '../data/tuning.yaml'

const save = (world: Shell['game']['world']): { visits: number; clicks: number } => world.blackboard.get('_save') as { visits: number; clicks: number }

const shell: Shell = mountDemo(demo, view, {
  data: { tuning: tuningJson, sounds: soundsJson, entities: entitiesJson, files: filesJson, assets: assetsJson, 'assets.fixed': assetsFixedJson },
  api,
  hud: (world): HudRow[] => [
    ['manifest issues', (world.blackboard.get('manifestIssues') as string[]).join(' | ')],
    ['fixed issues', Number(world.blackboard.get('fixedIssues'))],
    ['placeholder hashes', Object.values(world.blackboard.get('placeholderHashes') as Record<string, string>).join(' ')],
    ['frames / current', `${String(world.blackboard.get('frameCount'))} / ${String(world.blackboard.get('currentFrame'))}`],
    ['atlas', `${String(world.blackboard.get('atlasW'))}×${String(world.blackboard.get('atlasH'))} · ${String(world.blackboard.get('atlasRects'))} rects · overlaps ${String(world.blackboard.get('atlasOverlaps'))}`],
    ['wav', `${String(world.blackboard.get('wavBytes'))} B @ ${String(world.blackboard.get('wavSampleRate'))} Hz`],
    ['visits / clicks', `${save(world).visits} / ${save(world).clicks}`],
    ['controls', 'A = 记一次点击（写存档）；刷新页面 visits +1'],
    ['note', '壳把 _storage 换成 localStorage 包装（刷新仍在），把 PixelBuffer 上传为纹理（TextureStore.fromPixels）'],
  ],
})

// 浏览器：换持久化存储 + 上传像素纹理（sheet 本身不画）
void shell.game.ready.then(() => {
  const world = shell.game.world
  world.blackboard.set('_storage', new PrefixStorage(shell.platform.storage, (tuningJson as TuningData).storage.prefix))
  touchStorage(world)
  const pixels = world.blackboard.get('_pixels') as Map<string, PixelBuffer>
  const atlas = world.blackboard.get('_atlas') as { rects: Array<{ key: string; x: number; y: number; w: number; h: number }> }
  // 图集一次上传，子纹理按矩形切出（key = frame_i / 占位符 key）；不再逐个上传
  shell.textures.fromAtlas('sheet', pixels.get('atlas')!, atlas.rects)
  shell.renderer.refresh() // 首帧已经用品红占位画过一次：纹理就位后重建视图
})
