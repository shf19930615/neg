/**
 * @neg/platform —— 平台抽象层：Platform / Renderer 接口、WebPlatform、固定步长循环、startGame。
 */
export type {
  Platform, PlatformEnv, InputBridge, StorageBridge, AudioBridge, AnalyticsBridge, LifecycleBridge,
  Renderer, BotLike, GameOptions, Game, PerfStatsLike,
} from './types'
// AudioBridge / StorageBridge 的权威定义在 L0（audio / assets 模块），platform 实现它们；经 ./types 重导出
export { FixedStepLoop } from './loop'
export {
  WebPlatform, WebInput, WebStorage, silentAudio, KEY_AXES, KEY_BUTTONS,
} from './web'
export type { ListenerTarget, CanvasLike, WindowLike, StorageLike, KeyLike, PointerLike, WebPlatformOptions } from './web'
export { startGame } from './bootstrap'
export { FrameTimes } from './perf'
export type { PerfStats } from './perf'
export { WebAudio, browserAudioContext } from './audio'
export type { AudioContextLike, AudioBufferLike, AudioBufferSourceLike, GainLike, AudioNodeLike, WebAudioOptions, AudioContextFactory } from './audio'
