import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

/**
 * climb-peak 的数据合同：每个 data/ 文件一份 zod schema（浏览器 vite 插件与无头 loadProject 用同一份）。
 * 系统里不出现可调魔法数字：物理 / 敌人 / 相机 / 粒子 / UI 布局 / 文案 / bot 参数都在 tuning.yaml。
 */

const PosInt = z.number().int().positive()
const NonNeg = z.number().min(0)
const Key = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/)

// ── tuning.yaml ──────────────────────────────────────────────────────────────
const Pair = z.tuple([z.number(), z.number()])

/** 与 @neg/engine 的 ParticleConfig 同构（自定义粒子：落地尘土 / 金币火花 / 过关彩纸） */
const ParticleConfig = z.object({
  rate: NonNeg,
  life: Pair,
  speed: Pair,
  angle: Pair,
  gravity: z.object({ x: z.number(), y: z.number() }),
  size: Pair,
  color: z.tuple([z.number().int(), z.number().int()]),
  additive: z.boolean(),
  max: PosInt,
})

export const Tuning = z.object({
  view: z.object({ w: PosInt, h: PosInt }),
  tile: PosInt,
  /** 地图 / 图层 / 实体标记的 gid（地图 JSON 由 tools/gen-level.mjs 按 ASCII 画布生成，同一张表） */
  level: z.object({
    key: z.string(),
    layers: z.object({ deco: z.string(), ground: z.string(), items: z.string() }),
    gids: z.object({ coin: PosInt, enemy: PosInt, flag: PosInt, spawn: PosInt, decoBase: PosInt, tileBase: PosInt }),
    /** 装饰 gid（相对 decoBase 的偏移 → forge 的 deco 精灵表帧号） */
    decoKinds: z.record(z.string(), NonNeg),
  }),
  physics: z.object({
    gravity: PosInt,
    move: PosInt,
    jump: PosInt,
    maxFall: PosInt,
    feel: z.object({ coyoteTime: NonNeg, jumpBufferTime: NonNeg, jumpCutMultiplier: z.number(), width: PosInt, height: PosInt }),
  }),
  layers: z.object({ terrain: PosInt, player: PosInt, hazard: PosInt, pickup: PosInt, goal: PosInt, tileZ: z.number() }),
  player: z.object({
    hp: PosInt,
    lives: PosInt,
    invulnTicks: PosInt,
    respawnInvulnTicks: PosInt,
    flashTicks: PosInt,
    knockbackTicks: PosInt,
    knockbackX: PosInt,
    knockbackY: PosInt,
    stompBounce: z.number(),
    /** 判定"踩到"的容差：玩家脚底 ≤ 敌人顶面 + tolerance 且正在下落 */
    stompTolerance: z.number(),
    deathDelayTicks: PosInt,
    /** 相机在玩家上方看多少像素（取景偏上，看得见落脚点） */
    cameraLookUp: z.number(),
  }),
  enemy: z.object({ speed: PosInt, corpseTicks: PosInt, ledgeLook: PosInt, ledgeBox: PosInt }),
  pit: z.object({ margin: PosInt }),
  coin: z.object({ radius: PosInt, bobPx: z.number(), bobTicks: PosInt }),
  flag: z.object({ w: PosInt, h: PosInt }),
  camera: z.object({ smooth: z.number(), zoom: PosInt }),
  fx: z.object({
    dust: ParticleConfig,
    spark: ParticleConfig,
    confetti: ParticleConfig,
    counts: z.object({ land: PosInt, jump: PosInt, coin: PosInt, stomp: PosInt, hurt: PosInt, death: PosInt, win: PosInt }),
    shake: z.object({ hit: z.number(), stomp: z.number(), death: z.number(), win: z.number() }),
    cloudDriftPx: z.number(),
    cloudDriftTicks: PosInt,
    blinkTicks: PosInt,
    blinkScale: z.number(),
    flashScale: z.number(),
  }),
  deco: z.object({
    /** 远山精灵的 x 位置（底边贴地面顶面） */
    mountains: z.array(z.number()),
    mountainZ: z.number(),
    cloudZ: z.number(),
    plantZ: z.number(),
  }),
  ui: z.object({
    panel: z.object({ x: z.number(), y: z.number(), w: PosInt, h: PosInt }),
    button: z.object({ x: z.number(), y: z.number(), w: PosInt, h: PosInt }),
    heart: z.object({ x: z.number(), y: z.number(), gap: PosInt, lostScale: z.number() }),
    coinIcon: z.object({ x: z.number(), y: z.number() }),
    hpText: z.object({ x: z.number(), y: z.number() }),
    coinText: z.object({ x: z.number(), y: z.number() }),
    timeText: z.object({ x: z.number(), y: z.number() }),
    banner: z.object({ x: z.number(), y: z.number(), size: PosInt }),
    hudSize: PosInt,
  }),
  texts: z.object({ win: z.string(), lose: z.string(), restart: z.string(), hp: z.string(), time: z.string(), coins: z.string() }),
  bots: z.object({
    runner: z.object({ lookAhead: PosInt, holdTicks: PosInt, enemyRange: PosInt, enemyHeight: PosInt, gapProbe: PosInt, dropProbe: PosInt }),
    jumper: z.object({ decideTicksMin: PosInt, decideTicksMax: PosInt, holdTicksMin: PosInt, holdTicksMax: PosInt, jumpChance: z.number(), restChance: z.number() }),
  }),
  debug: z.object({ traceCap: PosInt }),
  /** neg stress：?stress=L 的负载放大 */
  stress: z.object({ decoPerLevel: PosInt, enemiesPerLevel: PosInt, coinsPerLevel: PosInt, enemySpots: z.array(Pair), coinSpots: z.array(Pair) }),
})

// ── animations.yaml ─────────────────────────────────────────────────────────
/** 与引擎 Clip 同构 + 精灵表定位（sheet = forge key，offset = 该 clip 的首帧在表里的下标） */
export const ClipSchema = z.object({ sheet: z.string(), offset: NonNeg, frames: PosInt, fps: PosInt, loop: z.boolean() })
export const Animations = z.record(z.string(), ClipSchema)

// ── levels/peak01.json（Tiled 导出；程序生成后写成文件）────────────────────────
const TiledLayer = z.object({
  name: z.string(),
  width: PosInt,
  height: PosInt,
  /** 行主序；0 = 空 */
  data: z.array(z.number().int().nonnegative()),
})
export const Level = z.object({
  orientation: z.literal('orthogonal'),
  width: PosInt,
  height: PosInt,
  tilewidth: PosInt,
  tileheight: PosInt,
  // image / imagewidth / imageheight：tileset 贴图（forge 的精灵表文件名）；不写 = render-pixi 退回调色板纯色
  tilesets: z.array(z.object({ firstgid: PosInt, name: z.string(), tilewidth: PosInt, tileheight: PosInt, tilecount: PosInt, columns: PosInt, image: z.string().optional(), imagewidth: z.number().optional(), imageheight: z.number().optional(), margin: z.number().optional(), spacing: z.number().optional() })).length(1),
  layers: z.array(TiledLayer).min(1),
})

// ── forge.yaml ───────────────────────────────────────────────────────────────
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

export const schemas: SchemaMap = { tuning: Tuning, animations: Animations, 'levels/peak01': Level, forge: Forge }
export type TuningData = z.infer<typeof Tuning>
export type AnimationsData = z.infer<typeof Animations>
export type LevelData = z.infer<typeof Level>
export type FxConfig = z.infer<typeof ParticleConfig>
