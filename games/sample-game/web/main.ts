import type { PixelBuffer } from '@neg/engine'
import { mountGame, type HudRow, type Shell } from '../../_shared/web/game'
import { demo } from '../demo'
import { view } from '../view'
import entitiesJson from '../data/entities.yaml'
import forgeJson from '../data/forge.yaml'
import tuningJson from '../data/tuning.yaml'

const shell: Shell = mountGame(demo, view, {
  data: { tuning: tuningJson, entities: entitiesJson, forge: forgeJson }, // entities = 实体模板（spawnFrom）
  hud: (world): HudRow[] => [
    ['score', String(world.blackboard.get('score'))],
    ['x', String(world.blackboard.get('x'))],
    ['forge', `${String(world.blackboard.get('forgeAssets'))} assets · ${String(world.blackboard.get('forgeIssues'))} issues`],
    ['keys', '← → / A D 移动 · 空格 = pickup 音效'],
  ],
})

// 纹理：forge 产出的像素上传（接人做资源后改为 fetch assets/*.png → decodePng → 对清单哈希 → fromPixels，见 15-assets）
void shell.game.ready.then(() => {
  const world = shell.game.world
  const pixels = world.blackboard.get('_pixels') as Map<string, PixelBuffer>
  for (const [key, buf] of pixels) shell.textures.fromPixels(key, buf)
  shell.renderer.refresh() // 首帧已用品红占位画过一次：纹理就位后重建视图
  const forge = world.blackboard.get('_forge') as { audio: Array<{ key: string; samples: Float32Array; sampleRate: number }> }
  for (const a of forge.audio) shell.platform.audio.load(a.key, a.samples, a.sampleRate)
})
