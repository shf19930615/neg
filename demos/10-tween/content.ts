import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  gallery: z.object({ duration: z.number().positive(), spacing: z.number().positive(), y0: z.number(), rows: z.number().int().positive() }),
  demo: z.object({ sequenceStep: z.number().positive(), yoyoDuration: z.number().positive() }),
  /** 存档友好的补间轨道（sampleTween）：数据就是 TweenTrack 的字段 + 位置 / 周期 */
  track: z.object({ from: z.number(), to: z.number(), duration: z.number().positive(), repeat: z.number().int().nonnegative(), yoyo: z.boolean(), ease: z.string(), x: z.number(), y: z.number(), period: z.number().int().positive() }),
})

export const schemas: SchemaMap = { tuning: Tuning }
export type TuningData = z.infer<typeof Tuning>
