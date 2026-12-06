import {
  createPixels, filterLowpass, normalizeAudio, setPixel, synthMelody,
  type AudioGen, type ImageGen, type ImageAssetSpec, type PixelBuffer,
} from '@neg/engine'

/**
 * Swarm Arena 的资产生成器（neg assets gen 经 loadProject 读取；demo.ts 的 setup 也用它无头生成同样的像素）。
 * 只能经 ctx.rng 取随机 → 同 seed 同像素。颜色来自 forge.yaml 的 params（改色只动 yaml）。
 * 玩家飞船是灰阶图 + view 里的 tint：受伤闪白只需换 tint（playerFlash），不用第二张图。
 */

const color = (spec: ImageAssetSpec, key: string, fallback: number): number => {
  const v = spec.params?.[key]
  return typeof v === 'number' ? v : fallback
}

// ── 画图小工具（都是确定性的纯函数）────────────────────────────────────────────

function fillCircle(buf: PixelBuffer, cx: number, cy: number, r: number, color: number): void {
  const r2 = r * r
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if (x < 0 || y < 0 || x >= buf.w || y >= buf.h) continue
      const dx = x + 0.5 - cx
      const dy = y + 0.5 - cy
      if (dx * dx + dy * dy <= r2) setPixel(buf, x, y, color)
    }
  }
}

function ring(buf: PixelBuffer, cx: number, cy: number, r0: number, r1: number, color: number): void {
  for (let y = 0; y < buf.h; y++) {
    for (let x = 0; x < buf.w; x++) {
      const dx = x + 0.5 - cx
      const dy = y + 0.5 - cy
      const d2 = dx * dx + dy * dy
      if (d2 >= r0 * r0 && d2 < r1 * r1) setPixel(buf, x, y, color)
    }
  }
}

/** 从 (x0,y0) 到 (x1,y1) 的 1px 线（步进 0.4 px 取整，短腿足够） */
function line(buf: PixelBuffer, x0: number, y0: number, x1: number, y1: number, color: number): void {
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 0.4))
  for (let i = 0; i <= n; i++) {
    const t = i / n
    setPixel(buf, Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t), color)
  }
}

/** 凸多边形填充（像素中心在多边形内） */
function fillPoly(buf: PixelBuffer, pts: ReadonlyArray<readonly [number, number]>, color: number): void {
  const inside = (px: number, py: number): boolean => {
    let hit = false
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i]!
      const [xj, yj] = pts[j]!
      if (yi! > py !== yj! > py && px < ((xj! - xi!) * (py - yi!)) / (yj! - yi!) + xi!) hit = !hit
    }
    return hit
  }
  for (let y = 0; y < buf.h; y++) for (let x = 0; x < buf.w; x++) if (inside(x + 0.5, y + 0.5)) setPixel(buf, x, y, color)
}

/** 给当前不透明像素加 1px 描边（只画到透明像素上，不吞细节） */
function outline(buf: PixelBuffer, color: number): void {
  const src = new Uint8ClampedArray(buf.data)
  const alphaAt = (x: number, y: number): number => (x < 0 || y < 0 || x >= buf.w || y >= buf.h ? 0 : src[(y * buf.w + x) * 4 + 3]!)
  for (let y = 0; y < buf.h; y++) {
    for (let x = 0; x < buf.w; x++) {
      if (alphaAt(x, y) > 0) continue
      if (alphaAt(x - 1, y) > 0 || alphaAt(x + 1, y) > 0 || alphaAt(x, y - 1) > 0 || alphaAt(x, y + 1) > 0) setPixel(buf, x, y, color)
    }
  }
}

function rect(buf: PixelBuffer, x0: number, y0: number, w: number, h: number, color: number): void {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) setPixel(buf, x, y, color)
}

// ── 图像 ──────────────────────────────────────────────────────────────────────

