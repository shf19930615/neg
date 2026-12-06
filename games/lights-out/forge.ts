import { createPixels, setPixel, synthMelody, type AudioGen, type ImageGen, type ImageAssetSpec, type PixelBuffer } from '@neg/engine'

/**
 * lights-out 的自定义资产生成器（neg assets gen 经 loadProject 读取；demo.ts 的 setup 也用它无头生成同样的像素 / 样本）。
 * 图像：灯泡（亮 / 灭共用一张 16×16 字符画，按 spec.w / 16 整数放大；颜色由 forge.yaml 的 params 决定）、五角星（多边形填充）。
 * 音频：翻灯 / 撤销 / 过关三条音效用 L0 的 synthMelody 合成；BGM 用内置 bgm 配方。
 * 全部确定性：没有 Math.random，颜色只来自 params。
 */

/** forge.yaml 的 params 名 → 字符画里的调色板字符（改色只动 yaml，不动脚本） */
const BULB_CHARS: Record<string, string> = { glass: 'Y', highlight: 'W', glow: 'g', metal: 'B', metalDark: 's', tip: 'b' }

const ART = 16

/** 16×16 灯泡：圆玻璃 + 高光 + 灯头螺纹 + 尖端；'.' 透明 */
const BULB = [
  '................',
  '................',
  '.....ggggg......',
  '....gYYYYYg.....',
  '...gYYYYYYYg....',
  '...gYYWWYYYg....',
  '...gYWYYYYYg....',
  '...gYYYYYYYg....',
  '....gYYYYYg.....',
  '.....gYYYg......',
  '......YYY.......',
  '.....bBBBb......',
  '.....BsBsB......',
  '.....bBBBb......',
  '......bbb.......',
  '................',
]

/** 字符画 → 像素：每个字符占 k×k 像素（k = spec.w / 16，整数），页面上放大后仍然锐利；行数 / 列数画错直接抛错 */
function draw(spec: ImageAssetSpec, rows: readonly string[], palette: Record<string, number>): { buf: PixelBuffer; k: number } {
  const k = spec.w / ART
  if (!Number.isInteger(k) || spec.h !== spec.w) throw new Error(`bulb: spec ${spec.w}x${spec.h} 必须是 ${ART} 的整数倍的正方形`)
  const buf = createPixels(spec.w, spec.h)
  if (rows.length !== ART) throw new Error(`bulb: ${rows.length} 行 ≠ ${ART}`)
  rows.forEach((row, y) => {
    if (row.length !== ART) throw new Error(`bulb: 第 ${y} 行 ${row.length} 列 ≠ ${ART}`)
    for (let x = 0; x < row.length; x++) {
      const ch = row[x]!
      if (ch === '.') continue
      const color = palette[ch]
      if (color === undefined) throw new Error(`bulb: 调色板没有字符 "${ch}"`)
      for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) setPixel(buf, x * k + dx, y * k + dy, color)
    }
  })
  return { buf, k }
}

/** 灯泡：亮的时候给玻璃外沿加一圈半透明光晕（alpha < 128，探针视为透明；页面上是柔光） */
const bulb: ImageGen = ({ spec }) => {
  const palette: Record<string, number> = {}
  for (const [k, v] of Object.entries(spec.params ?? {})) {
    const ch = BULB_CHARS[k]
    if (ch && typeof v === 'number') palette[ch] = v
  }
  const lit = spec.params?.['lit'] === true
  const { buf, k } = draw(spec, BULB, palette)
  if (lit) {
    // 光晕在字符画网格上算（透明且挨着玻璃边 g 的格子），再按 k 放大
    const halo: Array<[number, number]> = []
    for (let y = 0; y < ART; y++) {
      for (let x = 0; x < ART; x++) {
        if (BULB[y]![x] !== '.') continue
        let near = false
        for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx !== 0 || dy !== 0) && BULB[y + dy]?.[x + dx] === 'g') near = true
        if (near) halo.push([x, y])
      }
    }
    for (const [x, y] of halo) for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) setPixel(buf, x * k + dx, y * k + dy, palette['g'] ?? 0xfbbf24, 96)
  }
  return buf
}

/** 五角星：外接圆 R / 内接圆 r 的 10 个顶点 → 奇偶填充；下半用 shade，边缘一圈用 edge */
function insideStar(px: number, py: number, cx: number, cy: number, R: number, r: number): boolean {
  const verts: Array<[number, number]> = []
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 5
    const rad = k % 2 === 0 ? R : r
    verts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad])
  }
  let inside = false
  for (let i = 0, j = 9; i < 10; j = i++) {
    const [xi, yi] = verts[i]!
    const [xj, yj] = verts[j]!
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

const star: ImageGen = ({ spec }) => {
  const p = spec.params ?? {}
  const fill = typeof p['fill'] === 'number' ? p['fill'] : 0xfbbf24
  const shade = typeof p['shade'] === 'number' ? p['shade'] : 0xd97706
  const edge = typeof p['edge'] === 'number' ? p['edge'] : 0x78350f
  const cx = (spec.w - 1) / 2
  const cy = (spec.h - 1) / 2 + 0.5
  const R = Math.min(spec.w, spec.h) / 2 - 0.8
  const r = R * 0.42
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < spec.w && y < spec.h && insideStar(x, y, cx, cy, R, r)
  const buf = createPixels(spec.w, spec.h)
  for (let y = 0; y < spec.h; y++) {
    for (let x = 0; x < spec.w; x++) {
      if (!inside(x, y)) continue
      const rim = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1)
      setPixel(buf, x, y, rim ? edge : y > cy ? shade : fill)
    }
  }
  return buf
}

export const generators: Record<string, ImageGen> = { bulb, star }

/** 翻灯：三角波 660 → 990 Hz 上滑，短促清脆 */
const flip: AudioGen = ({ spec, sampleRate }) => synthMelody([{ freq: 660, slideTo: 990, seconds: spec.seconds, kind: 'triangle', volume: 0.8, decay: 4 }], { sampleRate, attack: 0.002, release: 0.02 })

/** 撤销：方波 520 → 260 Hz 下滑（与翻灯方向相反，一听就是"退回去"） */
const undo: AudioGen = ({ spec, sampleRate }) => synthMelody([{ freq: 520, slideTo: 260, seconds: spec.seconds, kind: 'square', volume: 0.5, decay: 5 }], { sampleRate, attack: 0.002, release: 0.02 })

/** 过关：C5-E5-G5-C6 四音琶音（每音 seconds / 4） */
const win: AudioGen = ({ spec, sampleRate }) => {
  const each = spec.seconds / 4
  return synthMelody([523.25, 659.25, 783.99, 1046.5].map((freq) => ({ freq, seconds: each, kind: 'triangle' as const, volume: 0.85, decay: 2 })), { sampleRate })
}

export const audioGenerators: Record<string, AudioGen> = { flip, undo, win }
