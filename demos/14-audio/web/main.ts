import { synthAudio, setAudioBridge } from '@neg/engine'
import { mountDemo, type HudRow, type Shell } from '../../_shared/web/shell'
import api from '../api.json'
import { demo } from '../demo'
import { view } from '../view'
import type { SynthSpecData } from '../content'
import entitiesJson from '../data/entities.yaml'
import soundsJson from '../data/sounds.yaml'
import tuningJson from '../data/tuning.yaml'

const sounds = soundsJson as Record<string, SynthSpecData>

const shell: Shell = mountDemo(demo, view, {
  data: { tuning: tuningJson, sounds: soundsJson, entities: entitiesJson },
  api,
  hud: (world): HudRow[] => [
    ['sink', String(world.blackboard.get('_sink'))],
    ['unlocked', world.blackboard.get('audioUnlocked') ? Boolean(world.blackboard.get('audioUnlocked')) : null],
    ['played / dropped', `${String(world.blackboard.get('audioPlayed'))} / ${String(world.blackboard.get('audioDropped'))}`],
    ['master / sfx / music', `${(Number(world.blackboard.get('volMaster'))).toFixed(2)} / ${Number(world.blackboard.get('volSfx')).toFixed(2)} / ${Number(world.blackboard.get('volMusic')).toFixed(2)}`],
    ['sfx muted', world.blackboard.get('mutedSfx') ? Boolean(world.blackboard.get('mutedSfx')) : null],
    ['bgm', String(world.blackboard.get('bgm') ?? '-')],
    ['controls', '空格/C/V 或点击触控板 · X bgm · Esc 静音 sfx · ↑↓ master · ←→ music'],
    ['note', '壳把 sink 换成 WebAudio 并加载 synthAudio 样本；第一次按键 / 点击同时解锁 L0 与 AudioContext'],
  ],
})

// 浏览器：换 sink + 用 L0 合成的样本填充 WebAudio（同样的参数无头侧可分析 / 编码）
void shell.game.ready.then(() => {
  setAudioBridge(shell.game.world, shell.platform.audio)
  for (const [key, spec] of Object.entries(sounds)) shell.platform.audio.load(key, synthAudio(spec), 22050) // synthAudio 默认 22050 Hz：显式告诉桥，否则按 AudioContext 采样率播会快 2.18 倍
})
