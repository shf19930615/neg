import { PrefixStorage, decodePng, decodeWav, fontAtlasRects, hashBytes, hashPixels, parseFontFile, setAudioBridge, type Atlas, type ForgeManifest, type PixelBuffer } from '@neg/engine'
import { mountDemo, type HudRow, type Shell } from '@neg/shell'
import api from '../api.json'
import { demo, forgeOf, touchStorage } from '../demo'
import { view } from '../view'
import type { TuningData } from '../content'
import assetsFixedJson from '../data/assets.fixed.json'
import assetsJson from '../data/assets.json'
import entitiesJson from '../data/entities.yaml'
import filesJson from '../data/files.yaml'
import forgeJson from '../data/forge.yaml'
import fontsJson from '../data/fonts.yaml'
import soundsJson from '../data/sounds.yaml'
import tuningJson from '../data/tuning.yaml'

/** data/fonts.yaml → 字体表（图集字体 tiny12：BMFont 导入；字形纹理在 settle 里从 assets/tiny12.png 切出） */
const fonts = parseFontFile(fontsJson)

const save = (world: Shell['game']['world']): { visits: number; clicks: number } => world.blackboard.get('_save') as { visits: number; clicks: number }
/** 落盘文件 ↔ 清单 ↔ 生成器 的核对（ready 后异步填充；HUD 读它）—— 与 neg assets check 同一套规则 */
let files: { match: number; total: number; bad: string[] } | null = null

const shell: Shell = mountDemo(demo, view, {
  data: { tuning: tuningJson, sounds: soundsJson, entities: entitiesJson, files: filesJson, assets: assetsJson, 'assets.fixed': assetsFixedJson, forge: forgeJson, fonts: fontsJson },
  fonts,
  api,
  settle,
  hud: (world): HudRow[] => [
    ['forge', `${String(world.blackboard.get('forgeAssets'))} assets（${String(world.blackboard.get('forgeFiles'))} 个外部文件）· ${String(world.blackboard.get('forgeIssues'))} issues`],
    ['files', files ? `${files.match}/${files.total} match${files.bad.length ? ` (${files.bad.join(', ')})` : ''}` : 'loading assets/…'],
    ['hero', `palette ${String(world.blackboard.get('heroPalette'))} · alpha ${String(world.blackboard.get('heroAlpha'))} · frame diffs ≥ ${String(world.blackboard.get('heroMinDiff'))}`],
    ['forged audio dB', Object.entries(world.blackboard.get('audioDb') as Record<string, number>).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(' ')],
    ['theme seam', String((world.blackboard.get('audioSeam') as Record<string, number>)['theme'])],
    ['manifest issues', (world.blackboard.get('manifestIssues') as string[]).join(' | ')],
    ['atlas', `${String(world.blackboard.get('atlasW'))}×${String(world.blackboard.get('atlasH'))} · ${String(world.blackboard.get('atlasRects'))} rects · overlaps ${String(world.blackboard.get('atlasOverlaps'))}`],
    ['visits / clicks', `${save(world).visits} / ${save(world).clicks}`],
    ['keys', '空格 a = jump（+记一次点击）· X b = pickup · C x = explosion · V y = BGM 开 / 关'],
    ['note', '壳 fetch assets/ 里的文件 + manifest.json：文件哈希 ↔ 清单、生成器 ↔ 清单（外部文件 bg 只对清单）；WAV 样本按真实采样率进 WebAudio；刷新页面 visits +1'],
  ],
})

const fetchBytes = async (rel: string): Promise<Uint8Array> => new Uint8Array(await (await fetch(new URL(rel, import.meta.url).href)).arrayBuffer())

// 浏览器：持久化存储 + 上传像素纹理 + 把 neg assets gen 落盘的文件读回来核对哈希、出声。
// 整段是壳的 settle：isReady 等它做完 → 确定性截图拍到的一定是换入文件之后的那一帧
// （曾是 ready.then 里的异步竞速：机器快时截图是占位符、慢时是美术稿，基线一天一个样）
async function settle(): Promise<void> {
  const world = shell.game.world
  world.blackboard.set('_storage', new PrefixStorage(shell.platform.storage, (tuningJson as TuningData).storage.prefix))
  touchStorage(world)
  const forge = forgeOf(world)
  const pixels = world.blackboard.get('_pixels') as Map<string, PixelBuffer>
  // 图集一次上传，子纹理按矩形切出（key = hero_i / 占位符 / tiles）；不再逐个上传
  shell.textures.fromAtlas('sheet', pixels.get('atlas')!, (world.blackboard.get('_atlas') as Atlas).rects)
  shell.renderer.refresh() // 首帧已经用品红占位画过一次：纹理就位后立刻重建视图（别等文件 fetch —— 确定性截图只渲染一帧）
  // 文件 ↔ 清单 ↔ 生成器：同一个哈希 = 落盘的就是规格现在的输出（外部文件资产没有页面侧生成结果，只对清单）
  let match = 0
  const bad: string[] = []
  const total = forge.spec.images.length + forge.spec.audio.length
  let manifest: ForgeManifest | null = null
  try {
    manifest = JSON.parse(new TextDecoder().decode(await fetchBytes('../assets/manifest.json'))) as ForgeManifest
  } catch {
    bad.push('manifest.json')
  }
  const needsRefresh: string[] = []
  for (const s of forge.spec.images) {
    try {
      const px = decodePng(await fetchBytes(`../assets/${s.file}`))
      const hash = hashPixels(px)
      const entry = manifest?.images.find((e) => e.key === s.key)
      const generated = forge.images.find((i) => i.key === s.key)
      // 外部文件（人交付的）：只对清单；生成资产：文件 = 清单 = 页面里的生成结果
      if (entry?.hash === hash && (!generated || generated.hash === hash)) match++
      else bad.push(s.key)
      if (s.key === 'tiles' || s.key === 'bg') {
        shell.textures.fromPixels(s.key, px) // 用文件解码出的像素替换：bg 无头时只是占位符，这里换成美术稿
        needsRefresh.push(s.key)
      } else if (s.key === 'tiny12' && fonts['tiny12']) {
        // 图集字体：整张图集一次上传，字形按 BMFont 矩形切子纹理（键 = tiny12/<字符>，视图按它取）
        shell.textures.fromAtlas('tiny12', px, fontAtlasRects(fonts['tiny12']))
        needsRefresh.push('tiny12')
      }
    } catch {
      bad.push(s.key)
    }
  }
  for (const s of forge.spec.audio) {
    try {
      const dec = decodeWav(await fetchBytes(`../assets/${s.file}`))
      const hash = hashBytes(dec.data)
      const entry = manifest?.audio.find((e) => e.key === s.key)
      const generated = forge.audio.find((a) => a.key === s.key)
      if (entry?.hash === hash && (!generated || generated.hash === hash)) match++
      else bad.push(s.key)
      shell.platform.audio.load(s.key, dec.samples, dec.info.sampleRate)
    } catch {
      bad.push(s.key)
    }
  }
  files = { match, total, bad }
  setAudioBridge(world, shell.platform.audio)
  if (needsRefresh.length) shell.renderer.refresh() // 换入文件像素后重建视图：下一次渲染（截图的 stepTo）用的就是美术稿
}
