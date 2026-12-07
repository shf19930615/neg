import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

const Platform = z.object({ x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() })

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  gravity: z.number().positive(),
  move: z.number().positive(),
  jump: z.number().positive(),
  maxFall: z.number().positive(),
  feel: z.object({ coyoteTime: z.number(), jumpBufferTime: z.number(), jumpCutMultiplier: z.number(), width: z.number().positive(), height: z.number().positive() }),
  platforms: z.array(Platform),
  oneWays: z.array(Platform),
  mover: z.object({ points: z.array(z.tuple([z.number(), z.number()])), speed: z.number().positive(), wait: z.number().nonnegative(), w: z.number().positive(), h: z.number().positive() }),
  zone: z.object({ x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() }),
  spawn: z.object({ x: z.number(), y: z.number() }),
  topdown: z.object({ radius: z.number().positive(), speed: z.number().positive() }),
})

export const schemas: SchemaMap = { tuning: Tuning }
export type TuningData = z.infer<typeof Tuning>
