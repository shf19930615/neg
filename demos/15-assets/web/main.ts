import { PrefixStorage, decodePng, decodeWav, hashBytes, hashPixels, setAudioBridge, type Atlas, type PixelBuffer } from '@neg/engine'
import { mountDemo, type HudRow, type Shell } from '../../_shared/web/shell'
import api from '../api.json'
import { demo, forgeOf, touchStorage } from '../demo'
import { view } from '../view'
import type { TuningData } from '../content'
import assetsFixedJson from '../data/assets.fixed.json'
import assetsJson from '../data/assets.json'
import entitiesJson from '../data/entities.yaml'
import filesJson from '../data/files.yaml'
import forgeJson from '../data/forge.yaml'
import soundsJson from '../data/sounds.yaml'
import tuningJson from '../data/tuning.yaml'

const save = (world: Shell['game']['world']): { visits: number; clicks: number } => world.blackboard.get('_save') as { visits: number; clicks: number }
/** 落盘文件 ↔ 生成结果的核对（ready 后异步填充；HUD 读它） */
let files: { match: number; total: number; bad: string[] } | null = null

const shell: Shell = mountDemo(demo, view, {
  data: { tuning: tuningJson, sounds: soundsJson, entities: entitiesJson, files: filesJson, assets: assetsJson, 'assets.fixed': assetsFixedJson, forge: forgeJson },
  api,
  hud: (world): HudRow[] => [
    ['forge', `${String(world.blackboard.get('forgeAssets'))} assets · ${String(world.blackboard.get('forgeIssues'))} budget issues`],
    ['files', files ? `${files.match}/${files.total} match${files.bad.length ? ` (${files.bad.join(', ')})` : ''}` : 'loading assets/…'],
    ['hero', `palette ${String(world.blackboard.get('heroPalette'))} · alpha ${String(world.blackboard.get('heroAlpha'))} · frame diffs ≥ ${String(world.blackboard.get('heroMinDiff'))}`],
    ['forged audio dB', Object.entries(world.blackboard.get('audioDb') as Record<string, number>).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(' ')],
    ['theme seam', String((world.blackboard.get('audioSeam') as Record<string, number>)['theme'])],
    ['manifest issues', (world.blackboard.get('manifestIssues') as string[]).join(' | ')],
    ['atlas', `${String(world.blackboard.get('atlasW'))}×${String(world.blackboard.get('atlasH'))} · ${String(world.blackboard.get('atlasRects'))} rects · overlaps ${String(world.blackboard.get('atlasOverlaps'))}`],
    ['visits / clicks', `${save(world).visits} / ${save(world).clicks}`],
    ['keys', '空格 a = jump（+记一次点击）· X b = pickup · C x = explosion · V y = BGM 开 / 关'],
    ['note', '壳 fetch assets/*.png|wav → decodePng / decodeWav → 对 forge 的哈希；WAV 样本按真实采样率进 WebAudio；刷新页面 visits +1'],
  ],
})

const fetchBytes = async (rel: string): Promise<Uint8Array> => new Uint8Array(await (await fetch(new URL(rel, import.meta.url).href)).arrayBuffer())

// 浏览器：持久化存储 + 上传像素纹理 + 把 neg assets gen 落盘的文件读回来核对哈希、出声
void shell.game.ready.then(async () => {
  const world = shell.game.world
  world.blackboard.set('_storage', new PrefixStorage(shell.platform.storage, (tuningJson as TuningData).storage.prefix))
  touchStorage(world)
  const forge = forgeOf(world)
  const pixels = world.blackboard.get('_pixels') as Map<string, PixelBuffer>
  // 图集一次上传，子纹理按矩形切出（key = hero_i / 占位符 / tiles / bg）；不再逐个上传
  shell.textures.fromAtlas('sheet', pixels.get('atlas')!, (world.blackboard.get('_atlas') as Atlas).rects)
  shell.renderer.refresh() // 首帧已经用品红占位画过一次：纹理就位后立刻重建视图（别等文件 fetch —— 确定性截图只渲染一帧）
  // 文件 ↔ 生成器：同一个哈希 = 落盘的就是规格现在的输出
  let match = 0
  const bad: string[] = []
  for (const s of forge.spec.images) {
    try {
      const px = decodePng(await fetchBytes(`../assets/${s.file}`))
      if (hashPixels(px) === forge.images.find((i) => i.key === s.key)!.hash) match++
      else bad.push(s.key)
      if (s.key === 'tiles' || s.key === 'bg') shell.textures.fromPixels(s.key, px) // 用文件解码出的像素替换生成像素：证明文件本身可用
    } catch {
      bad.push(s.key)
    }
  }
  for (const s of forge.spec.audio) {
    try {
      const dec = decodeWav(await fetchBytes(`../assets/${s.file}`))
      if (hashBytes(dec.data) === forge.audio.find((a) => a.key === s.key)!.hash) match++
      else bad.push(s.key)
      shell.platform.audio.load(s.key, dec.samples, dec.info.sampleRate)
    } catch {
      bad.push(s.key)
    }
  }
  files = { match, total: forge.spec.images.length + forge.spec.audio.length, bad }
  setAudioBridge(world, shell.platform.audio)
})
