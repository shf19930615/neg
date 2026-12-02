/**
 * 组件以**名字**为身份（不是对象引用）。
 * 原因：CLI / MCP 用 tsx 在运行时加载项目源码，项目 import 的 @neg/engine 与工具层 import 的可能不是同一个模块实例；
 * 按名字存储让内置组件在任何加载方式下都能正常工作，也让 data/entities.yaml 模板能用名字引用组件。
 * 代价：项目内组件名必须唯一；引擎内置名保留。
 */

export interface ComponentDefBase<T = unknown> {
  readonly name: string
  readonly __data?: T
}

export interface ComponentInstance<T = unknown> {
  readonly def: ComponentDefBase<T>
  readonly data: T
}

export type ComponentDef<T> = ComponentDefBase<T> & ((init: T) => ComponentInstance<T>)

export type ComponentDefWithDefaults<T> = ComponentDefBase<T> & ((init?: Partial<T>) => ComponentInstance<T>)

export type AnyComponentFactory = ComponentDefBase<any> & ((init?: any) => ComponentInstance<any>)

// 全局定义列表：只追加，同名后者覆盖（热重载重新求值模块时不会抛错）。每个 World 在创建时拷贝一份。
const registry: AnyComponentFactory[] = []
const reserved = new Set<string>()

function make<T>(name: string, defaults?: (init?: Partial<T>) => T): ComponentDefWithDefaults<T> | ComponentDef<T> {
  const def = (init?: Partial<T>): ComponentInstance<T> => ({
    def: def as unknown as ComponentDefBase<T>,
    data: defaults ? defaults(init) : (init as T),
  })
  Object.defineProperty(def, 'name', { value: name, enumerable: true, configurable: true })
  registry.push(def as AnyComponentFactory)
  return def as ComponentDefWithDefaults<T> | ComponentDef<T>
}

export function defineComponent<T>(name: string, defaults: (init?: Partial<T>) => T): ComponentDefWithDefaults<T>
export function defineComponent<T>(name: string): ComponentDef<T>
export function defineComponent<T>(name: string, defaults?: (init?: Partial<T>) => T): ComponentDefWithDefaults<T> | ComponentDef<T> {
  if (reserved.has(name)) throw new Error(`defineComponent: "${name}" is reserved by the engine`)
  return make(name, defaults)
}

/** 引擎内置组件专用：定义并保留名字。 */
export function defineBuiltin<T>(name: string, defaults: (init?: Partial<T>) => T): ComponentDefWithDefaults<T> {
  reserved.add(name)
  return make(name, defaults) as ComponentDefWithDefaults<T>
}

/** 最近一次以该名字定义的组件工厂。 */
export function componentByName(name: string): ComponentDefBase | undefined {
  for (let i = registry.length - 1; i >= 0; i--) {
    const d = registry[i]!
    if (d.name === name) return d
  }
  return undefined
}

/** 全部已定义组件（同名取最后一次定义），按首次定义顺序。 */
export function registeredComponents(): ComponentDefBase[] {
  const latest = new Map<string, AnyComponentFactory>()
  for (const d of registry) latest.set(d.name, d)
  return [...latest.values()]
}
