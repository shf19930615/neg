import { FONT_3X5, FONT_GAP, FONT_HEIGHT, FONT_LINE_GAP, FONT_WIDTH, MISSING_GLYPH, Position, Text, Visual, activeCamera, bitmapTextPixels, bitmapTextSize, buildFrame, compareItems, cullRect, defineProbe, glyphRows, hasGlyph, rectContains, sortKey, type BitmapTextAlign, type BitmapTextSize, type FrameItem, type FrameStats, type ItemSpace, type Probe, type TextData, type World } from '@neg/engine'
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
      const expected = tt.field.cols * tt.field.rows + ghosts + tt.labels + HUD_TEXTS.length + 3 // 精灵 + 幽灵 + 标签 + HUD + hero + hero 标签 + 位图文字
      t.eq(stats.total, expected, `total = ${expected}（120 精灵 + ${ghosts} 个带 tint 的幽灵 + 10 标签 + 3 HUD + hero + hero 标签 + 位图文字）`)
      t.eq(stats.visible + stats.culled, stats.total, 'visible + culled = total')
      t.visibleAtLeast(20, '绘制预算：可见条目 ≥ 20（画面不空）')
      t.visibleBelow(stats.total, '绘制预算：剔除生效，可见 < 全部')
      t.eq(t.frameStats(), stats, 't.frameStats() 与直接 buildFrame 一致（视口来自 demo.viewSize）')
      t.eq(f.items.length, stats.visible, 'items.length = visible')
      t.eq(stats.screen, HUD_TEXTS.length, '3 个屏幕层 HUD 文字')
      t.eq(stats.texts, f.items.filter((i) => i.text !== undefined).length, 'texts = 可见条目里带 Text 的')
      t.gt(stats.texts, HUD_TEXTS.length + 1, `texts ${stats.texts} > HUD 3 + hero 标签（还有可见的场景标签）`)
      t.lt(stats.texts, tt.labels + HUD_TEXTS.length + 1, '场景标签有一部分被剔除，texts < 全部文字')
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
      const hudTexts = f.items.filter((i) => i.space === 'screen')
      t.eq(hudTexts.map((h) => h.z), [100, 100, 100], 'HUD 都在 z 100')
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
    },
  }),
]
