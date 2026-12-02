/**
 * @neg/engine/world —— ECS 世界：按名字存储的组件、固定阶段系统管线、延迟销毁、
 * 状态哈希、快照/回滚、JSON 存档、只读数据表。
 */
export type { EntityId, Stage, System, SceneDef } from './types'
export { STAGES } from './types'
export { defineComponent, componentByName, registeredComponents } from './component'
export type { ComponentDefBase, ComponentInstance, ComponentDef, ComponentDefWithDefaults, AnyComponentFactory } from './component'
export { Position, Velocity, Collider, Visual, Tag } from './components'
export type { PositionData, VelocityData, ColliderData, ColliderShape, VisualData, VisualSpace, TagData } from './components'
export { DataStore } from './data'
export { defineSystem, defineScene, createWorld } from './scene'
export { World, isPlainData } from './world'
export type { WorldOptions, Store, EntityTemplate, SolidInfo, WorldStats, WorldSnapshot } from './world'
