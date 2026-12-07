import { z } from 'zod'
import { FontFile, type SchemaMap } from '@neg/content'

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  /** 精灵场：比视口大（800×600），相机跟随 hero 时体现剔除 */
  field: z.object({ cols: z.number().int().positive(), rows: z.number().int().positive(), w: z.number().positive(), h: z.number().positive(), zBase: z.number(), zAlt: z.number() }),
  hero: z.object({ x: z.number(), y: z.number(), speed: z.number().positive(), trailRate: z.number() }),
  camera: z.object({ smooth: z.number().nonnegative() }),
  /** 场景里散落的文字标签数 */
  labels: z.number().int().positive(),
})

export const schemas: SchemaMap = { tuning: Tuning, fonts: FontFile }
export type TuningData = z.infer<typeof Tuning>
