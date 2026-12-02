import { defineComponent, defineSystem, type System } from '../world'

/**
 * 帧动画（L0 纯逻辑）：Clip 是数据（帧数 / fps / 循环），Animator 是组件状态（当前帧 / 播放中 / 速度）。
 * 表现层把 frame 映射到图集帧；逻辑层只决定"现在是第几帧"。
 */

export interface Clip {
  frames: number
  fps: number
  loop: boolean
}

export interface AnimatorData {
  clip: string
  frame: number
  /** 帧计时（单位：帧，0..frames），用于 speed 缩放 */
  t: number
  playing: boolean
  speed: number
  /** 非循环动画播完置 true（再 play 时复位） */
  done: boolean
}

export const Animator = defineComponent<AnimatorData>('Animator', (i) => ({ clip: '', frame: 0, t: 0, playing: true, speed: 1, done: false, ...i }))

export const ANIM_END_EVENT = 'anim:end'

const EPS = 1e-9

/** 动画时长（秒）；fps ≤ 0 → 0 */
export function clipDuration(clip: Clip): number {
  return clip.fps > 0 ? clip.frames / clip.fps : 0
}

/**
 * 推进一个动画（t 以帧为单位累加 dt·speed·fps）。
 * 返回 true = 本 tick 帧索引变化，或非循环动画刚播完（done 由 false → true，只发生一次）。
 */
export function advanceAnimator(a: AnimatorData, clip: Clip, dt: number): boolean {
  if (!a.playing || a.done) return false
  const prev = a.frame
  a.t += dt * a.speed * clip.fps
  let justDone = false
  // 1e-9：累加误差容差（15 × 1/15 可能是 0.9999999），否则帧边界会晚 1 tick
  if (a.t + EPS >= clip.frames) {
    if (clip.loop) a.t = (a.t + EPS) % clip.frames
    else {
      a.t = clip.frames - 1
      a.done = true
      a.playing = false
      justDone = true
    }
  }
  a.frame = Math.min(clip.frames - 1, Math.floor(a.t + EPS))
  return justDone || a.frame !== prev
}

/** 切换 / 重播（从第 0 帧开始） */
export function playAnimator(a: AnimatorData, clip: string): void {
  a.clip = clip
  a.t = 0
  a.frame = 0
  a.done = false
  a.playing = true
}

/**
 * 动画系统（sim 阶段）：clip 表来自 `world.data.get('animations')`（Record<string, Clip>）；
 * 推进所有 Animator；非循环动画播完的那一刻发 `anim:end` { id, clip }（每个动画只发一次）。
 */
export function animationSystem(): System {
  return defineSystem('sim', 'animation', (world, dt) => {
    const clips = world.data.has('animations') ? world.data.get<Record<string, Clip>>('animations') : {}
    world.query(Animator, (id, a) => {
      const clip = clips[a.clip]
      if (!clip) return
      const advanced = advanceAnimator(a, clip, dt)
      if (advanced && a.done) world.events.emit(ANIM_END_EVENT, { id, clip: a.clip })
    })
  })
}
