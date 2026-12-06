import { createPixels, makeSheet, normalizeAudio, setPixel, synthMelody, type AudioGen, type ImageAssetSpec, type ImageGen, type PixelBuffer } from '@neg/engine'

/**
 * climb-peak 的自定义资产生成器（neg assets gen 经 loadProject 读取；demo.ts 的 setup 也用它无头生成同样的像素）。
 * 像素图 = 字符画 + 调色板（'.' 透明）；颜色改 yaml 的 params，不改脚本。随机只经 ctx.rng → 同 seed 同像素。
 * 一个角色 = 一个生成器 = 一张精灵表：给角色追加动作 = 在同一脚本里追加帧，旧帧不动（keepFrames 门禁兜底）。
 */

type Palette = Record<string, number>

/** 字符画 → 像素：行数 / 列数必须等于 spec 尺寸（画错直接抛错，不生成歪图） */
function draw(spec: { w: number; h: number }, rows: readonly string[], palette: Palette): PixelBuffer {
  const buf = createPixels(spec.w, spec.h)
  if (rows.length !== spec.h) throw new Error(`${rows.length} 行 ≠ h ${spec.h}`)
  rows.forEach((row, y) => {
    if (row.length !== spec.w) throw new Error(`第 ${y} 行 ${row.length} 列 ≠ w ${spec.w}`)
    for (let x = 0; x < row.length; x++) {
      const ch = row[x]!
      if (ch === '.') continue
      const color = palette[ch]
      if (color === undefined) throw new Error(`调色板没有字符 "${ch}"（第 ${y} 行第 ${x} 列）`)
      setPixel(buf, x, y, color)
    }
  })
  return buf
}

/** forge.yaml 的 params 名 → 调色板字符（改色只动 yaml） */
function paletteOf(spec: ImageAssetSpec, chars: Record<string, string>, base: Palette): Palette {
  const palette: Palette = { ...base }
  for (const [k, v] of Object.entries(spec.params ?? {})) {
    const ch = chars[k]
    if (ch && typeof v === 'number') palette[ch] = v
  }
  return palette
}

/** 整帧上下平移 n 像素（超出部分丢弃）：行走 / 呼吸的身体起伏 */
function shift(rows: readonly string[], n: number): string[] {
  if (n === 0) return [...rows]
  const blank = '.'.repeat(rows[0]!.length)
  return n > 0 ? [...Array.from({ length: n }, () => blank), ...rows.slice(0, rows.length - n)] : [...rows.slice(-n), ...Array.from({ length: -n }, () => blank)]
}

