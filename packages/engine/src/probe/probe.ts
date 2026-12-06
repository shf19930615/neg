import type { GameEvent } from '../core/events'
import { buildFrame, type FrameStats } from '../render/render'
import { activeCamera } from '../camera/camera'
import type { ButtonName, PointerInput, PartialInput } from '../input/input'
import { stableStringify } from '../core/hash'
import { isPlainData } from '../world/world'
import { createWorld } from '../world/scene'
import { Tag } from '../world/components'
import type { ComponentDefBase, SceneDef, World } from '../world'

/**
 * probe = 可执行的场景脚本：setup → 按 tick 注入脚本化输入 → 逐步推进 → expect 断言。
 * 它是 demo 的无头验收标准（ege 的"每个 demo 一个 autopilot 验收"+ eg 的 scenario DSL）。
 * runProbeTwice 跑两遍比对哈希，是确定性回归。
 */

export interface Probe<S> {
  id: string
  description?: string
  seed?: number
  ticks: number
  /** 世界已 createWorld（含 scene.setup）；返回 expect 要用的状态句柄 */
  setup: (world: World) => S
  /** f = 注入发生在第几步之前（f=1 → 第一次 step 之前）。给函数 = setup 之后按世界求值（坐标要从 tuning / 关卡算时用） */
  inputs?: readonly ScriptedInput[] | ((world: World) => readonly ScriptedInput[])
  expect: (state: S, t: AssertTools) => void
}

export type ScriptedInput =
  | { f: number; type: 'key'; button: ButtonName; phase: 'down' | 'up' }
  | { f: number; type: 'pointer'; id: number; phase: 'down' | 'move' | 'up'; x: number; y: number }

export interface ProbeContext {
  scene: SceneDef
  seed?: number
  data?: Record<string, unknown>
  /** 项目定义的组件（工具层转交，保证 spawnFrom 模板可用） */
  components?: readonly ComponentDefBase[]
  /** 提前停止条件（默认 scene.isOver） */
  stopWhen?: (world: World) => boolean
  /** 视口尺寸（visibleAtLeast / frameStats 用；默认 400×300） */
  viewSize?: { w: number; h: number }
}

export interface Assertion {
  ok: boolean
  label: string
  detail?: string
}

export interface ProbeResult {
  id: string
  ok: boolean
  ticks: number
  seed: number
  hash: string
  assertions: Assertion[]
  errors: string[]
  stoppedEarly: boolean
}

export interface AssertTools {
  readonly world: World
  /** 本次运行收集到的全部事件（不受 ring log 上限影响） */
  readonly events: readonly GameEvent[]
  eq(actual: unknown, expected: unknown, label: string): void
  near(actual: number, expected: number, eps: number, label: string): void
  gt(actual: number, expected: number, label: string): void
  gte(actual: number, expected: number, label: string): void
  lt(actual: number, expected: number, label: string): void
  lte(actual: number, expected: number, label: string): void
  between(actual: number, min: number, max: number, label: string): void
  truthy(v: unknown, label: string): void
  falsy(v: unknown, label: string): void
  hashEquals(actual: string, expected: string, label: string): void
  noErrors(label?: string): void
  eventCount(type: string, filter?: (e: GameEvent) => boolean): number
  countAtLeast(type: string, n: number, label: string): void
  countAtMost(type: string, n: number, label: string): void
  /** begin 阶段碰撞按 Tag 分组计数（教训：指标绿在蹭墙扣血的 bug 上 —— 必须能问"是谁撞了谁"） */
  collisionPairCount(tagA: string, tagB: string): number
  /** 本帧可见条目数（buildFrame，按 ProbeContext.viewSize 剔除）—— 绘制成本的无头代理指标 */
  visibleAtLeast(n: number, label: string): void
  visibleBelow(n: number, label: string): void
  frameStats(): FrameStats
}

export function defineProbe<S>(p: Probe<S>): Probe<S> {
  return p
}

const COLLISION_TYPE = 'Collision'

class ScriptDriver {
  private readonly buttons: Partial<Record<ButtonName, boolean>> = {}
  private pointers: PointerInput[] = []

