import {
  SCREEN_MODES, Position, Tag, Visual, canvasToDesign, computeScreen, contentRect, defineScene, defineSystem, designToCanvas, safeAreaToDesign,
  type ScreenFit, type ScreenMode, type Vec2, type World,
} from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { round3 } from '../_shared/kit'
import { bots } from './bots'
import { probes } from './probes'
import { view } from './view'
import type { TuningData } from './content'

/**
 * 04-screen —— 屏幕适配：画布 640×480，设计 400×300。按键切换四种模式，内容矩形 / 安全区 / 四角随之落位。
 * 画布尺寸来自 blackboard 'canvas'（web 每帧用真实画布覆盖；无头时用 tuning 默认）。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

export const MODE_KEYS = ['a', 'b', 'x', 'y'] as const
export const MODE_OF: Record<string, ScreenMode> = { a: 'contain', b: 'fitWidth', x: 'fitHeight', y: 'fixed' }

export function currentFit(world: World): ScreenFit {
  const t = tuning(world)
  const canvas = (world.blackboard.get('canvas') as { w: number; h: number } | undefined) ?? t.canvas
  const mode = (world.blackboard.get('mode') as ScreenMode | undefined) ?? 'contain'
  return computeScreen(mode, canvas.w, canvas.h, t.design.w, t.design.h)
}

/** 把一个设计坐标放到画布（设计 → 画布），返回可直接写进 Position 的数 */
export function place(world: World, id: number, dx: number, dy: number, fit: ScreenFit): void {
  const p = world.get(id, Position)
  if (!p) return
  const c: Vec2 = designToCanvas(fit, dx, dy)
  p.x = c.x
  p.y = c.y
}

export const scene = defineScene({
  name: 'screen',
  systems: [
    defineSystem('pre', 'mode', (world) => {
      MODE_KEYS.forEach((k, i) => {
        if (world.input.pressed[k]) world.blackboard.set('mode', SCREEN_MODES[i])
      })
      if (world.input.pressed.right || world.input.pressed.down) {
        const cur = (world.blackboard.get('mode') as ScreenMode | undefined) ?? 'contain'
        world.blackboard.set('mode', SCREEN_MODES[(SCREEN_MODES.indexOf(cur) + 1) % SCREEN_MODES.length])
      }
      if (world.blackboard.get('canvas') === undefined) world.blackboard.set('canvas', { ...tuning(world).canvas })
      // 数值镜像（simulate 指标）：当前模式索引与切换次数
      const cur = (world.blackboard.get('mode') as ScreenMode | undefined) ?? 'contain'
      const idx = SCREEN_MODES.indexOf(cur)
      if (world.blackboard.get('modeIndex') !== idx) {
        world.blackboard.set('modeIndex', idx)
        world.blackboard.set('modeChanges', Number(world.blackboard.get('modeChanges') ?? 0) + 1)
      }
    }),
    defineSystem('sim', 'layout', (world) => {
      const t = tuning(world)
      const fit = currentFit(world)
      world.query(Tag, (id, tag) => {
        switch (tag.value) {
          case 'content':
            place(world, id, fit.viewW / 2, fit.viewH / 2, fit)
            world.get(id, Visual)!.scale = fit.scale
            break
          case 'safe': {
            const s = safeAreaToDesign(fit, t.safe)
            place(world, id, s.x + s.w / 2, s.y + s.h / 2, fit)
            world.get(id, Visual)!.scale = fit.scale
            world.blackboard.set('safeRect', { x: round3(s.x), y: round3(s.y), w: round3(s.w), h: round3(s.h) })
            break
          }
          case 'corner': {
            const corners: Array<[number, number]> = [[0, 0], [fit.viewW, 0], [0, fit.viewH], [fit.viewW, fit.viewH]]
            const idx = (world.blackboard.get(`corner_${id}`) as number | undefined) ?? 0
            place(world, id, corners[idx]![0], corners[idx]![1], fit)
            world.get(id, Visual)!.scale = fit.scale
            break
          }
          case 'frame': {
            // 画布外框：画布像素坐标 (0,0)-(canvasW, canvasH) 的中心
            const p = world.get(id, Position)
            if (p) {
              p.x = fit.canvasW / 2
              p.y = fit.canvasH / 2
            }
            break
          }
        }
      })
      const cr = contentRect(fit)
      world.blackboard.set('fit', { mode: fit.mode, scale: round3(fit.scale), offsetX: round3(fit.offsetX), offsetY: round3(fit.offsetY), viewW: round3(fit.viewW), viewH: round3(fit.viewH) })
      world.blackboard.set('content', { x: round3(cr.x), y: round3(cr.y), w: round3(cr.w), h: round3(cr.h) })
      // 内容矩形中心（画布）再换算回设计坐标 = 视图中心
      const back: Vec2 = canvasToDesign(fit, cr.x + cr.w / 2, cr.y + cr.h / 2)
      world.blackboard.set('viewCenter', [round3(back.x), round3(back.y)])
    }),
  ],
  setup(world) {
    const t = tuning(world)
    world.spawnFrom('frame', { Position: { x: 320, y: 240 }, Visual: { key: 'frame', space: 'screen', z: 0 } })
    world.spawnFrom('content')
    world.spawnFrom('safe')
    for (let i = 0; i < 4; i++) {
      const id = world.spawnFrom('corner')
      world.blackboard.set(`corner_${id}`, i)
    }
    world.blackboard.set('mode', 'contain')
    world.blackboard.set('canvas', { ...t.canvas })
  },
})

export const demo: DemoDef = {
  id: '04-screen',
  title: 'Screen：contain / fitWidth / fitHeight / fixed + 安全区',
  modules: ['screen'],
  scene,
  view,
  viewSize: { w: 640, h: 480 },
  background: 0x0b0d10,
  bots,
  probes,
  // 平衡闭环标准参数：design/constraints.ts 的区间以 runs 5 × 600 tick 的报告为依据
  // 页面验收指南（壳渲染"应看到 / 试一试"，功能验收一键跑 probes）
  guide: {
    shouldSee: ['画布 640×480，设计区 400×300', '黑框 = 画布、深蓝 = 内容矩形、黄条 = 安全区、绿角 = 视图四角', 'HUD：mode / fit 数值 / safeRect / viewCenter'],
    try: [
      {
        do: '按 空格 / X / C / V（按钮 a / b / x / y）',
        expect: '切 contain / fitWidth / fitHeight / fixed：HUD mode 变、绿角位置变',
      },
      {
        do: '按 → 或 ↓',
        expect: '循环到下一个模式',
      },
    ],
  },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 30, seed: 1, bot: 'cycler' },
}
