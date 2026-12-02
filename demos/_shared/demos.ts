import { demo as smoke } from '../00-smoke/demo'
import type { DemoDef } from '@neg/core-api'

/** 全部 demo 的登记表（hub 页与 vite 多页入口都以它为准）。新增 demo 在这里加一行。 */
export const allDemos: DemoDef[] = [smoke]
