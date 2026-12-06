import type { TilePalette } from '@neg/render-pixi'
import { TweenManager, decodePng, decodeWav, hashBytes, hashPixels, setAudioBridge, type ForgeManifest, type ForgeResult, type PixelBuffer, type World } from '@neg/engine'
import type { PixiRenderer } from '@neg/render-pixi'
import { mountGame, type HudRow, type Shell } from '../../_shared/web/game'
import { demo } from '../demo'
import { view } from '../view'
import type { TuningData } from '../content'
import animationsJson from '../data/animations.yaml'
import entitiesJson from '../data/entities.yaml'
import forgeJson from '../data/forge.yaml'
import levelJson from '../data/levels/peak01.json'
import tuningJson from '../data/tuning.yaml'

/**
 * 浏览器壳：纹理（forge 像素 → fromPixels，首帧后上传 + refresh）、音频（WAV 样本按真实采样率进 WebAudio）、
 * 震屏（L0 只记 shakeSeq / shakeMag，这里用 tween 衰减）、重开请求（整页重载）、瓦片调色板（按 gid 取色）。
 */

// 关卡 JSON 由 negContent 插件在编译期按 content.ts 的 schema（'levels/peak01'）校验并支持热重载 ——
// 曾只认 yaml：这里得手动 safeParse（FRICTION.md #7，已修）

/** 瓦片调色板：下标 = gid（firstgid 1）：草 / 泥土 / 石头 / 雪 / 木板；其余 gid 不会出现在 ground 层 */
const tiles: TilePalette = { colors: [0x000000, 0x4ade80, 0x92400e, 0x64748b, 0xf1f5f9, 0xb45309] }

const t = tuningJson as TuningData
const fmtTime = (ticks: number): string => {
  const secs = Math.floor(ticks / 60)
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
}

/** 落盘文件 ↔ 清单 ↔ 生成器 的核对（ready 后异步填充；HUD 读它）—— 与 neg assets check 同一套规则 */
let files: { match: number; total: number; bad: string[] } | null = null

const shell: Shell = mountGame(demo, view, {
  tiles,
  data: { tuning: tuningJson, animations: animationsJson, entities: entitiesJson, forge: forgeJson, 'levels/peak01': levelJson },
  hud: (world): HudRow[] => [
    ['lives / hp', `${String(world.blackboard.get('lives'))} / ${String(world.blackboard.get('hp'))}`],
    ['coins / stomps', `${String(world.blackboard.get('coins'))} / ${String(world.blackboard.get('stomps'))}`],
    ['time / deaths', `${fmtTime(Number(world.blackboard.get('timeTicks')))} / ${String(world.blackboard.get('deaths'))}`],
    ['px / py', `${String(world.blackboard.get('px'))} / ${String(world.blackboard.get('py'))}`],
    ['cam', `${String(world.blackboard.get('camX'))}, ${String(world.blackboard.get('camY'))}`],
    ['jumps / landings', `${String(world.blackboard.get('jumps'))} / ${String(world.blackboard.get('landings'))}`],
    ['sfx played / dropped', `${String(world.blackboard.get('audioPlayed'))} / ${String(world.blackboard.get('audioDropped'))}`],
    ['state', world.blackboard.get('won') === true ? 'won' : world.blackboard.get('gameOver') === true ? 'game over' : world.blackboard.get('dying') === true ? 'dying' : 'playing'],
    ['assets', files ? `${files.match}/${files.total} match${files.bad.length ? ` (${files.bad.join(', ')})` : ''}` : 'loading assets/…'],
    ['keys', '←→/AD 移动 · 空格/↑ 跳（长按满跳）· Esc/P 重开 · 点 RESTART 重开'],
  ],
  // 震屏 / 重开都在壳的每帧回调里（ShellOptions.onFrame）—— 不必再开第三个 rAF 循环（FRICTION.md #8，已修）
  onFrame: ({ world, renderer, dt }) => fx(world, renderer, dt),
})

const fetchBytes = async (rel: string): Promise<Uint8Array> => new Uint8Array(await (await fetch(new URL(rel, import.meta.url).href)).arrayBuffer())

void shell.game.ready.then(async () => {
  const world = shell.game.world
  // 纹理：forge 在 setup 里无头生成的像素 = neg assets gen 落盘的那份
  const pixels = world.blackboard.get('_pixels') as Map<string, PixelBuffer>
  for (const [key, buf] of pixels) shell.textures.fromPixels(key, buf)
  shell.renderer.refresh() // 首帧已经用品红占位画过一次：纹理就位后立刻重建视图（别等文件 fetch —— 确定性截图只渲染一帧）
  // 音频：setup 里的样本按真实采样率注册；换成平台 sink（未解锁时 WebAudio 暂存，首次按键 / 按下后出声）
  const forge = world.blackboard.get('_forge') as ForgeResult
  setAudioBridge(world, shell.platform.audio)
  for (const a of forge.audio) shell.platform.audio.load(a.key, a.samples, a.sampleRate)
  // 文件 ↔ 清单 ↔ 生成器：同一个哈希 = 落盘的就是规格现在的输出
  let match = 0
  const bad: string[] = []
  let manifest: ForgeManifest | null = null
  try {
    manifest = JSON.parse(new TextDecoder().decode(await fetchBytes('../assets/manifest.json'))) as ForgeManifest
  } catch {
    bad.push('manifest.json')
  }
  for (const s of forge.spec.images) {
    try {
      const hash = hashPixels(decodePng(await fetchBytes(`../assets/${s.file}`)))
      if (manifest?.images.find((e) => e.key === s.key)?.hash === hash && forge.images.find((i) => i.key === s.key)?.hash === hash) match++
      else bad.push(s.key)
    } catch {
      bad.push(s.key)
    }
  }
  for (const s of forge.spec.audio) {
    try {
      const hash = hashBytes(decodeWav(await fetchBytes(`../assets/${s.file}`)).data)
      if (manifest?.audio.find((e) => e.key === s.key)?.hash === hash && forge.audio.find((a) => a.key === s.key)?.hash === hash) match++
      else bad.push(s.key)
    } catch {
      bad.push(s.key)
    }
  }
  files = { match, total: forge.spec.images.length + forge.spec.audio.length, bad }
})

// 震屏：L0 只记 shakeSeq（进哈希）；表现层用 TweenManager 把 shakeMag 按 quadOut 衰减（不进哈希、不影响逻辑）。
// 重开：L0 记 restartRequested，壳据此整页重载。两者都由壳每帧调用 fx（先于下一次渲染生效）
const tween = new TweenManager()
const shake = { v: 0 }
let lastSeq = Number(shell.game.world.blackboard.get('shakeSeq'))
function fx(world: World, renderer: PixiRenderer, dt: number): void {
  tween.update(dt)
  const seq = Number(world.blackboard.get('shakeSeq'))
  if (seq !== lastSeq) {
    lastSeq = seq
    shake.v = Number(world.blackboard.get('shakeMag')) || t.fx.shake.hit
    tween.to({ target: shake, to: { v: 0 }, duration: 0.35, ease: 'quadOut' })
  }
  if (shake.v > 0.05) renderer.shake(shake.v, 1)
  if (world.blackboard.get('restartRequested')) location.reload()
}
