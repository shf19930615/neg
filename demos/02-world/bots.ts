import type { Bot } from '@neg/core-api'

export const bots: Record<string, Bot> = {
  /** 让探测器（Tag probe）往右走 */
  driver: { name: 'driver', skill: 0.5, selfTag: 'probe', decide: () => ({ axes: { x: 1 } }) },
  idle: { name: 'idle', skill: 0, decide: () => ({}) },
}
