import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  feel: z.object({ coyoteTime: z.number(), jumpBufferTime: z.number(), jumpCutMultiplier: z.number(), width: z.number().positive(), height: z.number().positive() }),
  gravity: z.number().positive(),
  move: z.number().positive(),
  jump: z.number().positive(),
  /** 额外放置的方块（列, 行）：与 blocks 层语义一致，但写在数据里便于测试 */
  blocks: z.array(z.tuple([z.number().int(), z.number().int()])),
})

export const schemas: SchemaMap = { tuning: Tuning }
export type TuningData = z.infer<typeof Tuning>
