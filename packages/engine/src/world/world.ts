import { FIXED_DT } from '../core/time'
import { HashState, stableStringify } from '../core/hash'
import { rectsOverlap, type Rect } from '../core/math'
import { ALL_LAYERS } from '../core/layers'
import { RngStreams } from '../core/rng'
import { EventBus, type GameEvent } from '../core/events'
import { InputManager, type InputState, type InputSnapshot, type PartialInput } from '../input/input'
import { registeredComponents, type AnyComponentFactory, type ComponentDefBase, type ComponentInstance } from './component'
import { StaticGrid } from '../spatial/spatial'
import { solveCollisions } from '../collision/collision'
import { Collider, Position, type ColliderData, type ColliderShape, type PositionData } from './components'
import { DataStore } from './data'
import { STAGES, type EntityId, type Stage, type System } from './types'

export type Store = Map<EntityId, unknown>

export interface WorldOptions {
  seed?: number
  fixedDt?: number
  systems?: readonly System[]
  setup?: (world: World) => void
  data?: Record<string, unknown>
  eventLogSize?: number
  maxEventsPerTick?: number
  /** 空间哈希 cell 尺寸（默认 64） */
  cellSize?: number
  /** 是否每 tick 求解碰撞并发 Collision 事件（默认 true） */
  collision?: boolean
  /** 显式注册的组件（工具层从项目自己的引擎实例里读出来转交；同名覆盖内置） */
  components?: readonly ComponentDefBase[]
}

export interface EntityTemplate {
  components: Record<string, Record<string, unknown>>
}

/** querySolids 的返回项：位置 + 形状 + 层掩码。 */
export interface SolidInfo {
  id: EntityId
  x: number
  y: number
  shape: ColliderShape
  w: number
  h: number
  r: number
  layer: number
  mask: number
  static: boolean
  /** 单向平台（只从上方阻挡角色控制器） */
  oneWay: boolean
  /** 传感器：不阻挡，只发事件（querySolids 不返回，queryColliders 返回） */
  sensor: boolean
}

export interface WorldStats {
  tick: number
  entities: number
  components: Record<string, number>
}

export interface WorldSnapshot {
  version: 1
  tick: number
  nextId: number
  /** 组件名 → [(实体 id, 数据), …] */
  stores: Record<string, Array<[EntityId, unknown]>>
  /** 实体 id → 组件名列表 */
  members: Array<[EntityId, string[]]>
  blackboard: Record<string, unknown>
  rng: Record<string, number>
  input: InputSnapshot
  data: Record<string, unknown>
}

/** 可被快照 / 哈希的值：JSON 可往返的纯数据（有限数字、无类实例、无 Map/Set/函数）。 */
export function isPlainData(v: unknown, depth = 0): boolean {
  if (depth > 8) return false
  if (v === null) return true
  if (typeof v === 'object') {
    if (Array.isArray(v)) return v.every((x) => isPlainData(x, depth + 1))
    const o = v as object
    if (Object.getPrototypeOf(o) !== Object.prototype) return false
    return Object.values(o).every((x) => isPlainData(x, depth + 1))
  }
  if (typeof v === 'number') return Number.isFinite(v)
  return typeof v === 'string' || typeof v === 'boolean'
}

function clonePlain<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

/**
 * 组件数据的"JSON 可往返"检查：返回第一处不合规的位置（如 `tint`、`frames[2].x`），合规 → null。
 * 快照 / 存档 / 哈希都建立在"组件是纯数据"上：clonePlain 是 JSON 往返，NaN / Infinity / 函数 / 类实例 / Map / Date 一旦混进组件，
 * 快照就静默失真、restore 之后哈希对不上 —— 所以写入（spawn / add）时就报错（此前只有 blackboard 过滤，add / set 不校验）。
 * undefined 值的键算合规（JSON 往返会去掉它，哈希也不计它）；数字必须有限。
 */