/** 玩家飞船：朝 +x 的箭形（灰阶，view 用 tint 上色）；驾驶舱白、尾部引擎口 */
const player: ImageGen = ({ spec }) => {
  const buf = createPixels(spec.w, spec.h)
  const hull = color(spec, 'hull', 0xd1d5db)
  const dark = color(spec, 'dark', 0x6b7280)
  const white = color(spec, 'white', 0xffffff)
  const engine = color(spec, 'engine', 0x9ca3af)
  const s = spec.w / 18
  const p = (x: number, y: number): [number, number] => [x * s, y * s]
  fillPoly(buf, [p(16.5, 9), p(9, 4.5), p(2, 2), p(4.5, 9), p(2, 16), p(9, 13.5)], hull)
  fillPoly(buf, [p(10.5, 7.5), p(14.5, 9), p(10.5, 10.5)], white)
  rect(buf, Math.round(2 * s), Math.round(8 * s), Math.max(1, Math.round(2 * s)), Math.max(1, Math.round(2 * s)), engine)
  outline(buf, dark)
  return buf
}

/** 虫型敌人：圆身 + 深色甲壳环 + 两侧眼点 + 放射状腿；params: body / shell / eye / legs / radius */
const bug: ImageGen = ({ spec }) => {
  const buf = createPixels(spec.w, spec.h)
  const body = color(spec, 'body', 0xf472b6)
  const shell = color(spec, 'shell', 0x831843)
  const eye = color(spec, 'eye', 0xffffff)
  const legs = color(spec, 'legs', 6)
  const r = color(spec, 'radius', Math.floor(spec.w / 2) - 2)
  const cx = spec.w / 2
  const cy = spec.h / 2
  for (let i = 0; i < legs; i++) {
    const a = (i / legs) * Math.PI * 2 + Math.PI / legs
    const x0 = cx + Math.cos(a) * (r - 0.5)
    const y0 = cy + Math.sin(a) * (r - 0.5)
    line(buf, x0, y0, x0 + Math.cos(a) * 2.5, y0 + Math.sin(a) * 2.5, shell)
  }
  fillCircle(buf, cx, cy, r, body)
  ring(buf, cx, cy, r - 1.2, r, shell)
  // 甲壳纹：一条从左到右的深色带 + 高光
  for (let x = 2; x < spec.w - 2; x++) {
    const y = Math.round(cy - Math.sin((x / spec.w) * Math.PI) * (r - 2))
    setPixel(buf, x, y, shell)
  }
  fillCircle(buf, cx + r * 0.45, cy - r * 0.35, 1.1, eye)
  fillCircle(buf, cx + r * 0.45, cy + r * 0.35, 1.1, eye)
  return buf
}

/** 飞镖敌人：朝 +x 的箭头（逻辑层按航向旋转） */
const dart: ImageGen = ({ spec }) => {
  const buf = createPixels(spec.w, spec.h)
  const body = color(spec, 'body', 0xa78bfa)
  const dark = color(spec, 'dark', 0x4c1d95)
  const white = color(spec, 'white', 0xffffff)
  const h = spec.h
  fillPoly(buf, [[spec.w - 0.5, h / 2], [0.5, 0.5], [spec.w * 0.3, h / 2], [0.5, h - 0.5]], body)
  fillPoly(buf, [[spec.w * 0.85, h / 2], [spec.w * 0.4, h / 2 - 1], [spec.w * 0.4, h / 2 + 1]], white)
  outline(buf, dark)
  return buf
}

/** 子弹：胶囊（亮黄芯 + 橙边），朝 +x */
const bullet: ImageGen = ({ spec }) => {
  const buf = createPixels(spec.w, spec.h)
  const core = color(spec, 'core', 0xfff7bf)
  const edge = color(spec, 'edge', 0xf59e0b)
  const cy = spec.h / 2
  for (let y = 0; y < spec.h; y++) {
    for (let x = 0; x < spec.w; x++) {
      const px = x + 0.5
      const py = y + 0.5
      const qx = Math.max(spec.h / 2, Math.min(spec.w - spec.h / 2, px))
      const d = Math.hypot(px - qx, py - cy)
      if (d < spec.h / 2 - 1.6) setPixel(buf, x, y, core)
      else if (d < spec.h / 2 - 0.4) setPixel(buf, x, y, edge)
    }
  }
  return buf
}

