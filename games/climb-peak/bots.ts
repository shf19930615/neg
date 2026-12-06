import { CharacterState, Collider, Position, type EntityId, type World } from '@neg/engine'
import type { Bot, BotContext } from '@neg/core-api'
import { Patrol } from './components'
import type { TuningData } from './content'

/**
 * 三种玩家（参数在 tuning.yaml 的 bots 段；随机只用 ctx.rng；有记忆的实现 reset）。
 * PartialInput 是合并语义：松开 / 归零一定要显式给（这里每个 tick 都给全 axes.x 与 buttons.a）。
 */

const tuning = (world: World): TuningData => world.data.get<TuningData>('tuning')

/**
 * runner：会看路的脚本玩家 —— 一直向右，落地时看一眼前方（querySolids 探地形，不偷看地图）：
 *   - 前方脚下没地 = 坑 / 沟：再探坑对岸 —— 对岸与脚下同高或更高（平台）→ 满跳；对岸更低 → 直接走下去（满跳会飞过头）；
 *     对岸深处也没地 = 无底坑 → 满跳
 *   - 前方有墙（脚底以上到头顶，不含脚下地面）→ 满跳（台阶最高 2 格 = 32 px，满跳 56 px）
 *   - 近处有敌人 → 满跳（越过或落到它头上）
 * 跳跃按住 holdTicks（满跳：上升 16 tick 后松开已不影响高度）
 */
const runner = (): Bot => {
  let hold = 0
  const decide = (world: World, self: EntityId | null) => {
    const t = tuning(world).bots.runner
    const terrain = tuning(world).layers.terrain
    const p = self === null ? undefined : world.get(self, Position)
    const cs = self === null ? undefined : world.get(self, CharacterState)
    const col = self === null ? undefined : world.get(self, Collider)
    if (!p || !col) return { axes: { x: 1 }, buttons: { a: hold > 0 } }
    const hw = col.w / 2
    const hh = col.h / 2
    if (hold > 0) hold--
    else if (cs?.grounded) {
      const footY = p.y + hh
      const gapX = p.x + hw + t.lookAhead
      const gapAhead = world.querySolids({ x: gapX, y: footY + 1, w: 2, h: 4 }, terrain).length === 0
      // 对岸（坑宽 0–gapProbe px）与脚下同高或更高？
      const landingLevel = world.querySolids({ x: gapX, y: footY - hh * 2, w: t.gapProbe, h: hh * 2 + 4 }, terrain).length > 0
      // 对岸更低？（往下 dropProbe px 内有地 = 能走下去；没有 = 无底坑，必须跳）
      const landingBelow = world.querySolids({ x: gapX, y: footY + 5, w: t.gapProbe, h: t.dropProbe }, terrain).length > 0
      const wallAhead = world.querySolids({ x: p.x + hw + 1, y: p.y - hh, w: t.lookAhead, h: col.h - 2 }, terrain).length > 0
      let enemyAhead = false
      world.query(Patrol, Position, (id, patrol, ep) => {
        void id
        if (enemyAhead || patrol.dead) return
        if (ep.x > p.x && ep.x - p.x < t.enemyRange && Math.abs(ep.y - p.y) < t.enemyHeight) enemyAhead = true
      })
      if (wallAhead || enemyAhead || (gapAhead && (landingLevel || !landingBelow))) hold = t.holdTicks
    }
    return { axes: { x: 1 }, buttons: { a: hold > 0 } }
  }
  return {
    name: 'runner',
    skill: 0.9,
    decide,
    reset: () => {
      hold = 0
    },
  }
}

/** jumper：乱跳的玩家 —— 每隔随机一段时间换方向（左 / 右 / 停），有概率按下跳并随机按住几 tick */
const jumper = (): Bot => {
  let cooldown = 0
  let hold = 0
  let dir = 0
  const decide = (world: World, _self: EntityId | null, ctx: BotContext) => {
    const t = tuning(world).bots.jumper
    if (cooldown <= 0) {
      dir = ctx.rng.chance(t.restChance) ? 0 : ctx.rng.sign()
      hold = ctx.rng.chance(t.jumpChance) ? ctx.rng.int(t.holdTicksMin, t.holdTicksMax) : 0
      cooldown = ctx.rng.int(t.decideTicksMin, t.decideTicksMax)
    }
    cooldown--
    if (hold > 0) hold--
    return { axes: { x: dir }, buttons: { a: hold > 0 } }
  }
  return {
    name: 'jumper',
    skill: 0.3,
    decide,
    reset: () => {
      cooldown = 0
      hold = 0
      dir = 0
    },
  }
}

/** idle：站桩 —— 什么都不按（起点是安全区：台阶挡住了第一只敌人） */
const idle: Bot = { name: 'idle', skill: 0, decide: () => ({}) }

export const bots: Record<string, Bot> = { idle, runner: runner(), jumper: jumper() }