function nonJsonPath(v: unknown, path = '', seen: Set<object> = new Set()): string | null {
  if (v === null || v === undefined || typeof v === 'string' || typeof v === 'boolean') return null
  if (typeof v === 'number') return Number.isFinite(v) ? null : `${path || '(根)'} = ${String(v)}`
  if (typeof v !== 'object') return `${path || '(根)'} 是 ${typeof v}`
  const o = v as object
  if (seen.has(o)) return `${path || '(根)'} 有循环引用`
  const proto = Object.getPrototypeOf(o)
  if (!Array.isArray(o) && proto !== Object.prototype && proto !== null) return `${path || '(根)'} 是 ${proto?.constructor?.name ?? '非纯对象'}（类实例 / Map / Date… 不进快照）`
  seen.add(o)
  let bad: string | null = null
  if (Array.isArray(o)) {
    for (let i = 0; i < o.length && !bad; i++) bad = nonJsonPath(o[i], `${path}[${i}]`, seen)
  } else {
    for (const [k, x] of Object.entries(o)) {
      bad = nonJsonPath(x, path ? `${path}.${k}` : k, seen)
      if (bad) break
    }
  }
  seen.delete(o)
  return bad
}

export class World {
  tick = 0

  readonly seed: number
  readonly fixedDt: number
  readonly rng: RngStreams
  readonly events: EventBus
  readonly data: DataStore
  /** 静态碰撞体常驻索引（spawn / add / remove / despawn 时维护） */
  readonly statics: StaticGrid
  /** 系统间共享的非实体状态。约定：`_` 前缀 = 私有状态（不进哈希 / 快照 / 指标）。要可快照的值必须是纯数据。 */
  readonly blackboard = new Map<string, unknown>()

  private readonly inputManager = new InputManager()
  private readonly solveCollision: boolean
  private readonly registry = new Map<string, AnyComponentFactory>()
  private readonly stores = new Map<string, Store>()
  private readonly members = new Map<EntityId, Set<string>>()
  private readonly systemsByStage: Record<Stage, System[]>
  private nextId: EntityId = 1
  private readonly despawnQueue: EntityId[] = []
  private readonly despawnSet = new Set<EntityId>()

  static readonly stages: readonly Stage[] = STAGES

  constructor(opts: WorldOptions = {}) {
    this.seed = opts.seed ?? 0
    this.fixedDt = opts.fixedDt ?? FIXED_DT
    this.rng = new RngStreams(this.seed)
    this.events = new EventBus(() => this.tick, opts.eventLogSize ?? 1024, opts.maxEventsPerTick ?? 10_000)
    this.data = new DataStore(opts.data)
    this.statics = new StaticGrid(opts.cellSize ?? 64)
    this.solveCollision = opts.collision ?? true
    for (const d of registeredComponents()) this.registry.set(d.name, d as AnyComponentFactory)
    for (const d of opts.components ?? []) this.registry.set(d.name, d as AnyComponentFactory)
    this.systemsByStage = { pre: [], sim: [], post: [], cleanup: [] }
    for (const s of opts.systems ?? []) this.systemsByStage[s.stage].push(s)
    opts.setup?.(this)
  }

  // ── 输入 ───────────────────────────────────────────────────────────────────

  get input(): InputState {
    return this.inputManager.state
  }

  /** 空间哈希 cell 尺寸 */
  get spatialCellSize(): number {
    return this.statics.size
  }

  setInput(p: PartialInput): void {
    this.inputManager.set(p)
  }

  // ── 组件注册 ───────────────────────────────────────────────────────────────

  registerComponents(...defs: ComponentDefBase[]): void {
    for (const d of defs) this.registry.set(d.name, d as AnyComponentFactory)
  }

  // ── 实体 ───────────────────────────────────────────────────────────────────

  /** 立即生效：本 tick 即可 get / query。 */
  spawn(...instances: ComponentInstance[]): EntityId {
    const id = this.nextId++
    for (const inst of instances) this.put(id, inst)
    if (!this.members.has(id)) this.members.set(id, new Set())
    return id
  }

