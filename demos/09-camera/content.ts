import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  world: z.object({ w: z.number().positive(), h: z.number().positive() }),
  player: z.object({ speed: z.number().positive() }),
  main: z.object({ smooth: z.number(), zoom: z.number().positive() }),
  minimap: z.object({ vx: z.number(), vy: z.number(), vw: z.number(), vh: z.number(), zoom: z.number().positive() }),
  pip: z.object({ vx: z.number(), vy: z.number(), vw: z.number(), vh: z.number(), zoom: z.number().positive() }),
  dots: z.number().int().min(0),
})

export const schemas: SchemaMap = { tuning: Tuning }
export type TuningData = z.infer<typeof Tuning>