// ── hero：16×24 的登山者（红帽 / 蓝夹克 / 橙背包）────────────────────────────
const HERO_CHARS = { hat: 'H', hatDark: 'h', skin: 's', eye: 'e', jacket: 'j', jacketDark: 'J', pack: 'p', packDark: 'P', boots: 'b' }
const HERO_PALETTE: Palette = { H: 0xdc2626, h: 0x991b1b, s: 0xfcd9a8, e: 0x1f2937, j: 0x2563eb, J: 0x1e40af, p: 0xd97706, P: 0xb45309, b: 0x374151 }
const HEAD = [
  '.....hhhhhh.....',
  '....hHHHHHHh....',
  '....HHHHHHHH....',
  '....hhhhhhhh....',
  '....sssssssss...',
  '....ssesssess...',
  '....sssssssss...',
  '.....ssssss.....',
]
const TORSO = [
  '...Ppjjjjjjj....',
  '..PpPjjjjjjjj...',
  '..PpPjjjjjjjss..',
  '..PpPjjjjjjjjj..',
  '...PpJjjjjjjj...',
  '....JjjjjjjJj...',
  '....JJJJJJJJ....',
  '.....Jj..jJ.....',
]
const LEGS = {
  stand: ['.....Jj..jJ.....', '.....Jj..jJ.....', '....bb....bb....', '....bb....bb....', '...bbb....bbb...'],
  strideA: ['.....Jj..jJ.....', '....Jj....jJ....', '...bb......bb...', '..bbb......bbb..', '................'],
  strideB: ['......Jj.jJ.....', '......Jj.jJ.....', '......bbbb......', '.....bbbbbb.....', '................'],
}
/** 跳跃：手臂上举、双腿收起 */
const JUMP = [
  '................',
  '.....hhhhhh...s.',
  '....hHHHHHHh..s.',
  '....HHHHHHHH.jj.',
  '....hhhhhhhhjj..',
  '....ssssssssjj..',
  '....ssesssess...',
  '....sssssssss...',
  '.....ssssss.....',
  '...Ppjjjjjjj....',
  '..PpPjjjjjjjj...',
  '..PpPjjjjjjjj...',
  '..PpPjjjjjjjj...',
  '...PpJjjjjjjj...',
  '....JjjjjjjJJ...',
  '....JJJJJJJJ....',
  '....Jj....jJ....',
  '...bbJ....Jbb...',
  '...bbb....bbb...',
  '................',
  '................',
  '................',
  '................',
  '................',
]
/** 下落：双臂张开、双腿分开 */
const FALL = [
  '................',
  '.....hhhhhh.....',
  '....hHHHHHHh....',
  '....HHHHHHHH....',
  '....hhhhhhhh....',
  '....sssssssss...',
  '....ssesssess...',
  '....sssssssss...',
  '.....ssssss.....',
  '..ssPpjjjjjjjss.',
  '..jjPpPjjjjjjjj.',
  '..jjPpPjjjjjjjj.',
  '...jPpJjjjjjjj..',
  '....JjjjjjjJj...',
  '....JJJJJJJJ....',
  '....Jj....jJ....',
  '...Jj......jJ...',
  '...bb......bb...',
  '..bbb......bbb..',
  '................',
  '................',
  '................',
  '................',
  '................',
]
const EMPTY16 = '.'.repeat(16)

const heroFrames = (spec: ImageAssetSpec): PixelBuffer[] => {
  const palette = paletteOf(spec, HERO_CHARS, HERO_PALETTE)
  const frame = (legs: string[], bob = 0) => draw(spec, shift([EMPTY16, ...HEAD, ...TORSO, ...legs, EMPTY16, EMPTY16], bob), palette)
  return [frame(LEGS.stand), frame(LEGS.stand, 1), frame(LEGS.strideA), frame(LEGS.stand, -1), frame(LEGS.strideB), frame(LEGS.stand, 1), draw(spec, JUMP, palette), draw(spec, FALL, palette)]
}

// ── enemy：16×12 的紫甲虫（walk 2 帧 + 被踩扁）────────────────────────────────
const ENEMY_PALETTE: Palette = { W: 0xc4b5fd, w: 0x7c3aed, D: 0x5b21b6, E: 0xffffff, e: 0x1f2937, f: 0x3b0764 }
const ENEMY_BODY = [
  '................',
  '....W..W..W.....',
  '...WWWwWWWwWW...',
  '..wwwwwwwwwwww..',
  '..wEwwwwwwwwEw..',
  '..wewwwwwwwwew..',
  '..DwwwwwwwwwwD..',
  '..DDDDDDDDDDDD..',
  '...DDDDDDDDDD...',
]
const enemyFrames = (spec: ImageAssetSpec): PixelBuffer[] => [
  draw(spec, [...ENEMY_BODY, '..ff..ff..ff.ff.', '..ff..ff..ff.ff.', '................'], ENEMY_PALETTE),
  draw(spec, [...ENEMY_BODY, '.ff..ff..ff..ff.', '.ff..ff..ff..ff.', '................'], ENEMY_PALETTE),
  draw(spec, [
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '..WWWWWWWWWWWW..',
    '.wwwwwwwwwwwwww.',
    '.wEwwwwwwwwwwEw.',
    '.DDDDDDDDDDDDDD.',
    '.ff.ff..ff..ff..',
    '................',
  ], ENEMY_PALETTE),
]

