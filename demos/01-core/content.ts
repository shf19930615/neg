import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

export const Tuning = z.object({
  center: z.object({ x: z.number(), y: z.number() }),
  field: z.object({ w: z.number().positive(), h: z.number().positive() }),
  rings: z.array(z.object({ count: z.number().int().positive(), radius: z.number().positive(), speed: z.number(), layer: z.number().int().min(0).max(31) })).min(1),
  follower: z.object({ lambda: z.number().positive() }),
  pulseEverySec: z.number().positive(),
})

export const schemas: SchemaMap = { tuning: Tuning }
export type TuningData = z.infer<typeof Tuning>
