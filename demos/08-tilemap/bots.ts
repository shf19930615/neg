import type { Bot } from '@neg/core-api'

/** 一直向右；前方有比地面高的方块就跳（query 前方 1 格） */
export const bots: Record<string, Bot> = {
  walker: {
    name: 'walker',
    skill: 0.6,
    decide: (world, _self, ctx) => {
      const me = world.blackboard.get('px') as number | undefined
      const wallAhead = me !== undefined && world.querySolids({ x: me + 8, y: ((world.blackboard.get('py') as number) ?? 0) - 10, w: 10, h: 12 }, 1).length > 0
      const jump = wallAhead && (world.blackboard.get('grounded') as boolean | undefined) === true && ctx.tick % 6 === 0
      return { axes: { x: 1 }, buttons: jump ? { a: true } : { a: false } }
    },
  },
  idle: { name: 'idle', skill: 0, decide: () => ({}) },
}
