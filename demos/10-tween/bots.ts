import type { Bot } from '@neg/core-api'

export const bots: Record<string, Bot> = {
  idle: { name: 'idle', skill: 0, decide: () => ({}) },
}
