import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

/**
 * lights-out 的数据契约（浏览器 vite 插件与无头 loadProject 共用同一份）。
 * 关卡的"可解性"在这里就被证伪：从 start 出发按 solution 点完必须全灭，par = 解长度。
 */

const PosInt = z.number().int().positive()
const NonNegInt = z.number().int().nonnegative()
const Key = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/)
const Rect = z.object({ x: z.number(), y: z.number(), w: PosInt, h: PosInt })

export const Tuning = z.object({
  view: z.object({ w: PosInt, h: PosInt }),
  /** 棋盘区域：格子边长 = min(maxCell, 区域里能放下的最大整数) */
  grid: z.object({ x: z.number(), y: z.number(), w: PosInt, h: PosInt, gap: NonNegInt, maxCell: PosInt }),
  ui: z.object({
    panel: Rect,
    /** 关卡按钮网格：左上角 + 尺寸 + 列数 + 间距 */
    levels: z.object({ x: z.number(), y: z.number(), w: PosInt, h: PosInt, cols: PosInt, gapX: NonNegInt, gapY: NonNegInt }),
    undo: Rect,
    reset: Rect,
    sound: Rect,
    /** 评价星的位置（屏幕坐标，精灵中心） */
    stars: z.object({ y: z.number(), xs: z.array(z.number()).length(3) }),
    /** 按钮按下后的高亮时长（tick）—— 一帧之内 down+up 的快速点击收不到 up 事件，靠它复位 */
    flashTicks: PosInt,
  }),
  /** 星级：步数 ≤ par → 3 星；≤ par × twoMult → 2 星；否则 1 星 */
  stars: z.object({ twoMult: z.number().positive() }),
  win: z.object({
    /** 过关后自动进入下一关的等待（tick） */
    autoNextTicks: PosInt,
    /** 过关光波：按曼哈顿距离逐层晚 waveStep tick 亮起、每层持续 waveTicks tick */
    waveTicks: PosInt,
    waveStep: NonNegInt,
    /** 过关时每个格子喷多少粒子 */
    burst: NonNegInt,
    banner: z.object({ x: z.number(), y: z.number() }),
    /** 过关动画（TweenManager）：横幅弹出 + 星星依次弹出 */
    tween: z.object({ bannerSeconds: z.number().positive(), starSeconds: z.number().positive(), starGap: z.number().nonnegative() }),
  }),
  fx: z.object({
    popTicks: PosInt,
    popScale: z.number().positive(),
    texture: PosInt,
    starScale: z.number().positive(),
    decoCount: NonNegInt,
    deco: z.object({ base: z.number().positive(), amp: z.number().nonnegative(), period: PosInt, phase: z.number().positive() }),
  }),
  storage: z.object({ prefix: z.string().min(1) }),
  /** 音效 / BGM 的资产 key（data/forge.yaml） */
  audio: z.object({ flip: Key, undo: Key, win: Key, bgm: Key }),
  /** 压力测试：?stress=L 时装饰精灵 = decoCount + (L − 1) × decoPerLevel，过关粒子 × burstPerLevel */
  stress: z.object({ decoPerLevel: NonNegInt, burstPerLevel: NonNegInt }),
})

export const Level = z.object({
  id: PosInt,
  /** N×N */
  size: z.number().int().min(2).max(8),
  /** 目标步数 = 解长度（步数 ≤ par 三星） */
  par: PosInt,
  /** 初始局面：每行一个 0/1 串（1 = 亮）。由"从全灭出发随机点 solution 这些格"得到 */
  start: z.array(z.string()),
  /** 解法：从 start 出发点这些 [row, col]（任意顺序）→ 全灭 */
  solution: z.array(z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()])),
})

/** 十字翻转：点 (r, c) 翻转它自己与上下左右 */
export function crossCells(size: number, r: number, c: number): Array<[number, number]> {
  const out: Array<[number, number]> = [[r, c]]
  if (r > 0) out.push([r - 1, c])
  if (r < size - 1) out.push([r + 1, c])
  if (c > 0) out.push([r, c - 1])
  if (c < size - 1) out.push([r, c + 1])
  return out
}

