import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  ball: z.object({ count: z.number().int().min(0), rMin: z.number().positive(), rMax: z.number().positive(), speed: z.number().positive() }),
  wall: z.number().positive(),
  layers: z.object({ ball: z.number().int().min(0).max(31), wall: z.number().int().min(0).max(31), ghost: z.number().int().min(0).max(31) }),
  gate: z.object({ x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() }),
  laser: z.object({ x: z.number(), y: z.number(), maxDist: z.number().positive(), dots: z.number().int().positive(), gap: z.number().positive() }),
})

export const schemas: SchemaMap = { tuning: Tuning }
export type TuningData = z.infer<typeof Tuning>
