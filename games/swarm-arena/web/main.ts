import { FixedStepLoop } from '@neg/platform'
import { TweenManager, decodePng, decodeWav, hashBytes, hashPixels, setAudioBridge, type ForgeManifest, type ForgeSpec, type PixelBuffer } from '@neg/engine'
import { mountGame, type HudRow, type Shell } from '../../_shared/web/game'
import { demo } from '../demo'
import { view } from '../view'
import entitiesJson from '../data/entities.yaml'
import forgeJson from '../data/forge.yaml'
import tuningJson from '../data/tuning.yaml'

/** 落盘文件 ↔ 清单 ↔ 页面内生成结果（ready 后异步填充；HUD 读它）—— 与 neg assets check 同一套规则 */
let files: { match: number; total: number; bad: string[] } | null = null

const shell: Shell = mountGame(demo, view, {
  data: { tuning: tuningJson, entities: entitiesJson, forge: forgeJson },
  hud: (world): HudRow[] => [
    ['score', Number(world.blackboard.get('score') ?? 0)],
    ['hp', `${String(world.blackboard.get('hp'))} / ${String(world.blackboard.get('maxHp'))}`],
    ['wave / kills', `${String(world.blackboard.get('wave'))} / ${String(world.blackboard.get('kills'))}`],
    ['combo / max', `${String(world.blackboard.get('combo'))} / ${String(world.blackboard.get('maxCombo'))}`],
    ['enemies / bullets / pickups', `${String(world.blackboard.get('enemiesAlive'))} / ${String(world.blackboard.get('bulletsAlive'))} / ${String(world.blackboard.get('pickupsAlive'))}`],
    ['shots / hits / taken', `${String(world.blackboard.get('shots'))} / ${String(world.blackboard.get('bulletHits'))} / ${String(world.blackboard.get('hits'))}`],
    ['pickups h/s/r', `${String(world.blackboard.get('heals'))} / ${String(world.blackboard.get('spreads'))} / ${String(world.blackboard.get('rapids'))}`],
    ['spread / rapid left', `${Math.max(0, Number(world.blackboard.get('spreadUntil')) - world.tick)} / ${Math.max(0, Number(world.blackboard.get('rapidUntil')) - world.tick)} tick`],
    ['game over / restarts', `${String(world.blackboard.get('gameOver'))} / ${String(world.blackboard.get('restarts'))}`],
    ['best', `${String(world.blackboard.get('bestScore'))} (wave ${String(world.blackboard.get('bestWave'))})`],
    ['sfx played / dropped', `${String(world.blackboard.get('audioPlayed'))} / ${String(world.blackboard.get('audioDropped'))}`],
    ['aim (rad)', Number(world.blackboard.get('aimAngle') ?? 0)],
    ['assets', `${String(world.blackboard.get('forgeAssets'))} forged · ${String(world.blackboard.get('forgeIssues'))} issues · files ${files ? `${files.match}/${files.total} match${files.bad.length ? ` (${files.bad.join(', ')})` : ''}` : 'loading…'}`],
    ['controls', 'WASD / 方向键移动 · 鼠标瞄准（自动射击）· 空格 / Enter 或点 RESTART 重开'],
    ['note', '敌人从四条边缘成簇涌来；碰到你会扣血并自毁。连击 2.5 s 内连杀：10 连 ×2、25 连 ×3、50 连 ×4'],
  ],
})

// 鼠标悬停 → 瞄准。WebInput 只报"按下中"的指针（悬停位置不进 InputState），所以由壳把悬停位置写进私有键 _mouse（表现层输入，不进哈希）
const canvas = shell.canvas
canvas.addEventListener('pointermove', (e) => {
  const p = shell.input.toDesign(e, canvas)
  shell.game.world.blackboard.set('_mouse', { x: p.x, y: p.y })
})

const fetchBytes = async (rel: string): Promise<Uint8Array> => new Uint8Array(await (await fetch(new URL(rel, import.meta.url).href)).arrayBuffer())

// 浏览器：上传 forge 像素纹理（首帧后 → refresh）、换音频 sink 并按真实采样率加载样本、tween 驱动震屏、核对 assets/ 文件哈希
void shell.game.ready.then(async () => {
  const world = shell.game.world
  const pixels = world.blackboard.get('_pixels') as Map<string, PixelBuffer>
  for (const [key, buf] of pixels) shell.textures.fromPixels(key, buf)
  shell.renderer.refresh() // 首帧已用品红占位画过一次：纹理就位后立刻重建视图（别等文件 fetch —— 确定性截图只渲染一帧）
  const forge = world.blackboard.get('_forge') as { spec: ForgeSpec; images: Array<{ key: string; hash: string }>; audio: Array<{ key: string; hash: string; samples: Float32Array; sampleRate: number }> }
  setAudioBridge(world, shell.platform.audio)
  for (const a of forge.audio) shell.platform.audio.load(a.key, a.samples, a.sampleRate) // 22050 Hz 样本按真实采样率注册（否则快 2.18 倍）
  // 震屏：L0 只记 shakeSeq / shakeMag（进哈希）；表现层用 TweenManager 把幅度按 quadOut 衰减（不进哈希、不影响逻辑）
  const tween = new TweenManager()
  const shake = { v: 0 }
  let lastSeq = Number(world.blackboard.get('shakeSeq'))
  const fxLoop = new FixedStepLoop(
    shell.platform,
    () => {
      tween.update(1 / 60)
      const seq = Number(world.blackboard.get('shakeSeq'))
      if (seq !== lastSeq) {
        lastSeq = seq
        shake.v = Number(world.blackboard.get('shakeMag'))
        tween.to({ target: shake, to: { v: 0 }, duration: 0.3, ease: 'quadOut' })
      }
      if (shake.v > 0.05) shell.renderer.shake(shake.v, 1)
    },
    1 / 60,
  )
  void fxLoop.start()
  // 文件 ↔ 清单 ↔ 页面内生成结果：同一个哈希 = 落盘的就是规格现在的输出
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
      if (entry?.hash === hash && generated?.hash === hash) match++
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
      if (entry?.hash === hash && generated?.hash === hash) match++
      else bad.push(s.key)
    } catch {
      bad.push(s.key)
    }
  }
  files = { match, total, bad }
})
