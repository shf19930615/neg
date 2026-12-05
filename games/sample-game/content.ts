import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

const PosInt = z.number().int().positive()
const Key = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/)

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  player: z.object({ x: z.number(), speed: z.number().positive(), radius: z.number().positive() }),
  coin: z.object({ radius: z.number().positive() }),
  coins: z.array(z.tuple([z.number(), z.number()])),
  stars: z.array(z.tuple([z.number(), z.number()])),
})

const ImageBudget = z.object({ alphaMin: z.number().optional(), alphaMax: z.number().optional(), paletteMax: z.number().optional(), frameDiffMin: z.number().optional(), maxBytes: PosInt.optional() })
const AudioBudget = z.object({ peakMax: z.number().optional(), rmsDbMin: z.number().optional(), rmsDbMax: z.number().optional(), silenceMax: z.number().optional(), loopSeamMax: z.number().optional(), seconds: z.number().positive().optional(), secondsTol: z.number().optional(), maxBytes: PosInt.optional() })

/** 资产规格（与 @neg/engine 的 ForgeSpec 同构；外部文件资产必须 license） */
export const Forge = z.object({
  version: z.literal(1),
  seed: z.number().int(),
  sampleRate: PosInt.optional(),
  images: z.array(z.object({ key: Key, file: z.string(), generator: z.string(), w: PosInt, h: PosInt, frames: PosInt.optional(), params: z.record(z.unknown()).optional(), budget: ImageBudget.optional(), keepFrames: PosInt.optional(), labels: z.array(z.string()).optional(), author: z.string().optional(), license: z.string().optional() })),
  audio: z.array(z.object({ key: Key, file: z.string(), generator: z.string(), seconds: z.number().positive(), loop: z.boolean().optional(), role: z.enum(['sfx', 'bgm']).optional(), params: z.record(z.unknown()).optional(), budget: AudioBudget.optional(), author: z.string().optional(), license: z.string().optional() })),
})

export const schemas: SchemaMap = { tuning: Tuning, forge: Forge }
export type TuningData = z.infer<typeof Tuning>
