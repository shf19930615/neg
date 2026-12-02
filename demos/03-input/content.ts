import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  cursor: z.object({ speed: z.number().positive() }),
  gesture: z.object({ tapTicks: z.number().int().positive(), longPressTicks: z.number().int().positive(), moveTol: z.number().positive(), swipeMin: z.number().positive() }),
  fxLife: z.number().int().positive(),
})

export const schemas: SchemaMap = { tuning: Tuning }
export type TuningData = z.infer<typeof Tuning>
