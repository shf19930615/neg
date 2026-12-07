/**
 * @neg/engine/render/font —— 位图字体（L0 纯数据）。
 * 画布内文字的两种来源：`text`（PIXI.Text，依赖系统字体 —— 无头 Chromium 不一定有中文字体，只能可靠地画 ASCII）与
 * `bitmapText`（这里的字体 → 每个字形一张纹理，着色 + 最近邻缩放；改内容不重新栅格化，不依赖任何字体）。
 * 两种字体：
 *   - 像素字模（rows）：字符 → h 行字符串（'#' 点亮）。内置 3×5（ASCII：数字、大写、标点；小写映射到大写）；
 *     中文这类用 `neg assets font bake` 从系统字体烘焙成 data/fonts.yaml（12×12 一类），或手写
 *   - 图集字体（atlas）：BMFont .fnt 的度量（`neg assets font import`）—— 纹理来自 assets/ 的图集，表现层按矩形切子纹理
 * 缺字符画成空心方框（MISSING_GLYPH）。
 */


/** 每个字形 = 5 行，每行 3 位（左 = 4，中 = 2，右 = 1） */
export const FONT_WIDTH = 3
export const FONT_HEIGHT = 5
/** 字符间距与行间距（字模像素） */
export const FONT_GAP = 1
export const FONT_LINE_GAP = 2

export const FONT_3X5: Readonly<Record<string, readonly number[]>> = {
  ' ': [0, 0, 0, 0, 0],
  '0': [7, 5, 5, 5, 7],
  '1': [2, 6, 2, 2, 7],
  '2': [7, 1, 7, 4, 7],
  '3': [7, 1, 7, 1, 7],
  '4': [5, 5, 7, 1, 1],
  '5': [7, 4, 7, 1, 7],
  '6': [7, 4, 7, 5, 7],
  '7': [7, 1, 1, 2, 2],
  '8': [7, 5, 7, 5, 7],
  '9': [7, 5, 7, 1, 7],
  A: [2, 5, 7, 5, 5],
  B: [6, 5, 6, 5, 6],
  C: [3, 4, 4, 4, 3],
  D: [6, 5, 5, 5, 6],
  E: [7, 4, 6, 4, 7],
  F: [7, 4, 6, 4, 4],
  G: [3, 4, 5, 5, 3],
  H: [5, 5, 7, 5, 5],
  I: [7, 2, 2, 2, 7],
  J: [1, 1, 1, 5, 2],
  K: [5, 6, 4, 6, 5],
  L: [4, 4, 4, 4, 7],
  M: [5, 7, 7, 5, 5],
  N: [7, 5, 5, 5, 5],
  O: [7, 5, 5, 5, 7],
  P: [7, 5, 7, 4, 4],
  Q: [7, 5, 5, 7, 1],
  R: [7, 5, 7, 6, 5],
  S: [3, 4, 2, 1, 6],
  T: [7, 2, 2, 2, 2],
  U: [5, 5, 5, 5, 7],
  V: [5, 5, 5, 5, 2],
  W: [5, 5, 7, 7, 5],
  X: [5, 5, 2, 5, 5],
  Y: [5, 5, 2, 2, 2],
  Z: [7, 1, 2, 4, 7],
  '.': [0, 0, 0, 0, 2],
  ',': [0, 0, 0, 2, 4],
  ':': [0, 2, 0, 2, 0],
  ';': [0, 2, 0, 2, 4],
  '!': [2, 2, 2, 0, 2],
  '?': [7, 1, 2, 0, 2],
  '-': [0, 0, 7, 0, 0],
  '+': [0, 2, 7, 2, 0],
  '/': [1, 1, 2, 4, 4],
  '(': [1, 2, 2, 2, 1],
  ')': [4, 2, 2, 2, 4],
  '[': [3, 2, 2, 2, 3],
  ']': [6, 2, 2, 2, 6],
  "'": [2, 4, 0, 0, 0],
  '"': [5, 5, 0, 0, 0],
  '%': [5, 1, 2, 4, 5],
  '<': [1, 2, 4, 2, 1],
  '>': [4, 2, 1, 2, 4],
  '=': [0, 7, 0, 7, 0],
  _: [0, 0, 0, 0, 7],
  '*': [0, 5, 2, 5, 0],
  '#': [5, 7, 5, 7, 5],
}

/** 字模里没有的字符（中文、emoji…）画成这个：空心方框 */
export const MISSING_GLYPH: readonly number[] = [7, 5, 5, 5, 7]

// ── 数据驱动的位图字体 ────────────────────────────────────────────────────────