  apply(f: number, inputs: readonly ScriptedInput[]): void {
    for (const i of inputs) {
      if (i.f !== f) continue
      if (i.type === 'key') {
        this.buttons[i.button] = i.phase === 'down'
      } else {
        const existing = this.pointers.find((p) => p.id === i.id)
        if (i.phase === 'down') {
          if (existing) {
            existing.x = i.x
            existing.y = i.y
            existing.down = true
          } else this.pointers.push({ id: i.id, x: i.x, y: i.y, down: true })
        } else if (i.phase === 'move') {
          if (existing) {
            existing.x = i.x
            existing.y = i.y
          } else this.pointers.push({ id: i.id, x: i.x, y: i.y, down: false })
        } else if (existing) {
          // 抬起事件也带坐标（浏览器 pointerup 如此）：先更新位置再标记松开，swipe 的终点才正确
          existing.x = i.x
          existing.y = i.y
          existing.down = false
        }
      }
    }
  }

  /** 已松开 / 悬停的指针只保留一个 tick */
  prune(): void {
    this.pointers = this.pointers.filter((p) => p.down)
  }

  partial(): PartialInput {
    // 与 WebPlatform 的键盘映射一致：方向键/按钮同时驱动轴，probe 才能忠实复现浏览器输入
    const b = this.buttons
    const x = (b.right ? 1 : 0) - (b.left ? 1 : 0)
    const y = (b.down ? 1 : 0) - (b.up ? 1 : 0)
    return { axes: { x, y }, buttons: { ...b }, pointers: this.pointers.map((p) => ({ ...p })) }
  }
}

export function runProbe<S>(probe: Probe<S>, ctx: ProbeContext): ProbeResult {
  const seed = probe.seed ?? ctx.seed ?? 0
  const world = createWorld(ctx.scene, { seed, data: ctx.data, components: ctx.components })
  const events: GameEvent[] = []
  const pairs = new Map<string, number>()
  world.events.onAny((e: GameEvent) => {
    events.push(e)
    if (e.type === COLLISION_TYPE) {
      const p = e.payload as { a?: number; b?: number; phase?: string } | undefined
      if (p && p.phase === 'begin' && typeof p.a === 'number' && typeof p.b === 'number') {
        const ta = world.get(p.a, Tag)?.value ?? ''
        const tb = world.get(p.b, Tag)?.value ?? ''
        const key = [ta, tb].sort().join('|')
        pairs.set(key, (pairs.get(key) ?? 0) + 1)
      }
    }
  })

  const assertions: Assertion[] = []
  const errors: string[] = []
  let state: S | undefined
  let stoppedEarly = false
  const driver = new ScriptDriver()
  let inputs: ScriptedInput[] = []
  const stopWhen = ctx.stopWhen ?? ctx.scene.isOver

  try {
    state = probe.setup(world)
    // 延迟求值的 inputs：世界已 setup（tuning / 关卡可用）；曾是静态数组 → 格子中心要靠 tuning 算的探针没法用 ScriptedInput（适合度测试 lights-out 会话）
    inputs = [...(typeof probe.inputs === 'function' ? probe.inputs(world) : (probe.inputs ?? []))].sort((a, b) => a.f - b.f)
  } catch (err) {
    errors.push(`setup: ${errMsg(err)}`)
  }

  if (errors.length === 0) {
    for (let i = 0; i < probe.ticks; i++) {
      const f = world.tick + 1
      driver.apply(f, inputs)
      world.setInput(driver.partial())
      try {
        world.step()
      } catch (err) {
        errors.push(`tick ${world.tick + 1}: ${errMsg(err)}`)
        break
      }
      driver.prune()
      if (stopWhen?.(world)) {
        stoppedEarly = true
        break
      }
    }
  }

  const tools = makeTools(world, events, pairs, assertions, ctx.viewSize ?? { w: 400, h: 300 })
  if (state !== undefined && errors.length === 0) {
    try {
      probe.expect(state, tools)
    } catch (err) {
      errors.push(`expect: ${errMsg(err)}`)
    }
  }

  return {
    id: probe.id,
    ok: errors.length === 0 && assertions.every((a) => a.ok),
    ticks: world.tick,
    seed,
    hash: world.hash(),
    assertions,
    errors,
    stoppedEarly,
  }
}

export interface ProbeTwiceResult {
  a: ProbeResult
  b: ProbeResult
  deterministic: boolean
}