// ── coin：12×12 金币 4 帧（横向压扁 = 旋转）────────────────────────────────────
const coinFrames = (spec: ImageAssetSpec): PixelBuffer[] => {
  const scales = [1, 0.7, 0.25, 0.7]
  return scales.map((sx, f) => {
    const buf = createPixels(spec.w, spec.h)
    const cx = (spec.w - 1) / 2
    const cy = (spec.h - 1) / 2
    for (let y = 0; y < spec.h; y++) {
      for (let x = 0; x < spec.w; x++) {
        const dx = (x - cx) / sx
        const dy = y - cy
        const r = Math.hypot(dx, dy)
        if (r > 5.5) continue
        let color = 0xfbbf24
        if (r <= 4.2) color = 0xfde68a
        if (r > 4.2 && r <= 4.8) color = 0xb45309
        // 币面刻线（竖条）与高光：第 1 / 3 帧高光左右对调，帧帧有别
        if (r <= 3 && Math.abs(dx) <= 0.6) color = 0xb45309
        if (r <= 3.6 && (f === 3 ? dx > 2.4 : dx < -2.4)) color = 0xfff7d6
        setPixel(buf, x, y, color)
      }
    }
    return buf
  })
}

// ── flag：16×32 终点旗（杆 + 底座 + 飘动的旗面 2 帧）────────────────────────────
const flagFrames = (spec: ImageAssetSpec): PixelBuffer[] =>
  [0, 1].map((phase) => {
    const buf = createPixels(spec.w, spec.h)
    for (let y = 2; y < spec.h; y++) {
      setPixel(buf, 2, y, 0x94a3b8)
      setPixel(buf, 3, y, 0x64748b)
    }
    for (let y = spec.h - 3; y < spec.h; y++) for (let x = 0; x < 7; x++) setPixel(buf, x, y, x < 6 ? 0x475569 : 0x334155)
    for (let y = 3; y <= 11; y++) {
      const width = 9 + Math.round(2.2 * Math.sin((y + phase * 2) * 1.1))
      for (let x = 4; x < 4 + width; x++) {
        if (x >= spec.w) continue
        const edge = x >= 4 + width - 1
        const color = edge ? 0x991b1b : (y + phase) % 3 === 0 ? 0xef4444 : 0xdc2626
        setPixel(buf, x, y, color)
      }
    }
    setPixel(buf, 2, 1, 0xfde68a)
    setPixel(buf, 3, 1, 0xfde68a)
    return buf
  })

