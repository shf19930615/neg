import type { Bot, BotContext } from '@neg/core-api'
import type { PartialInput, World } from '@neg/engine'
import { buttonRect, cellCenter, levelOf, type BtnKind } from './demo'

/**
 * 三种玩家（随机只用 ctx.rng；有记忆的实现 reset）：
 * - solver：懂规则 —— 按关卡数据里的解法序列点（presses 就是已经点到的位置），等自动进入下一关，直到 12 关全通
 * - clicker：在网格里乱点（每 12 tick 一格）
 * - fumbler：边点边撤销 —— 两步乱点后撤销一次，每 9 步重置一次（会按 UI 按钮，moves 始终很低但永远解不开）
 * 指针节拍：phase 0 按下、phase 1 抬起（松开要显式给 down:false），其余 tick 不发指令（PartialInput 合并语义）。
 */

interface Mem {
  x: number
  y: number
  /** 本局按下的次数 */
  n: number
}

const fresh = (): Mem => ({ x: 0, y: 0, n: 0 })

/** 节拍：phase 1 抬在上一处；phase 0 按在新位置；其余不发指令 */
function beat(mem: Mem, ctx: BotContext, period: number, x?: number, y?: number): PartialInput {
  const phase = ctx.tick % period
  if (phase === 1) return { pointers: [{ id: 1, x: mem.x, y: mem.y, down: false }] }
  if (phase !== 0 || x === undefined || y === undefined) return {}
  mem.x = x
  mem.y = y
  return { pointers: [{ id: 1, x, y, down: true }] }
}

function centerOf(r: { x: number; y: number; w: number; h: number }): { x: number; y: number } {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 }
}

function randomCell(world: World, ctx: BotContext): { x: number; y: number } {
  const n = levelOf(world).size
  return cellCenter(world, Math.min(n * n - 1, Math.floor(ctx.rng.next() * n * n)))
}

// ── solver ─────────────────────────────────────────────────────────────────────
let solverMem = fresh()

const solver: Bot = {
  name: 'solver',
  skill: 1,
  decide: (world, _self, ctx) => {
    if (ctx.tick % 4 !== 0) return beat(solverMem, ctx, 4)
    if (world.blackboard.get('won') === true || world.blackboard.get('allClear') === true) return {} // 等过关动画 / 已通关
    const lv = levelOf(world)
    const next = lv.solution[Number(world.blackboard.get('presses'))]
    if (!next) return {}
    const n = lv.size
    const c = cellCenter(world, next[0] * n + next[1])
    return beat(solverMem, ctx, 4, c.x, c.y)
  },
  reset: () => {
    solverMem = fresh()
  },
}

// ── clicker ────────────────────────────────────────────────────────────────────
let clickerMem = fresh()

const clicker: Bot = {
  name: 'clicker',
  skill: 0,
  decide: (world, _self, ctx) => {
    if (ctx.tick % 12 !== 0) return beat(clickerMem, ctx, 12)
    const c = randomCell(world, ctx)
    return beat(clickerMem, ctx, 12, c.x, c.y)
  },
  reset: () => {
    clickerMem = fresh()
  },
}

// ── fumbler ────────────────────────────────────────────────────────────────────
let fumblerMem = fresh()

const fumbler: Bot = {
  name: 'fumbler',
  skill: 0.2,
  decide: (world, _self, ctx) => {
    if (ctx.tick % 6 !== 0) return beat(fumblerMem, ctx, 6)
    fumblerMem.n++
    let kind: BtnKind | 'cell' = 'cell'
    if (fumblerMem.n % 9 === 0) kind = 'reset'
    else if (fumblerMem.n % 3 === 0) kind = 'undo'
    const c = kind === 'cell' ? randomCell(world, ctx) : centerOf(buttonRect(world, kind))
    return beat(fumblerMem, ctx, 6, c.x, c.y)
  },
  reset: () => {
    fumblerMem = fresh()
  },
}

export const bots: Record<string, Bot> = { solver, clicker, fumbler }
