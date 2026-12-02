import type { SceneDef, Stage, System } from './types'
import { World, type WorldOptions } from './world'

export function defineSystem(stage: Stage, name: string, fn: System['fn']): System {
  return { name, stage, fn }
}

export function defineScene(def: SceneDef): SceneDef {
  return def
}

/** 场景 = 系统管线 + setup 钩子；createWorld 构造并执行 setup。 */
export function createWorld(scene: SceneDef, opts: WorldOptions = {}): World {
  return new World({ ...opts, systems: scene.systems, setup: scene.setup })
}

export type { WorldOptions }