/** 图集字形（BMFont）：图集里的矩形 + 相对笔尖的偏移 + 步进（像素） */
export interface AtlasGlyph {
  x: number
  y: number
  w: number
  h: number
  xoff: number
  yoff: number
  xadv: number
}

/**
 * 位图字体：像素字模（rows）或图集（atlas）二选一。
 * 行高 = h + lineGap（像素字模）/ atlas.lineHeight（图集）；步进 = w + gap / 字形的 xadv。
 */
export interface BitmapFont {
  name: string
  /** 像素字模：字宽 / 字高；图集：em 尺寸（缺字符框的大小） */
  w: number
  h: number
  /** 字符间距（像素，像素字模用） */
  gap: number
  /** 行间距（像素） */
  lineGap: number
  /** 像素字模：字符 → h 行字符串（PIXEL_ON 里的字符点亮） */
  rows?: Readonly<Record<string, readonly string[]>>
  /** 小写映射到大写（ASCII 字模只画大写） */
  upperMap?: boolean
  /** 图集字体：纹理键（TextureStore 里图集的名字）+ BMFont 度量 */
  atlas?: { texture: string; lineHeight: number; base: number; glyphs: Readonly<Record<string, AtlasGlyph>> }
}

/** 行字符串里哪些字符算点亮 */
export const PIXEL_ON = '#*1'

const ON = new Set(PIXEL_ON.split(''))

/** 3 位一行（FONT_3X5 的位编码）→ '###' 字符串 */
function bitsToRow(bits: number, w: number): string {
  let s = ''
  for (let c = 0; c < w; c++) s += bits & (4 >> c) ? '#' : '.'
  return s
}

function rowsFromBits(table: Readonly<Record<string, readonly number[]>>): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const [ch, rows] of Object.entries(table)) out[ch] = rows.map((b) => bitsToRow(b, FONT_WIDTH))
  return out
}

export const BUILTIN_FONT_NAME = '3x5'
/** 内置 3×5（ASCII 常用子集，小写映射到大写）—— bitmapText 不写 font 时用它 */
export const BUILTIN_FONT: BitmapFont = { name: BUILTIN_FONT_NAME, w: FONT_WIDTH, h: FONT_HEIGHT, gap: FONT_GAP, lineGap: FONT_LINE_GAP, rows: rowsFromBits(FONT_3X5), upperMap: true }

/** 缺字符框：字体尺寸的空心方框（像素字模字体用） */
export function missingRows(font: BitmapFont): string[] {
  const rows: string[] = []
  for (let r = 0; r < font.h; r++) {
    let s = ''
    for (let c = 0; c < font.w; c++) s += r === 0 || r === font.h - 1 || c === 0 || c === font.w - 1 ? '#' : '.'
    rows.push(s)
  }
  return rows
}

/** 一个字符的字模行（小写 → 大写，若字体开了 upperMap）；没有 → null（表现层画缺字符框） */
export function fontGlyphRows(font: BitmapFont, ch: string): readonly string[] | null {
  if (!font.rows || ch === '\n' || ch === '\t') return null
  return font.rows[ch] ?? (font.upperMap ? (font.rows[ch.toUpperCase()] ?? null) : null)
}

/** 图集字形的度量；没有 → null */
export function fontGlyph(font: BitmapFont, ch: string): AtlasGlyph | null {
  return font.atlas?.glyphs[ch] ?? null
}

/** 字体里有没有这个字符（像素字模算上大小写映射） */
export function fontHasGlyph(font: BitmapFont, ch: string): boolean {
  return fontGlyphRows(font, ch) !== null || fontGlyph(font, ch) !== null
}

/** 字模里有没有这个字符（内置 3×5；小写算有） */
export function hasGlyph(ch: string): boolean {
  return fontHasGlyph(BUILTIN_FONT, ch)
}

/** 一个字符在某个字体里的步进（像素）：图集看 xadv，字模 = 字宽 + 间距 */
export function glyphAdvance(font: BitmapFont, ch: string): number {
  if (font.atlas) return fontGlyph(font, ch)?.xadv ?? font.w + font.gap
  return font.w + font.gap
}

/** 字体的行高（像素） */
export function fontLineHeight(font: BitmapFont): number {
  return font.atlas ? font.atlas.lineHeight : font.h + font.lineGap
}

export interface BitmapTextSize {
  /** 最长一行的宽度（字体像素，未乘 scale） */
  w: number
  /** 行数 × 行高 − 最后一个行距 */
  h: number
  lines: number
}