/** 跑两遍比对终态哈希与断言结果 —— 确定性回归。 */
export function runProbeTwice<S>(probe: Probe<S>, ctx: ProbeContext): ProbeTwiceResult {
  const a = runProbe(probe, ctx)
  const b = runProbe(probe, ctx)
  const sameAssertions = a.assertions.length === b.assertions.length && a.assertions.every((x, i) => {
    const y = b.assertions[i]
    return y !== undefined && x.ok === y.ok && x.label === y.label
  })
  return { a, b, deterministic: a.hash === b.hash && sameAssertions && a.ticks === b.ticks }
}

function errMsg(err: unknown): string {
  return err instanceof Error ? `${err.message}` : String(err)
}

function makeTools(
  world: World,
  events: readonly GameEvent[],
  pairs: Map<string, number>,
  out: Assertion[],
  viewSize: { w: number; h: number },
): AssertTools {
  const push = (ok: boolean, label: string, detail?: string): void => {
    out.push(ok ? { ok, label } : { ok, label, detail })
  }
  const fmt = (v: unknown): string => (typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : typeof v === 'object' && v !== null ? stableStringify(v) : String(v))
  // eq：纯数据（数组/对象）按深度比较，其余按 Object.is
  const same = (a: unknown, e: unknown): boolean => (isPlainData(a) && isPlainData(e) ? stableStringify(a) === stableStringify(e) : Object.is(a, e))
  return {
    world,
    events,
    eq: (a, e, l) => push(same(a, e), l, `expected ${fmt(e)}, got ${fmt(a)}`),
    near: (a, e, eps, l) => push(Math.abs(a - e) <= eps, l, `expected ${fmt(e)} ± ${eps}, got ${fmt(a)}`),
    gt: (a, e, l) => push(a > e, l, `expected > ${fmt(e)}, got ${fmt(a)}`),
    gte: (a, e, l) => push(a >= e, l, `expected >= ${fmt(e)}, got ${fmt(a)}`),
    lt: (a, e, l) => push(a < e, l, `expected < ${fmt(e)}, got ${fmt(a)}`),
    lte: (a, e, l) => push(a <= e, l, `expected <= ${fmt(e)}, got ${fmt(a)}`),
    between: (a, min, max, l) => push(a >= min && a <= max, l, `expected ∈ [${fmt(min)}, ${fmt(max)}], got ${fmt(a)}`),
    truthy: (v, l) => push(!!v, l, `expected truthy, got ${fmt(v)}`),
    falsy: (v, l) => push(!v, l, `expected falsy, got ${fmt(v)}`),
    hashEquals: (a, e, l) => push(a === e, l, `expected ${e}, got ${a}`),
    noErrors: (l = '无未捕获异常') => push(true, l),
    eventCount: (type, filter) => events.filter((e) => e.type === type && (!filter || filter(e))).length,
    countAtLeast: (type, n, l) => {
      const c = events.filter((e) => e.type === type).length
      push(c >= n, l, `expected >= ${n} × ${type}, got ${c}`)
    },
    countAtMost: (type, n, l) => {
      const c = events.filter((e) => e.type === type).length
      push(c <= n, l, `expected <= ${n} × ${type}, got ${c}`)
    },
    collisionPairCount: (ta, tb) => pairs.get([ta, tb].sort().join('|')) ?? 0,
    visibleAtLeast: (n, l) => {
      const v = frameStats().visible
      push(v >= n, l, `expected >= ${n} visible, got ${v}`)
    },
    visibleBelow: (n, l) => {
      const v = frameStats().visible
      push(v < n, l, `expected < ${n} visible, got ${v}`)
    },
    frameStats,
  }

  function frameStats(): FrameStats {
    return buildFrame(world, activeCamera(world)?.cam ?? null, viewSize.w, viewSize.h).stats
  }
}

/** 文本报告（CLI / MCP 直接输出）。 */
export function formatProbeReport(r: ProbeResult): string {
  const mark = r.ok ? '✓ PASS' : '✗ FAIL'
  const lines = [`${mark}  ${r.id}  (${r.ticks} ticks, seed ${r.seed}, hash ${r.hash})`]
  for (const e of r.errors) lines.push(`  ⚠ error: ${e}`)
  for (const a of r.assertions) lines.push(a.ok ? `  ✓ ${a.label}` : `  ✗ ${a.label}  — ${a.detail ?? ''}`)
  return lines.join('\n')
}