  /** 从 data.entities 的模板生成；overrides 按组件名浅合并。 */
  spawnFrom(name: string, overrides: Record<string, Record<string, unknown>> = {}): EntityId {
    const templates = this.data.get<Record<string, EntityTemplate>>('entities')
    const tpl = templates[name]
    if (!tpl) throw new Error(`spawnFrom: unknown entity template "${name}"; known: ${Object.keys(templates).join(', ') || '(none)'}`)
    const instances: ComponentInstance[] = []
    for (const [compName, compData] of Object.entries(tpl.components)) {
      const factory = this.registry.get(compName)
      if (!factory) throw new Error(`spawnFrom("${name}"): component "${compName}" is not defined`)
      instances.push(factory({ ...compData, ...overrides[compName] } as Record<string, unknown>))
    }
    return this.spawn(...instances)
  }

  add(id: EntityId, ...instances: ComponentInstance[]): void {
    if (!this.alive(id)) throw new Error(`add: entity ${id} is not alive`)
    for (const inst of instances) this.put(id, inst)
  }

  remove(id: EntityId, def: ComponentDefBase): void {
    this.stores.get(def.name)?.delete(id)
    this.members.get(id)?.delete(def.name)
    if (def.name === Collider.name) this.statics.remove(id)
  }

  /** 延迟到 tick 末执行；之后 alive() 立即为 false。 */
  despawn(id: EntityId): void {
    if (!this.members.has(id) || this.despawnSet.has(id)) return
    this.despawnQueue.push(id)
    this.despawnSet.add(id)
  }

  alive(id: EntityId): boolean {
    return this.members.has(id) && !this.despawnSet.has(id)
  }

  get<C>(id: EntityId, def: ComponentDefBase<C>): C | undefined {
    return this.stores.get(def.name)?.get(id) as C | undefined
  }

  has(id: EntityId, ...defs: ComponentDefBase[]): boolean {
    const m = this.members.get(id)
    if (!m) return false
    for (const d of defs) if (!m.has(d.name)) return false
    return true
  }

  count(def: ComponentDefBase): number {
    return this.stores.get(def.name)?.size ?? 0
  }

  /** 全部实体 id，升序。 */
  ids(): EntityId[] {
    return [...this.members.keys()].sort((a, b) => a - b)
  }

  // ── 查询 ───────────────────────────────────────────────────────────────────

  query<A>(a: ComponentDefBase<A>, fn: (id: EntityId, a: A) => void): void
  query<A, B>(a: ComponentDefBase<A>, b: ComponentDefBase<B>, fn: (id: EntityId, a: A, b: B) => void): void
  query<A, B, C>(a: ComponentDefBase<A>, b: ComponentDefBase<B>, c: ComponentDefBase<C>, fn: (id: EntityId, a: A, b: B, c: C) => void): void
  query<A, B, C, D>(a: ComponentDefBase<A>, b: ComponentDefBase<B>, c: ComponentDefBase<C>, d: ComponentDefBase<D>, fn: (id: EntityId, a: A, b: B, c: C, d: D) => void): void
  query(...args: unknown[]): void {
    const fn = args.pop() as (id: EntityId, ...data: unknown[]) => void
    const names = (args as ComponentDefBase[]).map((d) => d.name)
    this.queryRaw(names, fn)
  }

