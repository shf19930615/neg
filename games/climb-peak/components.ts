import { defineComponent } from '@neg/engine'

/**
 * climb-peak 的项目组件（demo.ts 把它们交给工具层显式注册；单独一个文件是为了 bots / probes 引用它时不绕回 demo.ts）。
 * 巡逻敌人：方向 + 被踩扁后的状态 —— 纯数据，进哈希 / 快照。
 */
export interface PatrolData {
  dir: number
  dead: boolean
  /** 被踩扁后多少 tick 移除 */
  despawnAt: number
}

export const Patrol = defineComponent<PatrolData>('Patrol', () => ({ dir: -1, dead: false, despawnAt: 0 }))
