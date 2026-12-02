import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

/** Clip 与引擎 `Clip` 同构：帧数 / 每秒帧数 / 是否循环 */
export const ClipSchema = z.object({ frames: z.number().int().positive(), fps: z.number().positive(), loop: z.boolean() })

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  demo: z.object({
    /** 帧槽边长 / 间距（每个角色下方一排槽，当前帧高亮） */
    slotSize: z.number().positive(),
    slotGap: z.number().positive(),
    /** 非循环动画播完后多少 tick 自动重播 */
    replayAfter: z.number().int().positive(),
    /** 按 b 循环切换的 speedScale */
    speeds: z.array(z.number().positive()).min(1),
    /** walk 时角色水平速度 */
    walkSpeed: z.number(),
  }),
  layout: z.object({
    hero: z.object({ x: z.number(), y: z.number() }),
    walkNpc: z.object({ x: z.number(), y: z.number() }),
    spinNpc: z.object({ x: z.number(), y: z.number() }),
    hitDummy: z.object({ x: z.number(), y: z.number() }),
  }),
})

/** animations.yaml 整个文件就是 clip 表（animationSystem 读 world.data.get('animations')） */
export const Animations = z.record(z.string(), ClipSchema)

export const schemas: SchemaMap = { tuning: Tuning, animations: Animations }
export type TuningData = z.infer<typeof Tuning>
export type AnimationsData = z.infer<typeof Animations>
