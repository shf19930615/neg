/**
 * @neg/engine/render/font —— 3×5 像素字模（L0 纯数据）。
 * 画布内文字的两种来源：`text`（PIXI.Text，依赖系统字体 —— 无头 Chromium 不一定有中文字体，只能可靠地画 ASCII）与
 * `bitmapText`（这里的字模 → 每个字形一张白底透明纹理，着色 + 最近邻缩放；改内容不重新栅格化，不依赖任何字体）。
 * 字模只覆盖 ASCII 的常用子集：数字、大写字母（小写映射到大写）与标点；不在这里的字符画成缺字符框。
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

/** 一个字符的字模行（小写 → 大写）；没有 → null（表现层画缺字符框） */
export function glyphRows(ch: string): readonly number[] | null {
  if (ch === '\n' || ch === '\t') return null
  return FONT_3X5[ch] ?? FONT_3X5[ch.toUpperCase()] ?? null
}

/** 字模里有没有这个字符（小写算有） */
export function hasGlyph(ch: string): boolean {
  return ch in FONT_3X5 || ch.toUpperCase() in FONT_3X5
}

export interface BitmapTextSize {
  /** 最长一行的宽度（字模像素，未乘 scale） */
  w: number
  /** 行数 × 行高 − 最后一个行距 */
  h: number
  lines: number
}

/** 多行文本的尺寸（字模像素）：每行宽 = 字数 × (3 + 1) − 1；行高 = 5 + 行距 2 */
export function bitmapTextSize(text: string): BitmapTextSize {
  const lines = text.split('\n')
  let w = 0
  for (const line of lines) w = Math.max(w, line.length > 0 ? line.length * (FONT_WIDTH + FONT_GAP) - FONT_GAP : 0)
  return { w, h: lines.length * (FONT_HEIGHT + FONT_LINE_GAP) - FONT_LINE_GAP, lines: lines.length }
}

/**
 * 把文本铺成"点亮像素"列表（字模坐标；表现层按它画，或测试用来数字符）：[x, y] 对。
 * 缺字符（null 字模）画成缺字符框。
 */
export function bitmapTextPixels(text: string): Array<[number, number]> {
  const out: Array<[number, number]> = []
  const lines = text.split('\n')
  lines.forEach((line, li) => {
    const y0 = li * (FONT_HEIGHT + FONT_LINE_GAP)
    for (let ci = 0; ci < line.length; ci++) {
      const rows = glyphRows(line[ci]!) ?? MISSING_GLYPH
      const x0 = ci * (FONT_WIDTH + FONT_GAP)
      for (let r = 0; r < FONT_HEIGHT; r++) {
        const bits = rows[r] ?? 0
        for (let c = 0; c < FONT_WIDTH; c++) if (bits & (4 >> c)) out.push([x0 + c, y0 + r])
      }
    }
  })
  return out
}