  /**
   * 按组件名查询。迭代最小的存储、按插入顺序；其余存储按 id 取。
   * 确定性规则：不要在回调里 spawn / despawn / 增删组件（先收集，循环外执行）；不要用 remove+add 改变组件。
   */
  queryRaw(names: readonly string[], fn: (id: EntityId, ...data: unknown[]) => void): void {
    const n = names.length
    // 实现只展开到 4 个组件（下面的分支到 s3 为止）：更多时曾静默丢弃第 5 个 —— 明确报错（外部评审抓到）
    if (n > 4) throw new Error(`queryRaw: 最多 4 个组件（收到 ${n}：${names.join(', ')}）—— 拆成两次查询，或用 Tag / 层掩码分组`)
    if (n === 0) {
      for (const id of this.ids()) fn(id)
      return
    }
    const stores: Store[] = []
    for (const name of names) {
      const s = this.stores.get(name)
      if (!s) return
      stores.push(s)
    }
    let minIdx = 0
    for (let i = 1; i < n; i++) if (stores[i]!.size < stores[minIdx]!.size) minIdx = i
    const smallest = stores[minIdx]!
    if (n === 1) {
      for (const [id, a] of smallest) fn(id, a)
      return
    }
    if (minIdx === 0) {
      const s1 = stores[1]!, s2 = stores[2]!, s3 = stores[3]!
      if (n === 2) {
        for (const [id, a] of smallest) {
          const b = s1.get(id)
          if (b !== undefined) fn(id, a, b)
        }
      } else if (n === 3) {
        for (const [id, a] of smallest) {
          const b = s1.get(id)
          if (b === undefined) continue
          const c = s2.get(id)
          if (c !== undefined) fn(id, a, b, c)
        }
      } else {
        for (const [id, a] of smallest) {
          const b = s1.get(id)
          if (b === undefined) continue
          const c = s2.get(id)
          if (c === undefined) continue
          const d = s3.get(id)
          if (d !== undefined) fn(id, a, b, c, d)
        }
      }
      return
    }
    // 最小存储不是第一个：先取第一个组件，再按名字顺序补齐
    const first = stores[0]!
    const row: unknown[] = new Array(n)
    row[minIdx] = undefined
    for (const [id, v] of smallest) {
      const a = first.get(id)
      if (a === undefined) continue
      let ok = true
      for (let i = 1; i < n; i++) {
        if (i === minIdx) continue
        const x = stores[i]!.get(id)
        if (x === undefined) {
          ok = false
          break
        }
        row[i] = x
      }
      if (!ok) continue
      row[minIdx] = v
      if (n === 2) fn(id, a, row[1]!)
      else if (n === 3) fn(id, a, row[1]!, row[2]!)
      else fn(id, a, row[1]!, row[2]!, row[3]!)
    }
  }

  /** 与矩形相交的实心体（静态 + 动态，不含传感器），可按层掩码过滤 —— 角色控制器 / raycast 用它。 */
  querySolids(rect: Rect, mask: number = ALL_LAYERS): SolidInfo[] {
    return this.queryCollidersImpl(rect, mask, false)
  }

  /** 与矩形相交的全部碰撞体，含传感器（触发区 / 拾取范围这类「里面有什么」的查询）。 */
  queryColliders(rect: Rect, mask: number = ALL_LAYERS): SolidInfo[] {
    return this.queryCollidersImpl(rect, mask, true)
  }

  private queryCollidersImpl(rect: Rect, mask: number, withSensors: boolean): SolidInfo[] {
    const out: SolidInfo[] = []
    const push = (id: EntityId): void => {
      const pd = this.stores.get(Position.name)?.get(id) as PositionData | undefined
      const cd = this.stores.get(Collider.name)?.get(id) as ColliderData | undefined
      if (!pd || !cd || (mask & cd.layer) === 0) return
      if (!withSensors && cd.sensor) return
      const hw = cd.shape === 'aabb' ? cd.w / 2 : cd.r
      const hh = cd.shape === 'aabb' ? cd.h / 2 : cd.r
      if (!rectsOverlap(rect, { x: pd.x - hw, y: pd.y - hh, w: hw * 2, h: hh * 2 })) return
      out.push({ id, x: pd.x, y: pd.y, shape: cd.shape, w: cd.w, h: cd.h, r: cd.r, layer: cd.layer, mask: cd.mask, static: cd.static, oneWay: cd.oneWay === true, sensor: cd.sensor === true })
    }
    for (const id of this.statics.query(rect)) push(id)
    // 动态体：线性扫描（数量小；B4 性能目标 10× 时再引入动态空间哈希）
    const colliders = this.stores.get(Collider.name)
    if (colliders) {
      for (const id of colliders.keys()) {
        const cd = colliders.get(id) as ColliderData
        if (cd.static) continue
        push(id)
      }
    }
    return out
  }

