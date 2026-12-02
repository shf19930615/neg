import { Tag, hashString, type EntityId, type PartialInput, type Rng, type World } from '@neg/engine'

/**
 * bot = 确定性玩家。随机只能用 ctx.rng（运行器派生，name ^ seed）；有记忆的 bot 必须实现 reset()。
 * 技能模型由 bot 自己解释（skill 0..1 只是约定）。
 */
export interface BotContext {
  rng: Rng
  skill: number
  tick: number
}

export interface Bot {
  readonly name: string
  readonly skill?: number
  /** 默认 'player'：按 Tag 定位自身 */
  readonly selfTag?: string
  decide(world: World, self: EntityId | null, ctx: BotContext): PartialInput
  reset?(ctx: { rng: Rng; skill: number }): void
}

/** 与浏览器侧 startGame 一致的 bot 随机流种子 → 同 seed 截图与无头运行哈希一致 */
export function botSeed(botName: string, seed: number): number {
  return (hashString(botName) ^ seed ^ 0x9e3779b9) >>> 0
}

export function resolveBot(bots: Record<string, Bot>, name: string): Bot {
  const bot = bots[name]
  if (!bot) throw new Error(`unknown bot "${name}"; known: ${Object.keys(bots).join(', ') || '(none)'}`)
  return bot
}

export function findSelf(world: World, tag: string): EntityId | null {
  let found: EntityId | null = null
  world.query(Tag, (id, t) => {
    if (found === null && t.value === tag) found = id
  })
  return found
}
