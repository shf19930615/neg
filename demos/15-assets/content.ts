import { z } from 'zod'
import { FontFile, type SchemaMap } from '@neg/content'

const Color = z.number().int().min(0).max(0xffffff)
const PosInt = z.number().int().positive()
const Key = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/)

export const PlaceholderSpecSchema = z.object({
  key: z.string(),
  kind: z.enum(['checker', 'noise', 'sprite']),
  w: PosInt,
  h: PosInt,
  colors: z.tuple([Color, Color]),
  cell: PosInt.optional(),
})

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  /** 占位符随机种子（同 seed 同像素） */
  seed: z.number().int(),
  placeholders: z.array(PlaceholderSpecSchema),
  atlas: z.object({ maxW: PosInt, maxH: PosInt, padding: z.number().int().nonnegative() }),
  layout: z.object({
    placeholders: z.object({ x: z.number(), y: z.number(), gap: z.number() }),
    hero: z.object({ x: z.number(), y: z.number(), gap: z.number() }),
    tiles: z.object({ x: z.number(), y: z.number() }),
    atlas: z.object({ x: z.number(), y: z.number() }),
  }),
  /** 运行时合成音效（sounds.yaml）的采样率 */
  wav: z.object({ sampleRate: PosInt }),
  storage: z.object({ prefix: z.string().min(1) }),
})

export const SynthSpec = z.object({ kind: z.enum(['sine', 'square', 'saw', 'triangle', 'noise']), freq: z.number().nonnegative(), seconds: z.number().positive(), decay: z.number().nonnegative(), volume: z.number().min(0).max(1).optional() })

/** assets.json：故意带三个问题的清单（assets.fixed.json 是修好的版本） */
export const Manifest = z.object({ version: z.number().int(), images: z.array(z.object({ key: z.string(), file: z.string(), bytes: z.number().optional() })), audio: z.array(z.object({ key: z.string(), file: z.string(), bytes: z.number().optional() })) })

/** 预算（ege forge 的验收阈值；不给 = 用默认） */
const ImageBudget = z.object({ alphaMin: z.number().optional(), alphaMax: z.number().optional(), paletteMax: z.number().optional(), frameDiffMin: z.number().optional(), maxBytes: PosInt.optional() })
const AudioBudget = z.object({
  peakMax: z.number().optional(),
  rmsDbMin: z.number().optional(),
  rmsDbMax: z.number().optional(),
  silenceMax: z.number().optional(),
  loopSeamMax: z.number().optional(),
  seconds: z.number().positive().optional(),
  secondsTol: z.number().optional(),
  maxBytes: PosInt.optional(),
})

/** forge.yaml：资产生成规格（neg assets gen 的输入；与 @neg/engine 的 ForgeSpec 同构） */
export const Forge = z.object({
  version: z.literal(1),
  seed: z.number().int(),
  sampleRate: PosInt.optional(),
  images: z.array(
    z.object({
      key: Key,
      file: z.string(),
      generator: z.string(),
      w: PosInt,
      h: PosInt,
      frames: PosInt.optional(),
      params: z.record(z.unknown()).optional(),
      budget: ImageBudget.optional(),
      keepFrames: PosInt.optional(),
      /** 帧序语义（交付合同用）：长度必须 = frames（validateForgeSpec 检查） */
      labels: z.array(z.string()).optional(),
      /** 外部文件资产的来源（generator: file 时 gen / check 强制要求 license） */
      author: z.string().optional(),
      license: z.string().optional(),
    }),
  ),
  audio: z.array(
    z.object({
      key: Key,
      file: z.string(),
      generator: z.string(),
      seconds: z.number().positive(),
      loop: z.boolean().optional(),
      role: z.enum(['sfx', 'bgm']).optional(),
      params: z.record(z.unknown()).optional(),
      budget: AudioBudget.optional(),
      author: z.string().optional(),
      license: z.string().optional(),
    }),
  ),
})

export const schemas: SchemaMap = { tuning: Tuning, sounds: z.record(z.string(), SynthSpec), 'assets': Manifest, 'assets.fixed': Manifest, files: z.array(z.string()), forge: Forge, fonts: FontFile }
export type TuningData = z.infer<typeof Tuning>
export type SynthSpecData = z.infer<typeof SynthSpec>
export type SoundsData = Record<string, SynthSpecData>
export type ManifestData = z.infer<typeof Manifest>
