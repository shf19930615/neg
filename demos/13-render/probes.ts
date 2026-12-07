import { BUILTIN_FONT, BUILTIN_FONT_NAME, FONT_3X5, FONT_GAP, FONT_HEIGHT, FONT_LINE_GAP, FONT_WIDTH, MISSING_GLYPH, PIXEL_ON, Position, Text, Visual, activeCamera, bitmapTextPixels, bitmapTextSize, bmFontToFont, buildFrame, compareItems, cullRect, defineProbe, fontAtlasRects, fontGlyph, fontGlyphRows, fontHasGlyph, fontLineHeight, fontTextPixels, fontTextSize, glyphAdvance, glyphRows, glyphTextureKey, hasGlyph, missingRows, parseBmFont, parseFontFile, rectContains, sortKey, type BitmapFont, type AtlasGlyph, type BitmapTextAlign, type BmFontFile, type FontFileData, type BitmapTextSize, type FrameItem, type FrameStats, type ItemSpace, type Probe, type TextData, type World } from '@neg/engine'
import { findTagged } from '../_shared/kit'
import { HUD_TEXTS, tuning } from './demo'
import { view } from './view'

interface S {
  hero: number
  heroLabel: number
}

const setup = (world: World): S => {
  let label = -1
  world.query(Text, (id) => {
    if (world.get(id, Text)?.text === 'hero') label = id
  })
  return { hero: findTagged(world, 'hero'), heroLabel: label }
}

function cam(world: World) {
  return activeCamera(world)!.cam
}

/** 按数据复算"应当可见"的世界层条目数（位置点落在剔除矩形内），与 buildFrame 互证 */
function expectedVisible(world: World, margin: number): { world: number; screen: number } {
  const t = tuning(world)
  const r = cullRect(cam(world), t.view.w, t.view.h)
  const wide = { x: r.x - margin, y: r.y - margin, w: r.w + margin * 2, h: r.h + margin * 2 }
  let w = 0
  let sc = 0
  world.query(Position, Visual, (_id, p, v) => {
    if (v.space === 'screen') sc++
    else if (rectContains(wide, p.x + v.ox, p.y + v.oy)) w++
  })
  return { world: w, screen: sc }
}

function itemOf(world: World, id: number, alpha = 1): FrameItem | undefined {
  const t = tuning(world)
  return buildFrame(world, cam(world), t.view.w, t.view.h, alpha).items.find((i) => i.id === id)
}

