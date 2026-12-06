import type { Bot } from '@neg/core-api'
import { Position, Tag, type EntityId, type World } from '@neg/engine'
import type { TuningData } from './content'

/**
 * 四种玩家（全部确定性：随机只用 ctx.rng；有记忆的 bot 实现 reset()）。
 * 瞄准：游戏没有指针时自动瞄准最近的敌人，所以 bot 只管走位。
 * PartialInput 是合并语义：省略 = 保持上一次 → 轴每 tick 都显式给出。
 */

interface Pt {
  x: number
  y: number
}

function playerPos(world: World, self: EntityId | null): Pt {
  const p = self !== null ? world.get(self, Position) : undefined
  return p ?? { x: 0, y: 0 }
}

/** 最近的敌人（Tag === 'enemy'） */
function nearestEnemy(world: World, x: number, y: number, range: number): (Pt & { d: number }) | null {
  let best: (Pt & { d: number }) | null = null
  world.query(Tag, (id, tg) => {
    if (tg.value !== 'enemy') return
    const p = world.get(id, Position)
    if (!p) return
    const d = Math.hypot(p.x - x, p.y - y)
    if (d < range && (best === null || d < best.d)) best = { x: p.x, y: p.y, d }
  })
  return best
}

const unit = (x: number, y: number): Pt => {
  const l = Math.hypot(x, y)
  return l > 1e-9 ? { x: x / l, y: y / l } : { x: 0, y: 0 }
}

/** 绕圈：沿场地内的大圆切线走；敌人贴太近时叠加远离向量 */
const kiter: Bot = {
  name: 'kiter',
  skill: 0.9,
  decide: (world, self, ctx) => {
    const t = world.data.get<TuningData>('tuning')
    const p = playerPos(world, self)
    const cx = t.view.w / 2
    const cy = t.view.h / 2
    const R = (Math.min(t.view.w, t.view.h) / 2) * 0.62
    const a = ctx.tick * 0.02
    const tx = cx + Math.cos(a) * R
    const ty = cy + Math.sin(a) * R
    const toTarget = unit(tx - p.x, ty - p.y)
    const near = nearestEnemy(world, p.x, p.y, 70)
    let ax = toTarget.x
    let ay = toTarget.y
    if (near) {
      const away = unit(p.x - near.x, p.y - near.y)
      ax += away.x * 1.5
      ay += away.y * 1.5
    }
    const u = unit(ax, ay)
    return { axes: { x: u.x, y: u.y } }
  },
}

/** 远离最近敌人；靠墙时往中间推 */
const dodge: Bot = {
  name: 'dodge',
  skill: 0.5,
  decide: (world, self) => {
    const t = world.data.get<TuningData>('tuning')
    const p = playerPos(world, self)
    const near = nearestEnemy(world, p.x, p.y, 220)
    let ax = 0
    let ay = 0
    if (near) {
      const away = unit(p.x - near.x, p.y - near.y)
      ax = away.x
      ay = away.y
    } else {
      const cx = t.view.w / 2
      const cy = t.view.h / 2
      if (Math.hypot(cx - p.x, cy - p.y) > 40) {
        ax = cx - p.x
        ay = cy - p.y
      }
    }
    const margin = 40
    if (p.x < margin) ax += 1
    if (p.x > t.view.w - margin) ax -= 1
    if (p.y < margin) ay += 1
    if (p.y > t.view.h - margin) ay -= 1
    const u = unit(ax, ay)
    return { axes: { x: u.x, y: u.y } }
  },
}

/** 站桩：不动 */
const camper: Bot = {
  name: 'camper',
  skill: 0.2,
  decide: () => ({ axes: { x: 0, y: 0 } }),
}

/** 乱按：每 12 tick 换一个随机方向（期间一直按住）；有记忆 → reset() */
let randomDir: Pt = { x: 0, y: 0 }
const random: Bot = {
  name: 'random',
  skill: 0.1,
  decide: (_world, _self, ctx) => {
    if (ctx.tick % 12 === 0) randomDir = { x: ctx.rng.int(-1, 1), y: ctx.rng.int(-1, 1) }
    return { axes: { x: randomDir.x, y: randomDir.y } }
  },
  reset: () => {
    randomDir = { x: 0, y: 0 }
  },
}

export const bots: Record<string, Bot> = { kiter, dodge, camper, random }
