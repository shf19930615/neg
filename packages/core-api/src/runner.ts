import {
  Tag, createWorld, isEmptyInput, clonePartial, Rng, type ComponentDefBase, type GameEvent, type PartialInput, type SceneDef, type World,
} from '@neg/engine'
import { botSeed, findSelf, type Bot, type BotContext } from './bots'

/**
 * 无头运行：不渲染、不等待，纯 tick 推进。CLI / MCP / simulate / probes 共用。
 * 记录（InputRecord）是 JSON 文本：同 seed + 同输入 → 同哈希（replayRecord 校验）。
 */

export interface RunOptions {
  scene: SceneDef
  sceneKey?: string
  projectName?: string
  data?: Record<string, unknown>
  seed?: number
  ticks: number
  bot?: Bot | null
  hashEvery?: number
  record?: boolean
  stopWhen?: (world: World) => boolean
  eventTail?: number
  components?: readonly ComponentDefBase[]
  /** 运行结束后回调活世界（inspect 导出用；不要跨命令持有） */
  onWorld?: (world: World) => void
}

export interface InputRecord {
  version: 1
  project: string
  scene: string
  seed: number
  bot: string | null
  ticks: number
  hashEvery: number
  finalHash: string
  inputs: Array<[number, PartialInput]>
  hashes: Array<[number, string]>
}

export interface RunResult {
  project: string
  scene: string
  seed: number
  bot: string | null
  ticks: number
  stoppedEarly: boolean
  hash: string
  entities: number
  components: Record<string, number>
  blackboard: Record<string, number | boolean | string>
  eventTail: GameEvent[]
  eventCounts: Record<string, number>
  /** begin 阶段碰撞按 Tag 对分组：'ball|player': n */
  collisionPairs: Record<string, number>
  hashes: Array<[number, string]>
  record?: InputRecord
}

export function createProjectWorld(scene: SceneDef, seed: number, data?: Record<string, unknown>, components?: readonly ComponentDefBase[]): World {
  return createWorld(scene, { seed, data, components })
}

export function runHeadless(opts: RunOptions): RunResult {
  const seed = opts.seed ?? 0
  const world = createProjectWorld(opts.scene, seed, opts.data, opts.components)
  const bot = opts.bot ?? null
  const ctx: BotContext | null = bot ? { rng: new Rng(botSeed(bot.name, seed)), skill: bot.skill ?? 0.5, tick: 0 } : null
  if (bot?.reset && ctx) bot.reset({ rng: ctx.rng, skill: ctx.skill })
  const stopWhen = opts.stopWhen ?? opts.scene.isOver
  const hashEvery = opts.hashEvery ?? 0
  const pairs = new Map<string, number>()
  const counts: Record<string, number> = {}
  world.events.onAny((e: GameEvent) => {
    counts[e.type] = (counts[e.type] ?? 0) + 1
    if (e.type === 'Collision') {
      const p = e.payload as { a?: number; b?: number; phase?: string } | undefined
      if (p?.phase === 'begin' && typeof p.a === 'number' && typeof p.b === 'number') {
        const key = [world.get(p.a, Tag)?.value ?? '', world.get(p.b, Tag)?.value ?? ''].sort().join('|')
        pairs.set(key, (pairs.get(key) ?? 0) + 1)
      }
    }
  })
  const inputs: Array<[number, PartialInput]> = []
  const hashes: Array<[number, string]> = []
  let stoppedEarly = false
  for (let i = 0; i < opts.ticks; i++) {
    if (bot && ctx) {
      ctx.tick = world.tick
      const p = bot.decide(world, findSelf(world, bot.selfTag ?? 'player'), ctx)
      if (!isEmptyInput(p)) {
        world.setInput(p)
        if (opts.record) inputs.push([world.tick + 1, clonePartial(p)])
      }
    }
    world.step()
    if (hashEvery > 0 && world.tick % hashEvery === 0) hashes.push([world.tick, world.hash()])
    if (stopWhen?.(world)) {
      stoppedEarly = true
      break
    }
  }
  const blackboard: Record<string, number | boolean | string> = {}
  for (const [k, v] of world.blackboard) {
    if (k.startsWith('_')) continue
    if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') blackboard[k] = v
  }
  const stats = world.stats()
  const hash = world.hash()
  opts.onWorld?.(world)
  return {
    project: opts.projectName ?? '',
    scene: opts.sceneKey ?? opts.scene.name,
    seed,
    bot: bot?.name ?? null,
    ticks: world.tick,
    stoppedEarly,
    hash,
    entities: stats.entities,
    components: stats.components,
    blackboard,
    eventTail: world.recentEvents(opts.eventTail ?? 20),
    eventCounts: counts,
    collisionPairs: Object.fromEntries([...pairs.entries()].sort()),
    hashes,
    record: opts.record
      ? { version: 1, project: opts.projectName ?? '', scene: opts.sceneKey ?? opts.scene.name, seed, bot: bot?.name ?? null, ticks: world.tick, hashEvery, finalHash: hash, inputs, hashes }
      : undefined,
  }
}

export interface ReplayResult {
  ok: boolean
  scene: string
  seed: number
  bot: string | null
  expectedTicks: number
  actualTicks: number
  expectedHash: string
  actualHash: string
  divergedAt: number | null
  checkpoints: Array<{ tick: number; expected: string; actual: string; ok: boolean }>
}

/** 回放录制输入：不跑 bot，只按 tick 注入记录的 PartialInput。任一检查点不一致 → divergedAt。 */
export function replayRecord(scene: SceneDef, record: InputRecord, opts: { stopAtDivergence?: boolean; data?: Record<string, unknown>; components?: readonly ComponentDefBase[] } = {}): ReplayResult {
  const world = createProjectWorld(scene, record.seed, opts.data, opts.components)
  const checkpoints: ReplayResult['checkpoints'] = []
  let divergedAt: number | null = null
  const byTick = new Map<number, PartialInput>()
  for (const [t, p] of record.inputs) byTick.set(t, p)
  const expected = new Map(record.hashes)
  for (let i = 0; i < record.ticks; i++) {
    const f = world.tick + 1
    const p = byTick.get(f)
    if (p) world.setInput(clonePartial(p))
    world.step()
    const exp = expected.get(world.tick)
    if (exp !== undefined) {
      const act = world.hash()
      const ok = act === exp
      checkpoints.push({ tick: world.tick, expected: exp, actual: act, ok })
      if (!ok && divergedAt === null) {
        divergedAt = world.tick
        if (opts.stopAtDivergence) break
      }
    }
  }
  const actualHash = world.hash()
  return {
    ok: divergedAt === null && actualHash === record.finalHash && world.tick === record.ticks,
    scene: record.scene,
    seed: record.seed,
    bot: record.bot,
    expectedTicks: record.ticks,
    actualTicks: world.tick,
    expectedHash: record.finalHash,
    actualHash,
    divergedAt,
    checkpoints,
  }
}
