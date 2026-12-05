import { Rng, TweenManager, makePlaceholder, setAudioBridge, synthAudio, type PixelBuffer } from '@neg/engine'
import { FixedStepLoop } from '@neg/platform'
import { mountDemo, type HudRow, type Shell } from '../../_shared/web/shell'
import api from '../api.json'
import { demo } from '../demo'
import { view } from '../view'
import type { SoundsData, TuningData } from '../content'
import animationsJson from '../data/animations.yaml'
import entitiesJson from '../data/entities.yaml'
import soundsJson from '../data/sounds.yaml'
import tuningJson from '../data/tuning.yaml'

const t = tuningJson as TuningData
const sounds = soundsJson as SoundsData

/** 占位符精灵（L0 makePlaceholder，同 seed 同像素）→ 纹理 */
function makeSprites(seed: number, size: number): Map<string, PixelBuffer> {
  const out = new Map<string, PixelBuffer>()
  const specs: Array<[string, [number, number]]> = [
    ['ship', [0x60a5fa, 0x1e3a8a]],
    ['grunt', [0xf472b6, 0x831843]],
    ['tank', [0xf59e0b, 0x78350f]],
    ['dart', [0xa78bfa, 0x4c1d95]],
  ]
  specs.forEach(([key, colors], i) => out.set(key, makePlaceholder({ w: size, h: size, kind: 'sprite', colors }, new Rng(seed + i))))
  return out
}

const shell: Shell = mountDemo(demo, view, {
  data: { tuning: tuningJson, entities: entitiesJson, animations: animationsJson, sounds: soundsJson },
  api,
  hud: (world): HudRow[] => [
    ['score', Number(world.blackboard.get('score') ?? 0)],
    ['hp', `${String(world.blackboard.get('hp'))} / ${String(world.blackboard.get('maxHp'))}`],
    ['wave', Number(world.blackboard.get('wave') ?? 0)],
    ['kills / escaped', `${String(world.blackboard.get('kills'))} / ${String(world.blackboard.get('escaped'))}`],
    ['shots / bullet hits', `${String(world.blackboard.get('shots'))} / ${String(world.blackboard.get('bulletHits'))}`],
    ['powerups', Number(world.blackboard.get('powerups') ?? 0)],
    ['sfx played / dropped', `${String(world.blackboard.get('audioPlayed'))} / ${String(world.blackboard.get('audioDropped'))}`],
    ['shake seq (tween)', Number(world.blackboard.get('shakeSeq') ?? 0)],
    ['controls', 'WASD/方向键移动 · Space/A 开火 · 点击 reset 重开 · 拖滑杆调 music'],
  ],
})

// 浏览器：纹理（首帧后上传 + refresh）、音频（换 sink + 合成样本）、tween 驱动的震屏、重开请求
void shell.game.ready.then(() => {
  const world = shell.game.world
  for (const [key, buf] of makeSprites(t.sprites.seed, t.sprites.size)) shell.textures.fromPixels(key, buf)
  shell.renderer.refresh()
  setAudioBridge(world, shell.platform.audio)
  for (const [key, spec] of Object.entries(sounds)) shell.platform.audio.load(key, synthAudio(spec, new Rng(1)), (spec as { sampleRate?: number }).sampleRate ?? 22050) // noise 需要 rng；22050 Hz 样本要按真实采样率注册

  // 震屏：L0 只记 shakeSeq（进哈希）；表现层用 TweenManager 把幅度按 quadOut 衰减（不进哈希、不影响逻辑）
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
        shake.v = t.fx.shakeAmount
        tween.to({ target: shake, to: { v: 0 }, duration: 0.35, ease: 'quadOut' })
      }
      if (shake.v > 0.05) shell.renderer.shake(shake.v, 1)
      if (world.blackboard.get('restartRequested')) location.reload()
    },
    1 / 60,
  )
  void fxLoop.start()
})
