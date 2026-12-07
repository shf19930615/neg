import { describe, expect, it } from 'vitest'
import {
  BUILTIN_FONT, bmFontToFont, fontAtlasRects, fontGlyph, fontGlyphRows, fontHasGlyph, fontLineHeight, fontTextPixels, fontTextSize, glyphAdvance, glyphTextureKey,
  missingRows, parseBmFont, parseFontFile, type BitmapFont,
} from '../src/render/font'
import { TweenManager, sampleTween, tweenFinished, type TweenSpec, type TweenTrack } from '../src/tween/tween'

const FNT = [
  'info face="tiny" size=12 bold=0 italic=0 charset="" unicode=1 stretchH=100 smooth=1 aa=1 padding=0,0,0,0 spacing=1,1 outline=0',
  'common lineHeight=14 base=12 scaleW=24 scaleH=12 pages=1 packed=0',
  'page id=1 file="b.png"',
  'page id=0 file="a.png"',
  'chars count=3',
  'char id=65 x=0 y=0 width=12 height=12 xoffset=0 yoffset=0 xadvance=12 page=0 chnl=0',
  'char id=20013 x=12 y=0 width=12 height=12 xoffset=1 yoffset=2 xadvance=13 page=0 chnl=0',
  'char id=32 x=24 y=0 width=4 height=12 xoffset=0 yoffset=0 xadvance=4 page=1 chnl=0',
  ' kerning kerning',
].join('\n')

describe('位图字体（render/font）', () => {
  it('parseBmFont：info / common / 多页按 id 排序 / char 的矩形与偏移；没有 page 行抛错', () => {
    const bm = parseBmFont(FNT)
    expect([bm.size, bm.lineHeight, bm.base, bm.pages]).toEqual([12, 14, 12, ['a.png', 'b.png']])
    expect(bm.glyphs['A']).toEqual({ x: 0, y: 0, w: 12, h: 12, xoff: 0, yoff: 0, xadv: 12 })
    expect(bm.glyphs['中']).toEqual({ x: 12, y: 0, w: 12, h: 12, xoff: 1, yoff: 2, xadv: 13 })
    expect(bm.glyphs[' ']?.x).toBe(24)
    expect(() => parseBmFont('info face="x" size=8\n')).toThrow(/no page/)
  })

  it('bmFontToFont / fontAtlasRects / fontTextSize：图集字体按 xadv 求和、行高 = lineHeight；缺字符步进 = w + gap', () => {
    const font: BitmapFont = bmFontToFont('tiny', parseBmFont(FNT), 'sheet')
    expect(font.atlas?.texture).toBe('sheet')
    expect(fontAtlasRects(font).map((r) => r.key).sort()).toEqual(['sheet/ ', 'sheet/A', 'sheet/中'])
    expect(fontAtlasRects(font).find((r) => r.key === 'sheet/中')).toEqual({ key: 'sheet/中', x: 12, y: 0, w: 12, h: 12 })
    expect(fontTextSize(font, 'A中')).toEqual({ w: 25, h: 14, lines: 1 })
    expect(fontTextSize(font, 'A\n中')).toEqual({ w: 13, h: 28, lines: 2 })
    expect([glyphAdvance(font, '中'), glyphAdvance(font, '?'), fontLineHeight(font)]).toEqual([13, 12, 14])
    expect([fontHasGlyph(font, '中'), fontHasGlyph(font, '?'), fontGlyph(font, 'A')?.x, fontGlyphRows(font, 'A')]).toEqual([true, false, 0, null])
    expect(() => fontTextPixels(font, 'A')).toThrow(/atlas font/)
    expect(glyphTextureKey(font, '中')).toBe('sheet/中')
    expect(glyphTextureKey(font, '语')).toBe('sheet/�')
  })

  it('像素字模：parseFontFile 校验行列数；尺寸不含最后一个间距；缺字符框；内置 3×5 与旧 API 逐位一致', () => {
    const rows = (s: string[]): string[] => s
    const file = parseFontFile({
      version: 1,
      fonts: {
        mini: { w: 2, h: 2, gap: 1, lineGap: 1, upperMap: true, rows: { A: rows(['#.', '..']), '中': rows(['.#', '##']) } },
        sheet: { w: 2, h: 2, atlas: { texture: 't', lineHeight: 3, base: 2, glyphs: { A: { x: 0, y: 0, w: 1, h: 2 } } } },
      },
    })
    expect(Object.keys(file).sort()).toEqual(['mini', 'sheet'])
    const mini = file['mini']!
    expect([mini.w, mini.h, mini.upperMap, fontHasGlyph(mini, 'A'), fontHasGlyph(mini, 'a'), fontHasGlyph(mini, '中')]).toEqual([2, 2, true, true, true, true])
    expect(fontTextSize(mini, 'ab')).toEqual({ w: 5, h: 2, lines: 1 }) // 2 + 1 + 2 − 1
    expect(fontTextSize(mini, 'a\nb')).toEqual({ w: 2, h: 5, lines: 2 }) // 2 + 1 + 2
    expect(fontTextPixels(mini, '中')).toEqual([[1, 0], [0, 1], [1, 1]])
    expect(fontTextPixels(mini, 'a')).toEqual([[0, 0]]) // 小写映射到大写字模
    expect(missingRows(mini)).toEqual(['##', '##'])
    expect(glyphTextureKey(mini, 'A')).toEqual('mini/A')
    expect(glyphTextureKey(mini, 'a')).toEqual('mini/A') // 小写映射到大写：同一张纹理
    expect(glyphTextureKey(mini, '中')).toEqual('mini/中')
    expect(file['sheet']!.atlas?.glyphs['A']).toEqual({ x: 0, y: 0, w: 1, h: 2, xoff: 0, yoff: 0, xadv: 1 }) // 缺省偏移 / 步进补齐
    expect(BUILTIN_FONT.rows!['A']).toEqual(['.#.', '#.#', '###', '#.#', '#.#'])
    expect([BUILTIN_FONT.w, BUILTIN_FONT.h, BUILTIN_FONT.gap, BUILTIN_FONT.lineGap, fontTextSize(BUILTIN_FONT, 'AB').w]).toEqual([3, 5, 1, 2, 7])
    const bad = (f: () => unknown): boolean => {
      try {
        f()
        return false
      } catch {
        return true
      }
    }
    expect(bad(() => parseFontFile({ version: 1, fonts: { x: { w: 0, h: 2, rows: {} } } }))).toBe(true)
    expect(bad(() => parseFontFile({ version: 1, fonts: { x: { w: 2, h: 2, rows: { a: ['#.'] } } } }))).toBe(true) // 行数不对
    const atlasBad = { version: 1, fonts: { x: { w: 2, h: 2, rows: { a: ['#.', '..'] }, atlas: { texture: 't', lineHeight: 1, base: 1, glyphs: { B: { x: 0, y: 0 } } } } } }
    expect(bad(() => parseFontFile(atlasBad))).toBe(true) // 图集字形缺 w / h
    expect(bad(() => parseFontFile({ version: 1, fonts: { x: { w: 2, h: 2 } } }))).toBe(true) // 没有 rows 也没有 atlas
    expect(bad(() => parseFontFile({ version: 2, fonts: {} }))).toBe(true)
    expect(bad(() => parseFontFile(null))).toBe(true)
  })
})

