import type { Bot } from '@neg/core-api'

/** bot 的随机只用 ctx.rng；松开 / 归零要显式给（PartialInput 是合并语义） */
export const bots: Record<string, Bot> = {
  idle: { name: 'idle', skill: 0, decide: () => ({ axes: { x: 0 } }) },
  /** 一直往右走：吃完所有金币（场景结束） */
  runner: { name: 'runner', skill: 0.8, decide: () => ({ axes: { x: 1 } }) },
}