/** 多行文本在某个字体里的尺寸（字体像素） */
export function fontTextSize(font: BitmapFont, text: string): BitmapTextSize {
  const lines = text.split('\n')
  let w = 0
  for (const line of lines) {
    let lw = 0
    for (const ch of line) lw += glyphAdvance(font, ch)
    // 像素字模：最后一个字符的间距不算（与 3×5 的 n × (3 + 1) − 1 一致）；图集字体的 xadv 本身就是步进，照加
    w = Math.max(w, lw > 0 && !font.atlas ? lw - font.gap : lw)
  }
  const lh = fontLineHeight(font)
  return { w, h: lines.length * lh - (font.atlas ? 0 : font.lineGap), lines: lines.length }
}

/** 多行文本的尺寸（内置 3×5 字模像素）：每行宽 = 字数 × (3 + 1)；行高 = 5 + 行距 2 */
export function bitmapTextSize(text: string): BitmapTextSize {
  return fontTextSize(BUILTIN_FONT, text)
}

/** 一个字符的字模行（内置 3×5；小写 → 大写）；没有 → null（表现层画缺字符框） */
export function glyphRows(ch: string): readonly number[] | null {
  if (ch === '\n' || ch === '\t') return null
  return FONT_3X5[ch] ?? FONT_3X5[ch.toUpperCase()] ?? null
}

/**
 * 把文本铺成"点亮像素"列表（字体坐标；表现层按它画，或测试用来数字符）：[x, y] 对。
 * 只对像素字模字体有意义（图集字体的字形是纹理，没有可数的像素）。缺字符画成缺字符框。
 */
export function fontTextPixels(font: BitmapFont, text: string): Array<[number, number]> {
  if (!font.rows) throw new Error(`fontTextPixels: font "${font.name}" has no pixel rows (atlas font)`)
  const out: Array<[number, number]> = []
  const lh = fontLineHeight(font)
  text.split('\n').forEach((line, li) => {
    const y0 = li * lh
    let x = 0
    for (const ch of line) {
      const rows = fontGlyphRows(font, ch) ?? missingRows(font)
      for (let r = 0; r < font.h; r++) {
        const row = rows[r] ?? ''
        for (let c = 0; c < font.w; c++) if (ON.has(row[c] ?? '.')) out.push([x + c, y0 + r])
      }
      x += glyphAdvance(font, ch)
    }
  })
  return out
}

/** 把文本铺成"点亮像素"列表（内置 3×5 字模坐标） */
export function bitmapTextPixels(text: string): Array<[number, number]> {
  return fontTextPixels(BUILTIN_FONT, text)
}

/** 表现层用的字形纹理键：像素字模 = `<字体名>/<字符>`；图集 = `<纹理键>/<字符>`（TextureStore.fromAtlas(fontAtlasRects) 注册的就是这些键） */
export function glyphTextureKey(font: BitmapFont, ch: string): string {
  const missing = !fontHasGlyph(font, ch) && ch !== '\n' && ch !== '\t'
  const c = missing ? '�' : font.upperMap && !font.atlas ? ch.toUpperCase() : ch
  return font.atlas ? `${font.atlas.texture}/${c}` : `${font.name}/${c}`
}

/** 图集字体的全部子矩形（喂 TextureStore.fromAtlas；键 = glyphTextureKey） */
export function fontAtlasRects(font: BitmapFont): Array<{ key: string; x: number; y: number; w: number; h: number }> {
  if (!font.atlas) return []
  return Object.entries(font.atlas.glyphs).map(([ch, g]) => ({ key: glyphTextureKey(font, ch), x: g.x, y: g.y, w: g.w, h: g.h }))
}

// ── BMFont（.fnt）与 fonts.yaml ───────────────────────────────────────────────

export interface BmFontFile {
  size: number
  lineHeight: number
  base: number
  /** 页（图集图片）文件名，按 id 排序 */
  pages: string[]
  glyphs: Record<string, AtlasGlyph>
}

/**
 * 解析 BMFont 文本格式（AngelCode .fnt）：info / common / page / chars / char 行。
 * 只认 text 格式（二进制 .fnt 不支持）；多页只取第 0 页（neg 的图集字体一张图）。
 */
