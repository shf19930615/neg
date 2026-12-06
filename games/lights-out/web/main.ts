import { PrefixStorage, decodePng, decodeWav, hashBytes, hashPixels, requestBgm, setAudioBridge, type ForgeManifest } from '@neg/engine'
import { mountGame, type HudRow, type Shell } from '../../_shared/web/game'
import { attachStorage, demo, forgeOf, pixelsOf, progressOf } from '../demo'
import { view } from '../view'
import type { LevelsData, TuningData } from '../content'
import entitiesJson from '../data/entities.yaml'
import forgeJson from '../data/forge.yaml'
import levelsJson from '../data/levels.yaml'
import tuningJson from '../data/tuning.yaml'

const t = tuningJson as TuningData
const levelCount = (levelsJson as LevelsData).levels.length


/** 落盘文件 ↔ 清单 ↔ 生成器 的核对（ready 后异步填充；HUD 读它）—— 与 neg assets check 同一套规则 */
let files: { match: number; total: number; bad: string[] } | null = null

const shell: Shell = mountGame(demo, view, {
  data: { tuning: tuningJson, levels: levelsJson, entities: entitiesJson, forge: forgeJson },
  hud: (world): HudRow[] => {
    const bb = world.blackboard
    const progress = progressOf(world)
    const cleared = Object.values(progress).filter((e) => e.stars >= 1).length
    const saved = Object.values(progress).reduce((a, e) => a + e.stars, 0)
    return [
      ['level', `${Number(bb.get('level')) + 1} / ${levelCount}`],
      ['moves / par', `${String(bb.get('moves'))} / ${String(bb.get('par'))}`],
      ['lit', Number(bb.get('litCount'))],
      ['won / allClear', `${String(bb.get('won'))} / ${String(bb.get('allClear'))}`],
      ['session', `solved ${String(bb.get('levelsSolved'))} · stars ${String(bb.get('starsTotal'))}`],
      ['saved', `${cleared}/${levelCount} cleared · ${saved}/${levelCount * 3} stars · writes ${String(bb.get('saveWrites'))}`],
      ['undo / reset', `${String(bb.get('undos'))} / ${String(bb.get('resets'))}`],
      ['audio played / dropped', `${String(bb.get('audioPlayed'))} / ${String(bb.get('audioDropped'))}`],
      ['forge', `${String(bb.get('forgeAssets'))} assets · ${String(bb.get('forgeIssues'))} issues`],
      ['files', files ? `${files.match}/${files.total} match${files.bad.length ? ` (${files.bad.join(', ')})` : ''}` : 'loading assets/…'],
      ['controls', '鼠标 / 触屏：点格子翻灯 · Undo / Reset / Sound / 关卡按钮 · 全灭过关'],
    ]
  },
})

/**
 * games/ 共用一个 vite dev server：任何游戏的 data/*.yaml 变更都会把 `neg:content { key, value }` 广播到所有页面（payload 没有游戏标识），
 * 壳会无脑 reloadKey → 本页的 tuning / levels 被换成别的游戏的 → 下一步就崩（neg stress 在并发开发时随机失败）。
 * 这里在同一条事件里把"结构与我的静态数据不同"的值换回去；自己的 yaml 改动（数值 / 同结构）照常热重载。
 */
const STATIC_DATA: Record<string, unknown> = { tuning: tuningJson, levels: levelsJson, entities: entitiesJson, forge: forgeJson }
function shapeOf(v: unknown, depth = 0): string {
  if (v === null || typeof v !== 'object') return typeof v
  if (depth > 3) return '…'
  if (Array.isArray(v)) return `[${v.length > 0 ? shapeOf(v[0], depth + 1) : ''}]`
  return `{${Object.keys(v).sort().map((k) => `${k}:${shapeOf((v as Record<string, unknown>)[k], depth + 1)}`).join(',')}}`
}
import.meta.hot?.on('neg:content', (payload: { key: string; value: unknown }) => {
  const mine = STATIC_DATA[payload.key]
  if (mine !== undefined && shapeOf(payload.value) !== shapeOf(mine)) {
    shell.game.reloadKey(payload.key, mine)
    console.warn(`[lights-out] 忽略了别的游戏的热重载（${payload.key} 的数据结构与本游戏不同）`)
  }
})

const fetchBytes = async (rel: string): Promise<Uint8Array> => new Uint8Array(await (await fetch(new URL(rel, import.meta.url).href)).arrayBuffer())

// 浏览器：持久化存档 + 上传像素纹理 + WebAudio + 把 neg assets gen 落盘的文件读回来核对哈希
void shell.game.ready.then(async () => {
  const world = shell.game.world
  // 1. 存档：localStorage（平台 WebStorage 已带 neg: 前缀）再套游戏前缀 → 重读进度（关卡按钮的绿色 / 评价星）
  attachStorage(world, new PrefixStorage(shell.platform.storage, t.storage.prefix))
  // 2. 纹理：forge 产出的像素上传 → 重建视图（首帧已用品红占位画过一次）
  for (const [key, buf] of pixelsOf(world)) shell.textures.fromPixels(key, buf)
  shell.renderer.refresh()
  // 3. 音频：换 WebAudio sink；样本按真实采样率注册（先用无头生成的，下面再用文件解码的覆盖）
  const forge = forgeOf(world)
  setAudioBridge(world, shell.platform.audio)
  for (const a of forge.audio) shell.platform.audio.load(a.key, a.samples, a.sampleRate)
  // 4. 文件 ↔ 清单 ↔ 生成器：同一个哈希 = 落盘的就是规格现在的输出；WAV 样本用文件里的（真实采样率）
  let match = 0
  const bad: string[] = []
  const total = forge.spec.images.length + forge.spec.audio.length
  let manifest: ForgeManifest | null = null
  try {
    manifest = JSON.parse(new TextDecoder().decode(await fetchBytes('../assets/manifest.json'))) as ForgeManifest
  } catch {
    bad.push('manifest.json')
  }
  for (const s of forge.spec.images) {
    try {
      const px = decodePng(await fetchBytes(`../assets/${s.file}`))
      const hash = hashPixels(px)
      const entry = manifest?.images.find((e) => e.key === s.key)
      const generated = forge.images.find((i) => i.key === s.key)
      if (entry?.hash === hash && (!generated || generated.hash === hash)) match++
      else bad.push(s.key)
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
  // BGM 已在 L0 请求过；样本就位后再请求一次（解锁后的第一个 tick 交付）
  requestBgm(world, null)
  requestBgm(world, t.audio.bgm)
})
