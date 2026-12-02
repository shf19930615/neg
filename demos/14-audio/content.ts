import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

export const SynthSpec = z.object({
  kind: z.enum(['sine', 'square', 'saw', 'noise']),
  freq: z.number().positive(),
  seconds: z.number().positive(),
  decay: z.number().nonnegative(),
  /** 峰值音量 0..1（默认 0.8，永不削波） */
  volume: z.number().min(0).max(1).optional(),
})

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  audio: z.object({
    volume: z.object({ master: z.number().min(0).max(1), sfx: z.number().min(0).max(1), music: z.number().min(0).max(1) }),
    /** 方向键每次调整的音量步长 */
    step: z.number().positive(),
    /** 节拍器：每多少 tick 请求一次 tick 音 */
    metroEvery: z.number().int().positive(),
  }),
  pads: z.array(z.object({ key: z.string(), x: z.number(), y: z.number(), w: z.number(), h: z.number(), color: z.number() })),
  bars: z.object({ x: z.number(), y0: z.number(), gap: z.number(), maxW: z.number(), h: z.number() }),
})

/** sounds.yaml：key → 合成参数（浏览器壳用 synthAudio 生成样本交给 WebAudio） */
export const Sounds = z.record(z.string(), SynthSpec)

export const schemas: SchemaMap = { tuning: Tuning, sounds: Sounds }
export type TuningData = z.infer<typeof Tuning>
export type SoundsData = z.infer<typeof Sounds>
export type SynthSpecData = z.infer<typeof SynthSpec>
