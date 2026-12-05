import { createPixels, makeSheet, setPixel, type AudioGen, type ImageGen, type ImageAssetSpec, type PixelBuffer } from '@neg/engine'

/**
 * 15-assets 的自定义资产生成器（neg assets gen 经 loadProject 读取；demo.ts 的 setup 也用它无头生成同样的像素）。
 * 角色延续的正典：一个角色 = 一个生成器 = 一张图集；给角色加动作 = 在同一脚本里追加帧，旧帧不动（keepFrames 门禁兜底）。
 */

const DEFAULT_PALETTE: Record<string, number> = { c: 0x7c3aed, C: 0x5b21b6, s: 0xfcd9a8, e: 0x1f2937, b: 0x374151 }
/** forge.yaml 的 params 名 → 字符画里的调色板字符（改颜色只动 yaml，不动脚本） */
const PARAM_CHARS: Record<string, string> = { cloak: 'c', cloakDark: 'C', skin: 's', eye: 'e', boots: 'b' }

/** 字符画 → 像素：'.' 透明，其它字符查调色板；行数 / 列数必须等于 spec 尺寸（画错直接抛错，不生成歪图） */
function draw(spec: ImageAssetSpec, rows: readonly string[], palette: Record<string, number>): PixelBuffer {
  const buf = createPixels(spec.w, spec.h)
  if (rows.length !== spec.h) throw new Error(`hero: ${rows.length} 行 ≠ h ${spec.h}`)
  rows.forEach((row, y) => {
    if (row.length !== spec.w) throw new Error(`hero: 第 ${y} 行 ${row.length} 列 ≠ w ${spec.w}`)
    for (let x = 0; x < row.length; x++) {
      const ch = row[x]!
      if (ch === '.') continue
      const color = palette[ch]
      if (color === undefined) throw new Error(`hero: 调色板没有字符 "${ch}"（第 ${y} 行第 ${x} 列）`)
      setPixel(buf, x, y, color)
    }
  })
  return buf
}

/** 整帧上下平移 n 像素（超出部分丢弃）：行走时的身体起伏（脚离地 1px 对 16px 的精灵是正常的） */
function shift(rows: readonly string[], n: number): string[] {
  if (n === 0) return [...rows]
  const blank = '.'.repeat(rows[0]!.length)
  return n > 0 ? [...Array.from({ length: n }, () => blank), ...rows.slice(0, rows.length - n)] : [...rows.slice(-n), ...Array.from({ length: -n }, () => blank)]
}

/** 站姿（兜帽 + 脸 + 斗篷 + 双腿） */
const BODY = [
  '.....cccccc.....',
  '....cccccccc....',
  '....ccsssscc....',
  '....csessesc....',
  '....ccsssscc....',
  '...cccccccccc...',
  '...cCccccccCc...',
  '...cCccccccCc...',
  '...cCccccccCc...',
  '....cccccccc....',
]
const LEGS = {
  stand: ['....Cc....cC....', '....Cc....cC....', '....bb....bb....', '...bbb....bbb...'],
  strideA: ['...Cc......cC...', '...Cc......cC...', '...bb......bb...', '..bbb......bbb..'],
  together: ['.....Cc..cC.....', '.....Cc..cC.....', '.....bb..bb.....', '....bbb..bbb....'],
  strideB: ['..Cc........cC..', '..Cc........cC..', '..bb........bb..', '.bbb........bbb.'],
}
const EMPTY = '.'.repeat(16)

/** hero：idle 2 帧（起伏 1px）+ walk 4 帧（腿交替 + 起伏）。5 色、每个相邻帧都不同 */
export const heroFrames = (spec: ImageAssetSpec): PixelBuffer[] => {
  const palette: Record<string, number> = { ...DEFAULT_PALETTE }
  for (const [k, v] of Object.entries(spec.params ?? {})) {
    const ch = PARAM_CHARS[k]
    if (ch && typeof v === 'number') palette[ch] = v
  }
  // 16 行 = 上留白 1 + 身体 10 + 腿 4 + 下留白 1；起伏时上下留白此消彼长
  const frame = (legs: string[], bob = 0): PixelBuffer => draw(spec, shift([EMPTY, ...BODY, ...legs, EMPTY], bob), palette)
  return [
    frame(LEGS.stand),
    frame(LEGS.stand, 1),
    frame(LEGS.strideA),
    frame(LEGS.together, -1),
    frame(LEGS.strideB),
    frame(LEGS.together, 1),
  ]
}

export const generators: Record<string, ImageGen> = {
  hero: ({ spec }) => makeSheet(heroFrames(spec)),
}

/** 本 demo 的音效全用内置配方（jump / pickup / explosion / bgm）；项目自定义音效生成器放这里 */
export const audioGenerators: Record<string, AudioGen> = {}
