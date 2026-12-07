import { z } from 'zod'
import { FontFile, type FontFileData, type SchemaMap } from '@neg/content'

/** 00-smoke 的数据 schema：tuning.yaml 经 negContent 插件（浏览器）与 loadDataDir（Node）同一套校验。 */

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  rect: z.object({ speed: z.number(), spin: z.number(), size: z.number().positive() }),
  circle: z.object({ x: z.number(), y: z.number(), r: z.number().positive() }),
})

/** fonts：data/fonts.yaml 的位图字体（FontFile 是 @neg/content 提供的 schema，和 tuning 一样经 negContent / loadDataDir 校验） */
export const schemas: SchemaMap = { tuning: Tuning, fonts: FontFile }

export type TuningData = z.infer<typeof Tuning>
/** data/fonts.yaml 的形态（parseFontFile 的输入） */
export type FontsData = FontFileData