/** 道具：深色圆角底 + 彩色符号；params.kind: heal（十字）/ spread（三点扇）/ rapid（双箭头） */
const pickup: ImageGen = ({ spec }) => {
  const buf = createPixels(spec.w, spec.h)
  const kind = String(spec.params?.['kind'] ?? 'heal')
  const ink = color(spec, 'ink', 0x34d399)
  const bg = color(spec, 'bg', 0x0b1020)
  const n = spec.w
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = x + 0.5 - n / 2
      const dy = y + 0.5 - n / 2
      const d = Math.hypot(dx, dy)
      if (d < n / 2 - 1.5) setPixel(buf, x, y, bg)
      else if (d < n / 2 - 0.5) setPixel(buf, x, y, ink)
    }
  }
  const c = Math.floor(n / 2)
  const px = (x: number, y: number): void => setPixel(buf, x, y, ink)
  if (kind === 'heal') {
    // 十字：4 px 臂 + 中心（全部落在暗底圆内）
    rect(buf, c - 2, c - 1, 4, 2, ink)
    rect(buf, c - 1, c - 2, 2, 4, ink)
  } else if (kind === 'spread') {
    // 三向散射：三个 2×2 点组成扇形
    for (const [x, y] of [[c - 3, c + 1], [c - 1, c - 3], [c + 1, c + 1]]) rect(buf, x!, y!, 2, 2, ink)
  } else {
    // 连发：两个 5 px 的 ">"
    for (const off of [0, 3]) {
      px(c - 3 + off, c - 2)
      px(c - 2 + off, c - 1)
      px(c - 1 + off, c)
      px(c - 2 + off, c + 1)
      px(c - 3 + off, c + 2)
    }
  }
  return buf
}

/** 场地地板：铺满的暗色方格 + 随机斑点（铺满型：budget alphaMin 0） */
const floor: ImageGen = ({ spec, rng }) => {
  const buf = createPixels(spec.w, spec.h, color(spec, 'base', 0x0f1623))
  const grid = color(spec, 'grid', 0x1b2638)
  const bevel = color(spec, 'bevel', 0x141d2c)
  const speck = color(spec, 'speck', 0x223047)
  const tile = color(spec, 'tile', 24)
  for (let y = 0; y < spec.h; y++) {
    for (let x = 0; x < spec.w; x++) {
      if (x % tile === 0 || y % tile === 0) setPixel(buf, x, y, grid)
      else if (x % tile === 1 || y % tile === 1) setPixel(buf, x, y, bevel)
      else if (rng.chance(0.035)) setPixel(buf, x, y, speck)
    }
  }
  return buf
}

export const generators: Record<string, ImageGen> = { player, bug, dart, bullet, pickup, floor }

// ── 音频 ──────────────────────────────────────────────────────────────────────

/** 射击：方波短促下滑（每 8 tick 一次，要短） */
const shoot: AudioGen = ({ spec, sampleRate }) =>
  synthMelody([{ freq: 880, slideTo: 440, seconds: spec.seconds, kind: 'square', volume: 0.35, decay: 6 }], { sampleRate, attack: 0.002, release: 0.02 })

/** 命中未死：噪声点击 */
const hit: AudioGen = ({ spec, sampleRate, rng }) =>
  normalizeAudio(filterLowpass(synthMelody([{ freq: 0, seconds: spec.seconds, kind: 'noise', volume: 1, decay: 12 }], { sampleRate, attack: 0.001, release: spec.seconds * 0.5 }, rng), 0.6), 0.7)

/** 死亡：三音下行（G4 → Eb4 → C4），每音 1/3 */
const gameover: AudioGen = ({ spec, sampleRate }) => {
  const s = spec.seconds / 3
  return synthMelody(
    [
      { freq: 392, seconds: s, kind: 'saw', volume: 0.45, decay: 2 },
      { freq: 311.1, seconds: s, kind: 'saw', volume: 0.45, decay: 2 },
      { freq: 196, seconds: s, kind: 'saw', volume: 0.5, decay: 3 },
    ],
    { sampleRate, release: 0.08 },
  )
}

export const audioGenerators: Record<string, AudioGen> = { shoot, hit, gameover }