export function parseBmFont(text: string): BmFontFile {
  const out: BmFontFile = { size: 16, lineHeight: 16, base: 14, pages: [], glyphs: {} }
  const pages: Array<[number, string]> = []
  const unquote = (v: string | undefined): string => (v === undefined ? '' : v.replace(/^"|"$/g, ''))
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line.startsWith('info ') && !line.startsWith('common ') && !line.startsWith('page ') && !line.startsWith('char ')) continue
    const kv = new Map<string, string>()
    for (const m of line.slice(line.indexOf(' ') + 1).matchAll(/(\w+)=("[^"]*"|\S+)/g)) kv.set(m[1]!, m[2]!)
    if (line.startsWith('info')) out.size = Number(kv.get('size') ?? out.size)
    else if (line.startsWith('common')) {
      out.lineHeight = Number(kv.get('lineHeight') ?? out.lineHeight)
      out.base = Number(kv.get('base') ?? out.base)
    } else if (line.startsWith('page')) pages.push([Number(kv.get('id') ?? 0), unquote(kv.get('file'))])
    else if (line.startsWith('char')) {
      const id = Number(kv.get('id') ?? NaN)
      if (!Number.isFinite(id)) continue
      out.glyphs[String.fromCodePoint(id)] = { x: Number(kv.get('x')), y: Number(kv.get('y')), w: Number(kv.get('width')), h: Number(kv.get('height')), xoff: Number(kv.get('xoffset') ?? 0), yoff: Number(kv.get('yoffset') ?? 0), xadv: Number(kv.get('xadvance') ?? Number(kv.get('width'))) }
    }
  }
  out.pages = pages.sort((a, b) => a[0] - b[0]).map(([, f]) => f)
  if (out.pages.length === 0) throw new Error('parseBmFont: no page line')
  return out
}

/** BMFont → 图集字体（texture = TextureStore 里图集的名字） */
export function bmFontToFont(name: string, bm: BmFontFile, texture: string): BitmapFont {
  return { name, w: bm.size, h: bm.size, gap: 0, lineGap: 0, atlas: { texture, lineHeight: bm.lineHeight, base: bm.base, glyphs: bm.glyphs } }
}

/** data/fonts.yaml 的形态（zod schema 在项目 content.ts 里；这里是运行时的最小校验） */
export interface FontFileData {
  version: 1
  fonts: Record<string, { w: number; h: number; gap?: number; lineGap?: number; upperMap?: boolean; rows?: Record<string, string[]>; atlas?: { texture: string; lineHeight: number; base: number; glyphs: Record<string, Partial<AtlasGlyph>> } }>
}

/** data/fonts.yaml（经 negContent 转成 JSON）→ 名字 → BitmapFont；结构不对就抛错并指出哪个字体 */
export function parseFontFile(data: unknown): Record<string, BitmapFont> {
  if (!data || typeof data !== 'object') throw new Error('parseFontFile: expected an object')
  const file = data as Partial<FontFileData>
  if (file.version !== 1 || !file.fonts) throw new Error('parseFontFile: { version: 1, fonts: {...} } required')
  const out: Record<string, BitmapFont> = {}
  for (const [name, f] of Object.entries(file.fonts)) {
    if (!f || typeof f.w !== 'number' || typeof f.h !== 'number' || f.w <= 0 || f.h <= 0) throw new Error(`parseFontFile: font "${name}" needs positive w / h`)
    if (f.atlas) {
      const glyphs: Record<string, AtlasGlyph> = {}
      for (const [ch, g] of Object.entries(f.atlas.glyphs ?? {})) {
        if (typeof g.x !== 'number' || typeof g.y !== 'number' || typeof g.w !== 'number' || typeof g.h !== 'number') throw new Error(`parseFontFile: font "${name}" glyph "${ch}" needs x / y / w / h`)
        glyphs[ch] = { x: g.x, y: g.y, w: g.w, h: g.h, xoff: g.xoff ?? 0, yoff: g.yoff ?? 0, xadv: g.xadv ?? g.w }
      }
      out[name] = { name, w: f.w, h: f.h, gap: f.gap ?? 0, lineGap: f.lineGap ?? 0, atlas: { texture: f.atlas.texture, lineHeight: f.atlas.lineHeight, base: f.atlas.base, glyphs } }
    } else {
      if (!f.rows) throw new Error(`parseFontFile: font "${name}" has neither rows nor atlas`)
      for (const [ch, rows] of Object.entries(f.rows)) {
        if (!Array.isArray(rows) || rows.length !== f.h || rows.some((r) => typeof r !== 'string' || r.length !== f.w)) throw new Error(`parseFontFile: font "${name}" glyph "${ch}" must be ${f.h} rows of ${f.w} chars`)
      }
      out[name] = { name, w: f.w, h: f.h, gap: f.gap ?? 1, lineGap: f.lineGap ?? 1, upperMap: f.upperMap === true, rows: f.rows as Record<string, readonly string[]> }
    }
  }
  return out
}
