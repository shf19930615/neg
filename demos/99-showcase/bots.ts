import type { Bot } from '@neg/core-api'
import type { World } from '@neg/engine'

interface EnemyInfo {
  x: number
  y: number
}

/** 玩家上方最近的敌人（给 dodge 用） */
function nearestAbove(world: World, px: number, py: number, range: number): EnemyInfo | null {
  let best: EnemyInfo | null = null
  let bestD = range
  world.query(Position, (id, p) => {
    const tag = world.get(id, Tag)?.value
    if (tag !== 'enemy' || p.y >= py) return
    const d = Math.hypot(p.x - px, p.y - py)
    if (d < bestD) {
      bestD = d
      best = { x: p.x, y: p.y }
    }
  })
  return best
}

function playerX(world: World): number {
  let x = 200
  world.query(Tag, (id, t) => {
    if (t.value === 'player') x = world.get(id, Position)!.x
  })
  return x
}

export const bots: Record<string, Bot> = {
  /** 随机走、随机开火：基线 */
  random: {
    name: 'random',
    skill: 0.1,
    decide: (_w, _s, ctx) => {
      if (ctx.tick % 12 === 0) return { axes: { x: Math.floor(ctx.rng.next() * 3) - 1 }, buttons: { a: ctx.rng.chance(0.5) } }
      // PartialInput 是合并语义（省略 = 保持上一次）：轴必须显式归零，否则每 12 tick 的一次随机方向会被持续按住
      return { axes: { x: 0 }, buttons: { a: ctx.tick % 6 < 3 } }
    },
  },
  /** 躲开头顶的敌人，对准时开火 */
  dodge: {
    name: 'dodge',
    skill: 0.6,
    decide: (world, _s, ctx) => {
      void ctx
      const px = playerX(world)
      const near = nearestAbove(world, px, 260, 150)
      let ax = 0
      if (near) ax = near.x > px ? -1 : 1
      else if (px < 160) ax = 1
      else if (px > 240) ax = -1
      const aligned = nearestAbove(world, px, 260, 400)?.x
      const fire = aligned !== undefined && Math.abs(aligned - px) < 24
      return { axes: { x: ax }, buttons: { a: fire } }
    },
  },
  /** 守在中央一直开火 */
  camper: {
    name: 'camper',
    skill: 0.4,
    decide: (world) => {
      const px = playerX(world)
      return { axes: { x: px < 190 ? 1 : px > 210 ? -1 : 0 }, buttons: { a: true } }
    },
  },
}

import { Position, Tag } from '@neg/engine'
