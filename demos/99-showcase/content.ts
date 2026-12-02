import { z } from 'zod'
import type { SchemaMap } from '@neg/content'

const Color = z.number().int().min(0).max(0xffffff)

export const EnemyDef = z.object({
  hp: z.number().int().positive(),
  speed: z.number().positive(),
  wobble: z.number().nonnegative(),
  score: z.number().int().nonnegative(),
  radius: z.number().positive(),
  /** 出现权重（按波次混合：wave 越大 tank / dart 越多） */
  weight: z.number().positive(),
  /** 横向追踪玩家的强度（1/s；0 = 只摇摆） */
  homing: z.number().nonnegative(),
})

export const Tuning = z.object({
  view: z.object({ w: z.number().positive(), h: z.number().positive() }),
  player: z.object({ x: z.number(), y: z.number(), speed: z.number().positive(), radius: z.number().positive(), hp: z.number().int().positive(), fireCooldown: z.number().int().positive(), invulnTicks: z.number().int().positive() }),
  bullet: z.object({ speed: z.number().positive(), w: z.number().positive(), h: z.number().positive(), spreadVx: z.number().nonnegative(), spreadTicks: z.number().int().positive(), rapidTicks: z.number().int().positive() }),
  waves: z.object({ every: z.number().int().positive(), sizeBase: z.number().int().nonnegative(), sizePerWave: z.number().nonnegative(), speedPerWave: z.number().nonnegative(), maxEnemies: z.number().int().positive() }),
  enemies: z.object({ grunt: EnemyDef, tank: EnemyDef, dart: EnemyDef }),
  powerups: z.object({ every: z.number().int().positive(), speed: z.number().positive(), radius: z.number().positive(), colors: z.object({ heal: Color, rapid: Color, spread: Color }) }),
  fx: z.object({ flashTicks: z.number().int().positive(), zoomTicks: z.number().int().positive(), zoomAmount: z.number().positive(), shakeAmount: z.number().positive() }),
  ui: z.object({ panel: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }), button: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }), slider: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number(), min: z.number(), max: z.number(), value: z.number() }) }),
  /** 占位符精灵（同 seed 同像素；浏览器壳上传为纹理） */
  sprites: z.object({ seed: z.number().int(), size: z.number().int().positive() }),
})

export const SynthSpec = z.object({ kind: z.enum(['sine', 'square', 'saw', 'noise']), freq: z.number().nonnegative(), seconds: z.number().positive(), decay: z.number().nonnegative(), volume: z.number().min(0).max(1).optional() })

export const schemas: SchemaMap = { tuning: Tuning, sounds: z.record(z.string(), SynthSpec) }
export type TuningData = z.infer<typeof Tuning>
export type SoundsData = Record<string, z.infer<typeof SynthSpec>>
export type EnemyKind = 'grunt' | 'tank' | 'dart'
