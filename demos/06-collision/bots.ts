import type { Bot } from '@neg/core-api'

export const bots: Record<string, Bot> = {
  /** 不操作：球自己弹（纯物理观察） */
  idle: { name: 'idle', skill: 0, decide: () => ({}) },
}
