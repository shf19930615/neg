import type { DemoDef } from '@neg/core-api'

/** 自动发现 games/<name>/demo.ts（vite 处理这个 glob）—— 加游戏不需要改任何登记表 */
const modules = import.meta.glob<{ demo: DemoDef }>('../../../*/demo.ts', { eager: true })

export const allGames: DemoDef[] = Object.values(modules)
  .map((m) => m.demo)
  .sort((a, b) => (a.id < b.id ? -1 : 1))
