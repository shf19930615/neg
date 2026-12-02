import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  gallery: z.object({ duration: z.number().positive(), spacing: z.number().positive(), y0: z.number(), rows: z.number().int().positive() }),
  demo: z.object({ sequenceStep: z.number().positive(), yoyoDuration: z.number().positive() }),
})

export const schemas: SchemaMap = { tuning: Tuning }
export type TuningData = z.infer<typeof Tuning>
