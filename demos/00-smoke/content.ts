import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

/** 00-smoke 的数据 schema：tuning.yaml 经 negContent 插件（浏览器）与 loadDataDir（Node）同一套校验。 */

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  rect: z.object({ speed: z.number(), spin: z.number(), size: z.number().positive() }),
  circle: z.object({ x: z.number(), y: z.number(), r: z.number().positive() }),
})

export const schemas: SchemaMap = { tuning: Tuning }

export type TuningData = z.infer<typeof Tuning>