// ── deco：16×16 六种装饰 ────────────────────────────────────────────────────
const DECO_PALETTE: Palette = { W: 0xf1f5f9, S: 0xcbd5e1, G: 0x16a34a, g: 0x15803d, L: 0x4ade80, P: 0xf472b6, Y: 0xfde68a, R: 0x94a3b8, r: 0x64748b, T: 0xb45309, t: 0x78350f, k: 0x92400e }
const CLOUD = [
  '................',
  '................',
  '................',
  '.....WWWW.......',
  '...WWWWWWWW.....',
  '..WWWWWWWWWWW...',
  '.WWWWWWWWWWWWW..',
  '.WWWWWWWWWWWWWW.',
  '.WSWWWWWWWWWWS..',
  '..SSSSSSSSSSS...',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
]
const BUSH = [
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '.....GGGG.......',
  '...GGGGGGGGG....',
  '..GGLGGGGGGGG...',
  '.GGGGGGGGGGGGG..',
  '.GGGGGGgGGGGGG..',
  '..GGgGGGGGgGG...',
  '...ggggggggg....',
  '................',
  '................',
  '................',
]
const FLOWER = [
  '................',
  '................',
  '................',
  '................',
  '......PP........',
  '.....PPPP.......',
  '.....PYYP.......',
  '.....PPPP.......',
  '......PP........',
  '.......g........',
  '.......g........',
  '.....L.g........',
  '......LLg.......',
  '.......g........',
  '................',
  '................',
]
const TUFT = [
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '...L...L...L....',
  '...L..LL..L.....',
  '..LL..LL..LL....',
  '..GL..GL..GL....',
  '..GGGGGGGGGG....',
  '................',
  '................',
]
const ROCK = [
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '.....RRRR.......',
  '....RRRRRR......',
  '...RRRRRRRR.....',
  '...RRRRRRRRR....',
  '..RRRRRRRRRRR...',
  '..rrrrrrrrrrr...',
  '................',
  '................',
]
const SIGN = [
  '................',
  '................',
  '................',
  '................',
  '..TTTTTTTTTTT...',
  '..TTTTkkTTTTTT..',
  '..TTTTkkTTTTTT..',
  '..TTkkkkkkkkkk..',
  '..TTTTkkTTTTTT..',
  '..TTTTkkTTTTTT..',
  '..tttttttttttt..',
  '.......kk.......',
  '.......kk.......',
  '.......kk.......',
  '................',
  '................',
]
const decoFrames = (spec: ImageAssetSpec): PixelBuffer[] => [CLOUD, BUSH, FLOWER, TUFT, ROCK, SIGN].map((rows) => draw(spec, rows, DECO_PALETTE))

// ── mountain：96×40 远山剪影（双峰 + 雪顶；脊线带少量 rng 抖动）──────────────
const mountain: ImageGen = ({ spec, rng }) => {
  const buf = createPixels(spec.w, spec.h)
  const w = spec.w
  const h = spec.h
  const peaks = [
    { x: Math.round(w * 0.3), top: Math.round(h * 0.08), half: Math.round(w * 0.3) },
    { x: Math.round(w * 0.72), top: Math.round(h * 0.22), half: Math.round(w * 0.26) },
  ]
  const snowline = Math.round(h * 0.36)
  for (let x = 0; x < w; x++) {
    let ridge = h
    for (const p of peaks) ridge = Math.min(ridge, p.top + Math.round((Math.abs(x - p.x) / p.half) * (h - p.top)))
    ridge += rng.int(-1, 1)
    ridge = Math.max(Math.round(h * 0.05), Math.min(h - 1, ridge))
    for (let y = ridge; y < h; y++) {
      let color = 0x1e293b
      // 向阳面（每座峰的左半侧）略亮；雪线以上雪顶
      const sun = peaks.some((p) => x < p.x && x > p.x - p.half)
      if (sun && y < h * 0.9) color = 0x334155
      if (y < snowline) color = sun ? 0xe2e8f0 : 0xcbd5e1
      setPixel(buf, x, y, color)
    }
  }
  return buf
}

// ── heart：8×8 HUD 命图标 ────────────────────────────────────────────────────
const heart: ImageGen = ({ spec }) =>
  draw(spec, ['.RR..RR.', 'RlRRRRRR', 'RRRRRRRR', 'RRRRRRRR', '.RRRRRR.', '..RRRR..', '...RR...', '........'], { R: 0xef4444, l: 0xfca5a5 })

// ── terrain：16×16 地形瓦片 5 帧（草顶 / 泥土 / 石头 / 雪顶 / 木板）──────────────
// 不用 render-pixi 的 TileLayer（一个 Graphics 画 ~500 个可见矩形：SwiftShader 下每帧 50–66 ms，见 FRICTION.md）：
// 每个实心格一个共享纹理的精灵（602 格 → 16.7 ms）。gen-level 的 gid 1–5 = 这里的帧号 0–4
const TERRAIN = { h: 0x86efac, g: 0x4ade80, G: 0x16a34a, d: 0x92400e, D: 0x78350f, l: 0xa16207, s: 0x64748b, S: 0x475569, L: 0x94a3b8, b: 0xffffff, w: 0xf1f5f9, W: 0xe2e8f0, p: 0xb45309, q: 0xd97706 } as const

