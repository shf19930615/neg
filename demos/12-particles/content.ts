import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  demo: z.object({
    /** 覆盖 fire 预设的 rate（演示 Emitter.rate）；-1 = 用预设 */
    fireRate: z.number(),
    /** 每次 tap / 按 a 发射的烟花粒子数 */
    burstCount: z.number().int().positive(),
    /** 自动烟花间隔（tick） */
    burstEvery: z.number().int().positive(),
    /** 拖拽判定半径（px） */
    grabRadius: z.number().positive(),
  }),
  layout: z.object({
    fire: z.object({ x: z.number(), y: z.number() }),
    fountain: z.object({ x: z.number(), y: z.number() }),
    burst: z.object({ x: z.number(), y: z.number() }),
  }),
  // 自定义发射器：预设 + 逐字段覆盖（Emitter.config）；位置单独给
  custom: z.object({
    preset: z.string(),
    x: z.number(),
    y: z.number(),
    color: z.tuple([z.number(), z.number()]),
    gravity: z.object({ x: z.number(), y: z.number() }),
    angle: z.tuple([z.number(), z.number()]),
    speed: z.tuple([z.number(), z.number()]),
  }),
})

export const schemas: SchemaMap = { tuning: Tuning }
export type TuningData = z.infer<typeof Tuning>