  // ── 运行 ───────────────────────────────────────────────────────────────────

  step(n = 1): void {
    for (let i = 0; i < n; i++) this.stepOnce()
  }

  private stepOnce(): void {
    this.snapshotPrev()
    this.inputManager.beginTick()
    this.runStage('pre')
    this.runStage('sim')
    this.runStage('post')
    if (this.solveCollision) solveCollisions(this)
    this.events.flush()
    this.runStage('cleanup')
    this.flushDespawns()
    this.tick++
  }

  private snapshotPrev(): void {
    const store = this.stores.get(Position.name)
    if (!store) return
    for (const p of store.values()) {
      const d = p as PositionData
      d.px = d.x
      d.py = d.y
    }
  }

  private runStage(stage: Stage): void {
    for (const s of this.systemsByStage[stage]) s.fn(this, this.fixedDt)
  }

  private flushDespawns(): void {
    if (this.despawnQueue.length === 0) return
    for (const id of this.despawnQueue) {
      const names = this.members.get(id)
      if (names) for (const n of names) this.stores.get(n)?.delete(id)
      this.members.delete(id)
      this.statics.remove(id)
    }
    this.despawnQueue.length = 0
    this.despawnSet.clear()
  }

  private put(id: EntityId, inst: ComponentInstance): void {
    const name = inst.def.name
    // 写入时校验（spawn / add / spawnFrom 都经过这里）：组件数据必须 JSON 可往返，否则快照静默失真
    const bad = nonJsonPath(inst.data)
    if (bad) throw new Error(`component ${name}: 数据必须 JSON 可往返 —— ${bad}`)
    let store = this.stores.get(name)
    if (!store) {
      store = new Map()
      this.stores.set(name, store)
    }
    store.set(id, inst.data)
    let m = this.members.get(id)
    if (!m) {
      m = new Set()
      this.members.set(id, m)
    }
    m.add(name)
    if (name === Collider.name) this.indexStatic(id)
  }

  /** 静态碰撞体进常驻索引（位置变化时游戏应调用 reindex） */
  indexStatic(id: EntityId): void {
    const c = this.stores.get(Collider.name)?.get(id) as ColliderData | undefined
    const p = this.stores.get(Position.name)?.get(id) as PositionData | undefined
    if (!c || !c.static) {
      this.statics.remove(id)
      return
    }
    const hw = c.shape === 'aabb' ? c.w / 2 : c.r
    const hh = c.shape === 'aabb' ? c.h / 2 : c.r
    this.statics.add(id, { x: (p?.x ?? 0) - hw, y: (p?.y ?? 0) - hh, w: hw * 2, h: hh * 2 })
  }

  // ── 可观测 / 可回滚 ────────────────────────────────────────────────────────

