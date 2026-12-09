import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  slider: z.object({ min: z.number(), max: z.number(), value: z.number() }),
  dot: z.object({ speed: z.number().positive() }),
  kit: z.object({
    tabs: z.array(z.string()).min(1),
    step: z.object({ min: z.number(), max: z.number(), step: z.number().positive(), value: z.number() }),
    list: z.object({ rows: z.number().int().positive(), rowH: z.number().positive(), threshold: z.number().positive() }),
    pill: z.object({ w: z.number().positive(), h: z.number().positive() }),
  }),
})

export const schemas: SchemaMap = { tuning: Tuning }
export type TuningData = z.infer<typeof Tuning>
