import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

export const Tuning = z.object({
  design: z.object({ w: z.number().positive(), h: z.number().positive() }),
  /** 初始画布尺寸（web 每帧用真实画布尺寸覆盖 blackboard 'canvas'） */
  canvas: z.object({ w: z.number().positive(), h: z.number().positive() }),
  safe: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }),
})

export const schemas: SchemaMap = { tuning: Tuning }
export type TuningData = z.infer<typeof Tuning>