const terrain: ImageGen = ({ spec, rng }) => {
  const { w, h } = spec
  const paint = (colorAt: (x: number, y: number) => number): PixelBuffer => {
    const buf = createPixels(w, h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) setPixel(buf, x, y, colorAt(x, y))
    return buf
  }
  /** 底色 + 12% 暗斑 + 6% 亮斑（随机只经 rng → 同 seed 同像素） */
  const speckled = (base: number, dark: number, light: number): number => (rng.chance(0.12) ? dark : rng.chance(0.06) ? light : base)
  /** 草皮 / 雪层的波浪形下缘：深度 3–5 px */
  const crust = (x: number): number => 4 + Math.round(Math.sin(x * 0.9) + Math.sin(x * 0.37 + 1.3))
  const grain = [4, 9, 13]
  return makeSheet([
    paint((x, y) => (y === 0 ? TERRAIN.h : y < crust(x) ? (rng.chance(0.15) ? TERRAIN.G : TERRAIN.g) : speckled(TERRAIN.d, TERRAIN.D, TERRAIN.l))),
    paint(() => speckled(TERRAIN.d, TERRAIN.D, TERRAIN.l)),
    paint(() => speckled(TERRAIN.s, TERRAIN.S, TERRAIN.L)),
    paint((x, y) => (y < crust(x) ? (y === 0 ? TERRAIN.b : rng.chance(0.2) ? TERRAIN.W : TERRAIN.w) : speckled(TERRAIN.s, TERRAIN.S, TERRAIN.L))),
    paint((x, y) => (y === 0 ? TERRAIN.q : y === h - 1 || (grain.includes(y) && x % 5 !== 2) ? TERRAIN.d : y % 5 === 1 && x % 4 === 0 ? TERRAIN.q : TERRAIN.p)),
  ])
}

export const generators: Record<string, ImageGen> = {
  hero: ({ spec }) => makeSheet(heroFrames(spec)),
  enemy: ({ spec }) => makeSheet(enemyFrames(spec)),
  coin: ({ spec }) => makeSheet(coinFrames(spec)),
  flag: ({ spec }) => makeSheet(flagFrames(spec)),
  deco: ({ spec }) => makeSheet(decoFrames(spec)),
  mountain,
  heart,
  terrain,
}

// ── 自定义音效（单声道 Float32Array，长度 = seconds × sampleRate）────────────
const note = (freq: number, seconds: number, kind: 'sine' | 'square' | 'saw' | 'triangle', volume: number, decay = 0, slideTo?: number) => ({ freq, seconds, kind, volume, decay, slideTo })

export const audioGenerators: Record<string, AudioGen> = {
  /** 踩扁：方波 500→120 Hz，短促 */
  stomp: ({ spec, sampleRate }) => synthMelody([note(500, spec.seconds, 'square', 0.6, 8, 120)], { sampleRate }),
  /** 死亡：两段下滑的锯齿 jingle */
  die: ({ spec, sampleRate }) => {
    const half = spec.seconds / 2
    return normalizeAudio(synthMelody([note(330, half, 'saw', 0.6, 3, 160), note(220, half, 'saw', 0.6, 3, 55)], { sampleRate, release: 0.08 }), 0.85)
  },
  /** 过关：C E G C 上行号角（方波），末音拉长 */
  win: ({ spec, sampleRate }) => {
    const beat = spec.seconds / 6
    const notes = [523.25, 659.25, 783.99, 1046.5]
    const seq = notes.map((freq, i) => note(freq, i === notes.length - 1 ? beat * 3 : beat, 'square', 0.5, i === notes.length - 1 ? 2 : 4))
    return normalizeAudio(synthMelody(seq, { sampleRate, release: 0.06 }), 0.6) // 方波波峰因数低：归一到 0.6 才落进 sfx 的 rmsDb ≤ −6
  },
}