export const probes: Probe<S>[] = [
  defineProbe({
    id: 'frame_accounting',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const tt = tuning(t.world)
      const f = buildFrame(t.world, cam(t.world), tt.view.w, tt.view.h)
      const stats: FrameStats = f.stats
      let ghosts = 0
      t.world.query(Visual, (_id, v) => { if (v.tint !== undefined) ghosts++ }) // 带逐实体着色的幽灵精灵（setup 里 3 个）
      const expected = tt.field.cols * tt.field.rows + ghosts + tt.labels + HUD_TEXTS.length + 5 // 精灵 + 幽灵 + 标签 + HUD + hero + hero 标签 + 位图文字 + 中文标题 / 标签
      t.eq(stats.total, expected, `total = ${expected}（120 精灵 + ${ghosts} 个带 tint 的幽灵 + 10 标签 + 3 HUD + hero + hero 标签 + 位图文字 + 中文标题 / 标签）`)
      t.eq(stats.visible + stats.culled, stats.total, 'visible + culled = total')
      t.visibleAtLeast(20, '绘制预算：可见条目 ≥ 20（画面不空）')
      t.visibleBelow(stats.total, '绘制预算：剔除生效，可见 < 全部')
      t.eq(t.frameStats(), stats, 't.frameStats() 与直接 buildFrame 一致（视口来自 demo.viewSize）')
      t.eq(f.items.length, stats.visible, 'items.length = visible')
      t.eq(stats.screen, HUD_TEXTS.length + 1, '屏幕层 = 3 个 HUD + 中文标题')
      t.eq(stats.texts, f.items.filter((i) => i.text !== undefined).length, 'texts = 可见条目里带 Text 的')
      t.gt(stats.texts, HUD_TEXTS.length + 1, `texts ${stats.texts} > HUD 3 + hero 标签（还有可见的场景标签）`)
      t.lt(stats.texts, tt.labels + HUD_TEXTS.length + 3, '场景标签有一部分被剔除，texts < 全部文字（含中文两条）')
      t.eq(stats.world + stats.screen, stats.visible, 'world + screen = visible')
      t.gt(stats.culled, stats.total * 0.4, `相机居中（±64 余量）时 40% 以上被剔除：culled ${stats.culled} / ${stats.total}`)
      const exp = expectedVisible(t.world, 64)
      t.eq([stats.world, stats.visible], [exp.world, exp.world + exp.screen], '与 cullRect ± 64 手算一致')
      // 排序：z 升序，同 z 按 id 升序；sortKey 单调
      for (let i = 1; i < f.items.length; i++) {
        const a: FrameItem = f.items[i - 1]!
        const b: FrameItem = f.items[i]!
        t.truthy(compareItems(a, b) < 0, `items[${i - 1}] 在 items[${i}] 前（z ${a.z}→${b.z}）`)
        t.truthy(sortKey(a.z, a.id) < sortKey(b.z, b.id), 'sortKey 单调')
      }
      const z1 = f.items.filter((i) => i.z === tt.field.zBase).length
      const z2 = f.items.filter((i) => i.z === tt.field.zAlt).length
      t.truthy(z1 > 0 && z2 > 0, `两层 z 都有可见精灵（${z1} / ${z2}）`)
      // HUD 镜像 = 本帧统计
      t.eq([t.world.blackboard.get('total'), t.world.blackboard.get('visible'), t.world.blackboard.get('culled'), t.world.blackboard.get('texts')], [stats.total, stats.visible, stats.culled, stats.texts], 'blackboard 镜像')
      t.eq(t.world.blackboard.get('drawn'), f.items.length, 'drawn = items')
      t.eq(t.world.blackboard.get('visibleNoCull'), stats.total, 'margin 1e9 → 全部可见')
      t.eq(t.world.blackboard.get('orbs'), 120, 'orbs')
      const spaces = new Set(f.items.map((i) => i.space))
      t.eq([...spaces].sort(), ['screen', 'world'], 'ItemSpace 两种都有')
      const hudTexts = f.items.filter((i) => i.space === 'screen' && i.textSize === 11)
      t.eq(hudTexts.map((h) => h.z), [100, 100, 100], 'HUD 都在 z 100')
      t.eq(f.items.filter((i) => i.space === 'screen' && i.text === '渲染').length, 1, '中文标题在屏幕层（text 来自 Text 组件）')
      t.truthy(hudTexts[0]!.text!.startsWith('drawn'), `HUD 第 1 行：${hudTexts[0]!.text}`)
      t.truthy(hudTexts.every((h) => h.textSize === 11 && h.textColor === 0x93c5fd), 'HUD 文字样式来自 Text 组件')
      t.eq(hudTexts[2]!.text, HUD_TEXTS[2], 'HUD 第 3 行')
    },
  }),
  defineProbe({
    id: 'culling_follows_camera',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const tt = tuning(t.world)
      const c = cam(t.world)
      // 相机移到右下角：可见集合变化，且可见世界条目全部落在 cullRect（margin 0）内
      c.x = tt.field.w
      c.y = tt.field.h
      const corner = buildFrame(t.world, c, tt.view.w, tt.view.h, 1, 0)
      const exp0 = expectedVisible(t.world, 0)
      t.eq([corner.stats.world, corner.stats.screen], [exp0.world, exp0.screen], '右下角 margin 0 与手算一致')
      t.lt(corner.stats.visible, buildFrame(t.world, c, tt.view.w, tt.view.h, 1, 64).stats.visible, 'margin 64 比 margin 0 保留更多')
      const r = cullRect(c, tt.view.w, tt.view.h)
      t.truthy(corner.items.filter((i) => i.space === 'world').every((i) => rectContains(r, i.x, i.y)), '可见世界条目的位置点都在剔除矩形内')
      const all = buildFrame(t.world, c, tt.view.w, tt.view.h, 1, 1e9)
      t.eq([all.stats.culled, all.stats.visible], [0, all.stats.total], 'margin 1e9 → 零剔除')
      // 回到中心；放大 2 倍：视口世界范围减半 → 可见更少
      c.x = tt.hero.x
      c.y = tt.hero.y
      const zoom1 = buildFrame(t.world, c, tt.view.w, tt.view.h, 1, 0).stats.world
      c.zoom = 2
      const zoom2 = buildFrame(t.world, c, tt.view.w, tt.view.h, 1, 0).stats.world
      t.lt(zoom2, zoom1, `zoom 2 可见 ${zoom2} < zoom 1 可见 ${zoom1}`)
      t.eq(zoom2, expectedVisible(t.world, 0).world, 'zoom 2 仍与 cullRect 手算一致')
      c.zoom = 1
    },
  }),
  defineProbe({
    id: 'interpolation_and_text',
    ticks: 3,
    setup,
    inputs: [{ f: 1, type: 'key', button: 'right', phase: 'down' }],
    expect: (s, t) => {
      const tt = tuning(t.world)
      const p = t.world.get(s.hero, Position)!
      t.gt(p.x, p.px, 'hero 向右移动了（x > px）')
      t.eq(itemOf(t.world, s.hero, 0)!.x, p.px, 'alpha 0 → 上一 tick 位置')
      t.eq(itemOf(t.world, s.hero, 1)!.x, p.x, 'alpha 1 → 当前位置')
      t.near(itemOf(t.world, s.hero, 0.5)!.x, (p.x + p.px) / 2, 1e-9, 'alpha 0.5 → 中点')
      // hero 标签：内容 / 样式 / 偏移
      const label = itemOf(t.world, s.heroLabel)!
      t.truthy(label.text!.startsWith(`hero ${Math.round(p.x)}`), `标签文本跟随：${label.text}`)
      t.eq([label.textSize, label.textColor], [10, 0xfde68a], 'textSize / textColor 来自 Text 组件')
      const space: ItemSpace = label.space
      t.eq(space, 'world', '标签在世界层')
      const lp = t.world.get(s.heroLabel, Position)!
      t.eq([label.x, label.y], [lp.x, lp.y], 'Text.dx / dy 为 0：位置 = Position')
      const td: TextData = t.world.get(s.heroLabel, Text)!
      td.dx = 5
      td.dy = -3
      const moved = itemOf(t.world, s.heroLabel)!
      t.eq([moved.x - label.x, moved.y - label.y], [5, -3], 'Text.dx / dy 叠加到位置')
      // 组件工厂 + 比较器
      t.eq(Text({ text: 'x' }).data, { text: 'x', size: 12, color: 0xffffff, dx: 0, dy: 0 }, 'Text 默认值')
      const a: FrameItem = { id: 7, key: 'k', z: 3, x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, space: 'world', textSize: 12, textColor: 0 }
      const b: FrameItem = { ...a, id: 2 }
      t.eq([compareItems(a, b), compareItems(b, a), Math.sign(sortKey(3, 7) - sortKey(3, 2)), Math.sign(sortKey(0, 99) - sortKey(1, 0))], [5, -5, 1, -1], 'compareItems 同 z 比 id（7-2=5）；sortKey z 优先')
      t.eq(t.world.blackboard.get('camPriority'), 0, 'Camera 组件由 demo 注册')
      t.eq((t.world.blackboard.get('camXY') as number[])[0], Math.round(cam(t.world).x), 'HUD camXY')
      void tt
    },
  }),
  // 逐实体着色 / 透明度：Visual.tint / Visual.alpha 是可选键（没写不进哈希）→ buildFrame 条目 → 页面的显示对象（直播回归断言 tint / alpha）
  defineProbe({
    id: 'tint_alpha',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      const frame = buildFrame(w, activeCamera(w)?.cam ?? null, tuning(w).view.w, tuning(w).view.h, 1, 1e9)
      const ghosts = frame.items.filter((i) => i.tint === 0xff0000 && i.alpha === 0.5)
      t.eq(ghosts.length, 3, '3 个幽灵精灵带着 tint 0xff0000 / alpha 0.5 进帧')
      t.eq(frame.items.filter((i) => i.tint !== undefined || i.alpha !== undefined).length, 3, '没写的实体不带这两个键')
      t.eq(w.get(ghosts[0]!.id, Visual)?.tint, 0xff0000, 'Visual.tint 原样存在组件里（进哈希 / 快照）')
    },
  }),
  // 位图文字：L0 的 3×5 像素字模 —— 不依赖系统字体（无头 Chromium 不一定有中文字体），改内容不重新栅格化（显示对象由直播回归断言）
  defineProbe({
    id: 'bitmap_text',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      t.eq(bitmapTextSize('AB\nCD'), { w: 7, h: 12, lines: 2 }, '尺寸：2 字符宽 7（3 + 1 + 3）、两行高 12（5 + 2 + 5）')
      t.eq(bitmapTextSize(''), { w: 0, h: 5, lines: 1 }, '空文本：一行的行高')
      const size: BitmapTextSize = bitmapTextSize('AB')
      const bm = view.bitmap
      const align: BitmapTextAlign = bm && bm.type === 'bitmapText' ? (bm.align ?? 'left') : 'left'
      t.eq([size.w, align, MISSING_GLYPH.length], [7, 'left', 5], 'BitmapTextSize / BitmapTextAlign / 缺字符框（5 行）')
      t.eq(bitmapTextPixels('I').length, 9, "'I' = 3 + 1 + 1 + 1 + 3 = 9 个点亮像素")
      t.eq([bitmapTextPixels('A\nA').length, bitmapTextPixels('中').length], [20, 12], "两行各画各的（'A' 每行 10 个点）；缺字符画成缺字符框（12 个点）")
      t.eq([hasGlyph('a'), hasGlyph('Z'), hasGlyph('7'), hasGlyph('中'), glyphRows('a') === glyphRows('A')], [true, true, true, false, true], '小写映射到大写；中文没有字模')
      const bad = Object.entries(FONT_3X5).filter(([, rows]) => rows.length !== FONT_HEIGHT || rows.some((r) => r < 0 || r > 7 || !Number.isInteger(r)))
      t.eq(bad.map(([ch]) => ch), [], '字模表每个字形都是 5 行、每行 3 位')
      t.eq(FONT_3X5['!'], [2, 2, 2, 0, 2], "字模是纯数据：'!' = 竖线 + 底点")
      t.eq([FONT_WIDTH, FONT_HEIGHT, FONT_GAP, FONT_LINE_GAP], [3, 5, 1, 2], '字模常量')
      t.eq(w.get(findTagged(w, 'bitmapLabel'), Text)?.text, 'TICK 0', '页面上的位图文字（内容每 tick 改：TICK <tick>）')
      t.eq(bm?.type, 'bitmapText', '视觉规格 type = bitmapText（scale 2）')
      // 中文：data/fonts.yaml 的 zh12（neg font bake 从系统字体烘焙的 12×12 字模）→ parseFontFile → 字体表
      const zh: BitmapFont = parseFontFile(w.data.get('fonts'))['zh12']!
      const lit = (rows: readonly string[]): number => rows.reduce((n, r) => n + [...r].filter((c) => c === '#').length, 0)
      t.eq([zh.w, zh.h, zh.gap, zh.lineGap, fontHasGlyph(zh, '中'), fontHasGlyph(zh, '精'), hasGlyph('中'), fontHasGlyph(BUILTIN_FONT, 'a')], [12, 12, 1, 2, true, true, false, true], 'zh12 是 12×12 字模：有中文字形；内置 3×5 没有中文但有小写映射')
      t.eq(fontTextSize(zh, '渲染'), { w: 25, h: 12, lines: 1 }, 'zh12 的尺寸：2 × (12 + 1) − 1 = 25 宽（最后一个间距不算）、单行高 12')
      t.eq(fontTextSize(zh, '渲染\n中'), { w: 25, h: 26, lines: 1 + 1 }, '两行：12 + 2 + 12')
      t.eq(fontTextPixels(zh, '中').length, lit(fontGlyphRows(zh, '中')!), "'中' 的点亮像素数 = 字模里的 # 数")
      t.gt(fontTextPixels(zh, '中').length, 20, "'中' 不是空字形")
      t.eq(fontTextPixels(zh, '中').length + fontTextPixels(zh, '文').length, fontTextPixels(zh, '中文').length, '多字：像素数相加')
      t.eq(fontTextPixels(zh, '语').length, 12 * 4 - 4, '缺字符画成 12×12 空心框（44 个点）')
      t.eq(missingRows(BUILTIN_FONT), ['###', '#.#', '#.#', '#.#', '###'], '缺字符框的字模行（内置尺寸）')
      t.eq([glyphTextureKey(zh, '中'), glyphTextureKey(BUILTIN_FONT, 'a'), glyphTextureKey(zh, '语')], ['zh12/中', '3x5/A', 'zh12/\ufffd'], '字形纹理键：字体名/字符（小写映射到大写、缺字符用 U+FFFD）')
      t.gt(fontTextSize(zh, '精灵 120').w, fontTextSize(zh, '精灵').w, '数字也在字模里（宽度随字符增加）')
      const throws = (f: () => unknown): boolean => {
        try {
          f()
          return false
        } catch {
          return true
        }
      }
      t.truthy(throws(() => parseFontFile({ version: 1, fonts: { bad: { w: 0, h: 12, rows: {} } } })), 'parseFontFile：w ≤ 0 抛错')
      t.truthy(throws(() => parseFontFile({ version: 1, fonts: { bad: { w: 12, h: 12, rows: { 中: ['...'] } } } })), 'parseFontFile：行数 / 列数不对抛错')
      t.truthy(throws(() => parseFontFile({ fonts: {} })), 'parseFontFile：没有 version 抛错')
      t.eq([BUILTIN_FONT_NAME, BUILTIN_FONT.name, PIXEL_ON, fontLineHeight(zh), fontLineHeight(BUILTIN_FONT), glyphAdvance(zh, '中'), glyphAdvance(BUILTIN_FONT, 'A'), fontGlyph(zh, '中')], ['3x5', '3x5', '#*1', 14, 7, 13, 4, null], '常量 / 行高 / 步进：像素字模 = w + gap；图集字形对字模字体为 null')
      // BMFont：.fnt 文本 → 度量 → 图集字体（neg font import 写进 fonts.yaml 的就是它；15-assets 走完整管线）
      const fnt = ['info face="x" size=10', 'common lineHeight=12 base=9', 'page id=0 file="p.png"', 'char id=65 x=1 y=2 width=3 height=4 xoffset=-1 yoffset=2 xadvance=5 page=0 chnl=0', 'char id=20013 x=10 y=0 width=10 height=10 xoffset=0 yoffset=1 xadvance=11 page=0 chnl=0', ''].join('\n')
      const bmf: BmFontFile = parseBmFont(fnt)
      t.eq([bmf.size, bmf.lineHeight, bmf.base, bmf.pages, bmf.glyphs['A'], bmf.glyphs['中']?.w], [10, 12, 9, ['p.png'], { x: 1, y: 2, w: 3, h: 4, xoff: -1, yoff: 2, xadv: 5 }, 10], 'parseBmFont：info / common / page / char（id = 码点）')
      const atlasFont: BitmapFont = bmFontToFont('x', bmf, 'xpage')
      const gA: AtlasGlyph | null = fontGlyph(atlasFont, 'A')
      t.eq(gA, { x: 1, y: 2, w: 3, h: 4, xoff: -1, yoff: 2, xadv: 5 }, 'fontGlyph：图集字形的度量（AtlasGlyph）')
      t.eq(fontAtlasRects(atlasFont), [{ key: 'xpage/A', x: 1, y: 2, w: 3, h: 4 }, { key: 'xpage/中', x: 10, y: 0, w: 10, h: 10 }], 'bmFontToFont → fontAtlasRects（TextureStore.fromAtlas 的矩形与键）')
      t.eq([fontTextSize(atlasFont, 'A中'), fontGlyph(atlasFont, '中')?.xadv, fontHasGlyph(atlasFont, '中'), fontHasGlyph(atlasFont, 'B')], [{ w: 16, h: 12, lines: 1 }, 11, true, false], '图集字体：尺寸按 xadv 求和、行高 = lineHeight、字形表里有没有')
      const fontsFile: FontFileData = w.data.get('fonts') as FontFileData
      t.eq([fontsFile.version, Object.keys(fontsFile.fonts)], [1, ['zh12']], 'data/fonts.yaml 的形态（FontFileData）')
      t.eq(w.get(findTagged(w, 'zhTitle'), Text)?.text, '渲染', '页面上的中文标题')
      t.truthy(String(w.get(findTagged(w, 'zhLabel'), Text)?.text).startsWith('精灵 '), '页面上的中文标签（内容随可见数变）')
    },
  }),
]
