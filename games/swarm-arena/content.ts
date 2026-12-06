import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

const PosInt = z.number().int().positive()
const NonNeg = z.number().nonnegative()
const Color = z.number().int().min(0).max(0xffffff)
const Key = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/)
const Rect = z.object({ x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() })

export const EnemyDef = z.object({
  hp: PosInt,
  /** px/s */
  speed: z.number().positive(),
  radius: z.number().positive(),
  /** 单次击杀基础分（× 连击倍率） */
  score: z.number().int().nonnegative(),
  /** 出现权重 */
  weight: z.number().nonnegative(),
  /** 横向摆动幅度（px/s）与频率（rad/tick） */
  wobble: NonNeg,
  wobbleFreq: NonNeg,
  /** 撞到玩家扣几滴血（敌人同时自毁） */
  damage: PosInt,
  /** 从第几波开始出现 */
  fromWave: z.number().int().nonnegative(),
})

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  player: z.object({ x: z.number(), y: z.number(), speed: z.number().positive(), radius: z.number().positive(), hp: PosInt, invulnTicks: PosInt }),
  bullet: z.object({
    speed: z.number().positive(),
    radius: z.number().positive(),
    /** 自动射击冷却（tick） */
    cooldown: PosInt,
    /** 三向散射的左右偏角（rad）与持续时间（tick） */
    spreadAngle: z.number().nonnegative(),
    spreadTicks: PosInt,
    /** 连发：冷却 ÷ rapidDivisor；持续时间 */
    rapidTicks: PosInt,
    rapidDivisor: z.number().positive(),
    /** 出界多少 px 销毁 */
    margin: z.number().nonnegative(),
    /** 子弹出生点离玩家的距离 */
    offset: z.number().nonnegative(),
  }),
  /** 没有指针 / 鼠标时的默认朝向（rad）；autoAimRange = 自动瞄准搜索半径；lead = 提前量系数（1 = 按敌人速度全额预判） */
  aim: z.object({ defaultAngle: z.number(), autoAimRange: z.number().positive(), lead: z.number().min(0).max(1) }),
  waves: z.object({
    firstTick: PosInt,
    every: PosInt,
    countBase: z.number().int().nonnegative(),
    countPerWave: z.number().int().nonnegative(),
    maxAlive: PosInt,
    /** 每簇敌人数量（同一边缘附近一起涌出） */
    clusterSize: PosInt,
    /** 簇内沿边缘的抖动（0..1 比例） */
    clusterJitter: NonNeg,
    /** 出生点在场地边界外多少 px */
    edge: z.number().positive(),
    /** 每波敌人速度增量（px/s） */
    speedPerWave: NonNeg,
    /** 负载倍率下波间隔的下限（tick） */
    stressMinEvery: PosInt,
  }),
  enemies: z.object({ grunt: EnemyDef, brute: EnemyDef, dart: EnemyDef }),
  /** 敌人之间的分离（转向力，不是碰撞） */
  separation: z.object({ radius: z.number().positive(), force: z.number().positive(), every: PosInt }),
  pickups: z.object({
    firstTick: PosInt,
    every: PosInt,
    lifetime: PosInt,
    radius: z.number().positive(),
    maxAlive: PosInt,
    edge: z.number().positive(),
    blinkTicks: PosInt,
    /** 回血量 */
    heal: PosInt,
    /** 轮换顺序 */
    order: z.array(z.enum(['heal', 'spread', 'rapid'])),
    /** 上下浮动幅度（px）与频率（rad/tick） */
    bobAmp: NonNeg,
    bobFreq: NonNeg,
    blinkDivisor: PosInt,
  }),
  /** 连击：击杀后 window tick 内再击杀则连击 +1，倍率 = 1 + 命中的档数 */
  combo: z.object({ window: PosInt, tiers: z.array(z.number().int().nonnegative()) }),
  fx: z.object({
    flashTicks: PosInt,
    hitScaleTicks: PosInt,
    hitScale: z.number().nonnegative(),
    shakeAmount: z.number().positive(),
    shakeSmall: z.number().positive(),
    killParticles: PosInt,
    hurtParticles: PosInt,
    pulseAmp: z.number().nonnegative(),
    pulseFreq: z.number().nonnegative(),
    /** 闪烁：每 blinkDivisor tick 翻转一次；闪到 blinkScale */
    blinkDivisor: PosInt,
    blinkScale: z.number().positive().max(1),
  }),
  /** 负载倍率（neg stress ?stress=L）下的规则：玩家无敌（负载才能撑满测量窗口）、在场敌人上限（稳态）、子弹三向 */
  stress: z.object({ invulnerable: z.boolean(), maxAlive: PosInt, spread: z.boolean() }),
  /** 音效节流（tick）：几百个实体同时爆炸时不能每 tick 都排一声 */
  sfx: z.object({ explodeEvery: PosInt }),
  /** 地板：块边长（px） */
  floor: z.object({ tile: PosInt }),
  ui: z.object({
    panel: Rect,
    button: Rect,
    comboBar: Rect.extend({ minScale: z.number().positive(), gap: z.number().nonnegative() }),
    hud: z.object({ x: z.number(), y: z.number(), lineH: z.number().positive(), size: PosInt, color: Color, accent: Color }),
    over: z.object({ lineH: z.number().positive(), titleSize: PosInt, size: PosInt, titleOffset: NonNeg, lineOffset: NonNeg }),
    musicVolume: z.number().min(0).max(1),
  }),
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

export const schemas: SchemaMap = { tuning: Tuning, forge: Forge }
export type TuningData = z.infer<typeof Tuning>
export type EnemyKind = 'grunt' | 'brute' | 'dart'
export type PickupKind = 'heal' | 'spread' | 'rapid'