  /** blackboard 里参与哈希 / 快照的条目：纯数据且不以 `_` 开头（`_` 前缀 = 私有状态：缓存、快照句柄等，不进哈希、快照与指标）。 */
  plainBlackboard(): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const k of [...this.blackboard.keys()].sort()) {
      if (k.startsWith('_')) continue
      const v = this.blackboard.get(k)
      if (isPlainData(v)) out[k] = v
    }
    return out
  }

  /** 状态哈希（16 位十六进制）：tick + 实体（id 升序、组件名排序）+ blackboard + 全部随机流状态。 */
  hash(): string {
    const h = new HashState()
    h.update(this.tick)
    for (const id of this.ids()) {
      h.update(id)
      const names = [...(this.members.get(id) ?? [])].sort()
      for (const n of names) {
        h.updateString(n)
        h.updateString(stableStringify(this.stores.get(n)?.get(id)))
      }
    }
    h.updateString(stableStringify(this.plainBlackboard()))
    h.updateString(stableStringify(this.rng.snapshot()))
    return h.digest()
  }

  /** 内存快照（结构克隆）：用于分支调试、回滚。不含闭包（事件 handler / 系统状态），restore 后发 `snapshot:restored`。 */
  snapshot(): WorldSnapshot {
    const stores: Record<string, Array<[EntityId, unknown]>> = {}
    for (const [name, store] of this.stores) stores[name] = [...store.entries()].map(([id, d]) => [id, clonePlain(d)])
    const members: Array<[EntityId, string[]]> = []
    for (const [id, names] of this.members) members.push([id, [...names].sort()])
    return {
      version: 1,
      tick: this.tick,
      nextId: this.nextId,
      stores,
      members,
      blackboard: clonePlain(this.plainBlackboard()),
      rng: this.rng.snapshot(),
      input: this.inputManager.snapshot(),
      data: clonePlain(this.data.toJSON()),
    }
  }

  restore(s: WorldSnapshot): void {
    this.tick = s.tick
    this.nextId = s.nextId
    this.stores.clear()
    // 每条组件数据都克隆：曾直接引用快照里的对象 → restore 后系统改组件等于改快照，同一快照第二次 restore 拿到被污染的状态
    // （分支调试 / MCP 会话的 snapshot → 试两条分支 只对第一条分支正确；三游戏适合度测试 lights-out 会话抓到）
    for (const [name, entries] of Object.entries(s.stores)) this.stores.set(name, new Map(entries.map(([id, d]) => [id, clonePlain(d)])))
    this.members.clear()
    for (const [id, names] of s.members) this.members.set(id, new Set(names))
    // blackboard：公开的纯数据键从快照恢复；`_` 私有键与不可序列化的对象（控制器、缓存、快照句柄）保留当前值
    const keep = [...this.blackboard].filter(([k, v]) => k.startsWith('_') || !isPlainData(v))
    this.blackboard.clear()
    for (const [k, v] of keep) this.blackboard.set(k, v)
    for (const [k, v] of Object.entries(s.blackboard)) this.blackboard.set(k, clonePlain(v))
    this.rng.restore(s.rng)
    this.inputManager.restore(s.input)
    this.data.replace(clonePlain(s.data))
    this.despawnQueue.length = 0
    this.despawnSet.clear()
    this.statics.clear()
    for (const id of this.ids()) if ((this.stores.get(Collider.name)?.get(id) as ColliderData | undefined)?.static) this.indexStatic(id)
    this.events.emit('snapshot:restored', undefined)
  }

  /** JSON 存档（纯数据组件）。跨进程 / 跨会话用；闭包同样不在其中。 */
  save(): string {
    return JSON.stringify(this.snapshot())
  }

  load(json: string): void {
    this.restore(JSON.parse(json) as WorldSnapshot)
  }

  /** 热重载内容数据（整体替换）。 */
  reload(data: Record<string, unknown>): void {
    this.data.replace(data)
  }

  /** 按组件名导出实体行（工具层 / 调试用），最多 limit 行。 */
  dump(names: readonly string[], limit = 100): Array<Record<string, unknown>> {
    const rows: Array<Record<string, unknown>> = []
    let truncated = false
    this.queryRaw(names, (id, ...data) => {
      if (rows.length >= limit) {
        truncated = true
        return
      }
      const row: Record<string, unknown> = { id }
      for (let i = 0; i < names.length; i++) row[names[i]!] = data[i]
      rows.push(row)
    })
    if (truncated) rows.push({ truncated: true })
    return rows
  }

  stats(): WorldStats {
    const components: Record<string, number> = {}
    for (const [name, s] of this.stores) components[name] = s.size
    return { tick: this.tick, entities: this.members.size, components }
  }

  systems(): Readonly<Record<Stage, readonly System[]>> {
    return this.systemsByStage
  }

  /** 事件类型计数（基于 ring log）。 */
  eventCounts(): Record<string, number> {
    return this.events.counts()
  }

  /** 最近 n 条事件。 */
  recentEvents(n: number): GameEvent[] {
    return this.events.recent(n)
  }
}