describe('sampleTween / tweenFinished（纯函数轨道）', () => {
  const track: TweenTrack = { from: 10, to: 30, duration: 1, repeat: 1, yoyo: true, ease: 'quadIn' }
  it('端点 / 折返 / delay / 完成 / 永远重复；与 TweenManager 里同一个 spec 的 Tween 逐位一致', () => {
    expect([sampleTween(track, 0), sampleTween(track, 0.5), sampleTween(track, 1), sampleTween(track, 1.5), sampleTween(track, 2), sampleTween(track, 5)]).toEqual([10, 15, 30, 15, 10, 10])
    expect([tweenFinished(track, 0), tweenFinished(track, 1.99), tweenFinished(track, 2)]).toEqual([false, false, true])
    const delayed: TweenTrack = { ...track, delay: 0.5 }
    expect([sampleTween(delayed, 0), sampleTween(delayed, 0.5), sampleTween(delayed, 1), tweenFinished(delayed, 2.49), tweenFinished(delayed, 2.5)]).toEqual([10, 10, 15, false, true])
    const forever: TweenTrack = { ...track, repeat: Infinity }
    expect([tweenFinished(forever, 1e9), sampleTween(forever, 2.5)]).toEqual([false, 15])
    expect(sampleTween({ from: 0, to: 1, duration: 0 }, 0.1)).toBe(1) // 时长 0：立即到终点（不除零）
    expect(sampleTween({ from: 0, to: -8, duration: 1, ease: 'nope' }, 0.25)).toBe(-2) // 未知缓动退回 linear
    expect(sampleTween(track, -5)).toBe(10) // 负时间按 0 算
    // 与 Tween 对象逐位一致：同一个 spec 的两条路（实例状态 vs 纯函数）在每个采样点同值（TweenManager.update 按固定 dt 累加）
    const m2 = new TweenManager()
    const target2 = { v: 10 }
    const spec2: TweenSpec = { target: target2, to: { v: 30 }, duration: 1, repeat: 1, yoyo: true, ease: 'quadIn' }
    m2.to(spec2)
    let t = 0
    for (let i = 1; i <= 20; i++) {
      const dt = 0.1
      m2.update(dt)
      t += dt
      expect(Math.abs(target2.v - sampleTween(track, t)) < 1e-9, `t=${t.toFixed(1)}: Tween ${target2.v} vs sampleTween ${sampleTween(track, t)}`).toBe(true)
    }
  })
})
