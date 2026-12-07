import { z } from 'zod'

/**
 * data/fonts.yaml 的 schema（位图字体）：项目在 content.ts 的 schemas 里登记 `fonts: FontFile` →
 * negContent 在编译期校验 + 热重载；运行时用 @neg/engine 的 parseFontFile 转成 BitmapFont 表交给壳（mountDemo({ fonts })）。
 * 两种字体：像素字模（rows，neg font bake / 手写）或图集字体（atlas，neg font import 的 BMFont 度量）。
 */

const Positive = z.number().positive()

const AtlasGlyph = z.object({
  x: z.number(),
  y: z.number(),
  w: Positive,
  h: Positive,
  xoff: z.number().optional(),
  yoff: z.number().optional(),
  xadv: z.number().optional(),
})

const PixelFont = z.object({
  w: Positive,
  h: Positive,
  gap: z.number().optional(),
  lineGap: z.number().optional(),
  upperMap: z.boolean().optional(),
  /** 字符 → h 行字符串（'#' 点亮） */
  rows: z.record(z.string(), z.array(z.string())),
})

const AtlasFont = z.object({
  w: Positive,
  h: Positive,
  gap: z.number().optional(),
  lineGap: z.number().optional(),
  atlas: z.object({ texture: z.string(), lineHeight: Positive, base: z.number(), glyphs: z.record(z.string(), AtlasGlyph) }),
})

export const FontFile = z.object({ version: z.literal(1), fonts: z.record(z.string(), z.union([PixelFont, AtlasFont])) })
export type FontFileData = z.infer<typeof FontFile>
