import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  spawnEvery: z.number().int().positive(),
  lifetime: z.number().int().positive(),
  rewindAt: z.number().int().positive(), // 在此 tick 回滚到最近的快照
  snapshotEvery: z.number().int().positive(),
  wall: z.object({ x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() }),
})

export const schemas: SchemaMap = { tuning: Tuning }
export type TuningData = z.infer<typeof Tuning>
