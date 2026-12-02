import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

const Color = z.number().int().min(0).max(0xffffff)

export const PlaceholderSpecSchema = z.object({
  key: z.string(),
  kind: z.enum(['checker', 'noise', 'sprite']),
  w: z.number().int().positive(),
  h: z.number().int().positive(),
  colors: z.tuple([Color, Color]),
  cell: z.number().int().positive().optional(),
})

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  /** 占位符随机种子（同 seed 同像素） */
  seed: z.number().int(),
  placeholders: z.array(PlaceholderSpecSchema),
  sheet: z.object({ cols: z.number().int().positive(), rows: z.number().int().positive(), frame: z.number().int().positive(), margin: z.number().int().nonnegative(), spacing: z.number().int().nonnegative() }),
  atlas: z.object({ maxW: z.number().int().positive(), maxH: z.number().int().positive(), padding: z.number().int().nonnegative() }),
  layout: z.object({
    placeholders: z.object({ x: z.number(), y: z.number(), gap: z.number() }),
    frames: z.object({ x: z.number(), y: z.number(), gap: z.number() }),
    atlas: z.object({ x: z.number(), y: z.number() }),
  }),
  wav: z.object({ sampleRate: z.number().int().positive() }),
  storage: z.object({ prefix: z.string().min(1) }),
})

export const SynthSpec = z.object({ kind: z.enum(['sine', 'square', 'saw', 'noise']), freq: z.number().nonnegative(), seconds: z.number().positive(), decay: z.number().nonnegative(), volume: z.number().min(0).max(1).optional() })

/** assets.json：故意带三个问题的清单（assets.fixed.json 是修好的版本） */
export const Manifest = z.object({ version: z.number().int(), images: z.array(z.object({ key: z.string(), file: z.string(), bytes: z.number().optional() })), audio: z.array(z.object({ key: z.string(), file: z.string(), bytes: z.number().optional() })) })

export const schemas: SchemaMap = { tuning: Tuning, sounds: z.record(z.string(), SynthSpec), 'assets': Manifest, 'assets.fixed': Manifest, files: z.array(z.string()) }
export type TuningData = z.infer<typeof Tuning>
export type SynthSpecData = z.infer<typeof SynthSpec>
export type SoundsData = Record<string, SynthSpecData>
export type ManifestData = z.infer<typeof Manifest>