/** 把一串点击应用到局面（row-major 的 0/1 数组）上，返回新数组 */
export function applyPresses(size: number, start: readonly number[], presses: ReadonlyArray<readonly [number, number]>): number[] {
  const board = [...start]
  for (const [r, c] of presses) {
    if (r < 0 || c < 0 || r >= size || c >= size) throw new Error(`press out of range: ${r},${c}`)
    for (const [rr, cc] of crossCells(size, r, c)) board[rr * size + cc] = board[rr * size + cc]! ^ 1
  }
  return board
}

export const Levels = z
  .object({ levels: z.array(Level) })
  .superRefine((data, ctx): void => {
    data.levels.forEach((lv, i) => {
      const at = (msg: string): void => ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['levels', i], message: `第 ${lv.id} 关：${msg}` })
      if (lv.id !== i + 1) at(`id 必须是 ${i + 1}（从 1 起连续）`)
      if (lv.start.length !== lv.size) return at(`start 有 ${lv.start.length} 行，应为 ${lv.size}`)
      const start: number[] = []
      for (const [r, row] of lv.start.entries()) {
        if (row.length !== lv.size) return at(`第 ${r} 行长度 ${row.length} ≠ ${lv.size}`)
        for (const ch of row) {
          if (ch !== '0' && ch !== '1') return at(`start 只能含 0 / 1，得到 "${ch}"`)
          start.push(Number(ch))
        }
      }
      if (start.every((v) => v === 0)) at('start 已经全灭')
      const seen = new Set<string>()
      for (const [r, c] of lv.solution) {
        if (r >= lv.size || c >= lv.size) return at(`解法 (${r}, ${c}) 越界`)
        const k = `${r},${c}`
        if (seen.has(k)) at(`解法重复点了 (${r}, ${c})（同一格点两次等于没点，par 应更小）`)
        seen.add(k)
      }
      if (lv.solution.length !== lv.par) at(`par ${lv.par} ≠ 解长度 ${lv.solution.length}`)
      if (applyPresses(lv.size, start, lv.solution).some((v) => v !== 0)) at('按解法点完仍有亮灯：这一关不可解')
      if (i > 0 && lv.size < data.levels[i - 1]!.size) at('尺寸不能比上一关小（由易到难）')
    })
  })

const ImageBudget = z.object({ alphaMin: z.number().optional(), alphaMax: z.number().optional(), paletteMax: z.number().optional(), frameDiffMin: z.number().optional(), maxBytes: PosInt.optional() })
const AudioBudget = z.object({ peakMax: z.number().optional(), rmsDbMin: z.number().optional(), rmsDbMax: z.number().optional(), silenceMax: z.number().optional(), loopSeamMax: z.number().optional(), seconds: z.number().positive().optional(), secondsTol: z.number().optional(), maxBytes: PosInt.optional() })

/** 资产规格（与 @neg/engine 的 ForgeSpec 同构；外部文件资产必须 license） */
export const Forge = z.object({
  version: z.literal(1),
  seed: z.number().int(),
  sampleRate: PosInt.optional(),
  images: z.array(z.object({ key: Key, file: z.string(), generator: z.string(), w: PosInt, h: PosInt, frames: PosInt.optional(), params: z.record(z.unknown()).optional(), budget: ImageBudget.optional(), keepFrames: PosInt.optional(), labels: z.array(z.string()).optional(), author: z.string().optional(), license: z.string().optional() })),
  audio: z.array(z.object({ key: Key, file: z.string(), generator: z.string(), seconds: z.number().positive(), loop: z.boolean().optional(), role: z.enum(['sfx', 'bgm']).optional(), params: z.record(z.unknown()).optional(), budget: AudioBudget.optional(), author: z.string().optional(), license: z.string().optional() })),
})

export const schemas: SchemaMap = { tuning: Tuning, levels: Levels, forge: Forge }
export type TuningData = z.infer<typeof Tuning>
export type LevelData = z.infer<typeof Level>
export type LevelsData = z.infer<typeof Levels>
