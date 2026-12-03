import { FixedStepLoop, type Platform, type AnalyticsBridge, type AudioBridge, type BotLike, type CanvasLike, type Game, type GameOptions, type InputBridge, type KeyLike, type LifecycleBridge, type ListenerTarget, type PlatformEnv, type PointerLike, type Renderer, type StorageBridge, type StorageLike, type WebPlatformOptions, type WindowLike } from '@neg/platform'
import type { Bot } from '@neg/core-api'
import type { Bus } from '@neg/engine'

/**
 * 平台层接口面速查：smoke demo 的 HUD 用这些小适配器把 @neg/platform 的每个类型都真实地用一遍。
 * 它们展示了每个接口"是什么、怎么读"—— 这正是 API 覆盖率要证明的事。
 */

export function describeEnv(env: PlatformEnv): string {
  return `${env.target} ${env.screen.w}×${env.screen.h} @${env.pixelRatio}x ${env.language}${env.safeArea ? ' safe' : ''}`
}

export function inputSummary(input: InputBridge, held: { axes: { x: number; y: number } }): string {
  const s = input.sample()
  return `axes ${held.axes.x},${held.axes.y} ptr ${s.pointers?.length ?? 0}`
}

export function storageSummary(storage: StorageBridge): string {
  const visits = Number(storage.get('visits') ?? '0') + 1
  storage.set('visits', String(visits))
  return `visits ${visits}`
}

export function audioSummary(audio: AudioBridge, bus: Bus): string {
  audio.setVolume(bus, 0.8)
  audio.mute(bus, false)
  return `${bus} 80%`
}

export function analyticsSummary(analytics: AnalyticsBridge): string {
  analytics.event('demo.open', { demo: '00-smoke' })
  return 'event demo.open'
}

export function lifecycleSummary(lifecycle: LifecycleBridge): string {
  let hidden = false
  lifecycle.onHide(() => (hidden = true))
  lifecycle.onShow(() => (hidden = false))
  return hidden ? 'hidden' : 'visible'
}

export function rendererSummary(r: Renderer): string {
  return r ? 'renderer ready' : 'renderer missing'
}

export function botSummary(b: BotLike | Bot | null): string {
  const skill = b && 'skill' in b ? b.skill : undefined
  return b ? `${b.name}${skill !== undefined ? ` (${skill})` : ''}` : 'no bot'
}

export function optionsSummary(o: GameOptions): string {
  return `${o.scene.name}${o.deterministic ? ' deterministic' : ''}${o.bot ? ` bot:${o.bot.name}` : ''}`
}

export function gameSummary(g: Game): string {
  return `tick ${g.world.tick}${g.over ? ' over' : ''}`
}

export function listenerSummary(t: ListenerTarget): string {
  const probe = (): void => {}
  t.addEventListener('neg:probe', probe)
  t.removeEventListener('neg:probe', probe)
  return 'listener ok'
}

export function canvasSummary(c: CanvasLike): string {
  const r = c.getBoundingClientRect()
  return `${Math.round(r.width)}×${Math.round(r.height)}`
}

export function windowSummary(w: WindowLike): string {
  return `${w.innerWidth ?? '?'}×${w.innerHeight ?? '?'} dpr ${w.devicePixelRatio ?? 1}`
}

export function storageLikeSummary(s: StorageLike): string {
  s.setItem('neg:probe', '1')
  const v = s.getItem('neg:probe')
  s.removeItem('neg:probe')
  return `roundtrip ${v === '1' ? 'ok' : 'fail'}`
}

export function keySummary(k: KeyLike): string {
  return k.code
}

export function pointerSummary(p: PointerLike): string {
  return `#${p.pointerId} @${Math.round(p.clientX)},${Math.round(p.clientY)}`
}

export function platformOptionsSummary(o: WebPlatformOptions): string {
  return [o.win ? 'win' : '', o.doc ? 'doc' : '', o.storage ? 'storage' : ''].filter(Boolean).join('+') || 'defaults'
}

export function platformSummary(p: Platform): string {
  return `${p.env.target} ${p.viewSize.w}×${p.viewSize.h} raf#${p.requestAnimationFrame(() => {})}`
}

export function loopSummary(loop: FixedStepLoop): string {
  return `${loop.running ? 'running' : 'stopped'} α=${loop.acc.alpha.toFixed(2)}`
}
