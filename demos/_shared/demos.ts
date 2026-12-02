import { demo as smoke } from '../00-smoke/demo'
import { demo as d_01_core } from '../01-core/demo'
import { demo as d_02_world } from '../02-world/demo'
import { demo as d_03_input } from '../03-input/demo'
import { demo as d_04_screen } from '../04-screen/demo'
import { demo as d_05_ui } from '../05-ui/demo'
import { demo as d_06_collision } from '../06-collision/demo'
import { demo as d_07_physics } from '../07-physics/demo'
import type { DemoDef } from '@neg/core-api'

/** 全部 demo 的登记表（hub 页与 vite 多页入口都以它为准）。新增 demo 在这里加一行。 */
export const allDemos: DemoDef[] = [smoke, d_01_core, d_02_world, d_03_input, d_04_screen, d_05_ui, d_06_collision, d_07_physics]
