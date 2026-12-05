import {
  BUTTONS, Position, Velocity, Visual, defineComponent, defineScene, defineSystem, gestureTrackOf, gestureSystem, pointersIn,
  type Axes, type ButtonName, type Gesture, type GestureType, type World,
} from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { findTagged, round3 } from '../_shared/kit'
import { bots } from './bots'
import { probes } from './probes'
import { view } from './view'
import type { TuningData } from './content'

/**
 * 03-input —— 手势画板：tap / longPress / swipe / pinch 各生成一种特效；指针跟随；WASD 移动光标、空格闪白。
 * 手势时间基是 tick，所以可以用脚本化指针在无头环境完整验收。
 */

export const Lifetime = defineComponent<{ ticks: number }>('Lifetime', (i) => ({ ticks: 40, ...i }))
export const PointerTag = defineComponent<{ id: number }>('PointerTag', (i) => ({ id: 0, ...i }))
export const components = [Lifetime, PointerTag]

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

export const scene = defineScene({
  name: 'input',
  systems: [
    gestureSystem(),
    defineSystem('sim', 'pointerViews', (world) => {
      const alive = new Set<number>()
      const dead: number[] = []
      world.query(PointerTag, (id, p) => {
        alive.add(p.id)
        const cur = world.input.pointers.find((x) => x.id === p.id)
        const pos = world.get(id, Position)
        const vis = world.get(id, Visual)
        if (cur && pos) {
          pos.x = cur.x
          pos.y = cur.y
          // 蓝点 = 按住中；长按识别后变粉并保持到松开（粉环只闪一下，点本身要一直告诉你状态）
          if (vis) vis.key = gestureTrackOf(world, p.id)?.longPressFired ? 'pointerLong' : 'pointer'
        } else dead.push(id)
      })
      for (const p of world.input.pointers) {
        if (!p.down || alive.has(p.id)) continue
        world.spawnFrom('pointer', { Position: { x: p.x, y: p.y }, PointerTag: { id: p.id } })
      }
      for (const id of dead) world.despawn(id)
      // 长按态持续期间计数（HUD / probe 可见）
      let longHeld = false
      for (const p of world.input.pointers) if (p.down && gestureTrackOf(world, p.id)?.longPressFired) longHeld = true
      world.blackboard.set('longHeldTicks', Number(world.blackboard.get('longHeldTicks') ?? 0) + (longHeld ? 1 : 0))
    }),
    defineSystem('sim', 'fx', (world) => {
      const t = tuning(world)
      for (const g of world.blackboard.get('gestures') as Gesture[]) {
        const key: Record<GestureType, string> = { tap: 'fxTap', longPress: 'fxLong', swipe: 'fxSwipe', pinch: 'fxPinch' }
        world.spawnFrom('fx', {
          Position: { x: g.x, y: g.y },
          Visual: { key: key[g.type], z: 5, rotation: g.type === 'swipe' ? Math.atan2(g.dy ?? 0, g.dx ?? 1) : 0, scale: g.type === 'pinch' ? g.scale ?? 1 : 1 },
          Lifetime: { ticks: t.fxLife },
        })
        world.blackboard.set(`count_${g.type}`, ((world.blackboard.get(`count_${g.type}`) as number | undefined) ?? 0) + 1)
      }
      if (world.input.pressed.a) {
        world.spawnFrom('fx', { Position: { x: t.view.w / 2, y: t.view.h / 2 }, Visual: { key: 'fxFlash', z: 20, space: 'screen' }, Lifetime: { ticks: 6 } })
        world.blackboard.set('flashes', ((world.blackboard.get('flashes') as number | undefined) ?? 0) + 1)
      }
    }),
    defineSystem('sim', 'cursor', (world, dt) => {
      const t = tuning(world)
      const id = findTagged(world, 'cursor')
      const p = world.get(id, Position)
      const v = world.get(id, Velocity)
      const axes: Axes = world.input.axes
      if (p && v) {
        v.vx = axes.x * t.cursor.speed
        v.vy = axes.y * t.cursor.speed
        p.x = Math.max(7, Math.min(t.view.w - 7, p.x + v.vx * dt))
        p.y = Math.max(7, Math.min(t.view.h - 7, p.y + v.vy * dt))
      }
    }),
    defineSystem('cleanup', 'expire', (world) => {
      const dead: number[] = []
      world.query(Lifetime, (id, l) => {
        l.ticks -= 1
        if (l.ticks <= 0) dead.push(id)
      })
      for (const id of dead) world.despawn(id)
      world.blackboard.set('pointersDown', world.input.pointers.filter((p) => p.down).length)
      world.blackboard.set('inCenter', pointersIn({ x: 150, y: 100, w: 100, h: 100 }, world.input).length)
      const buttons: Partial<Record<ButtonName, boolean>> = {}
      for (const b of BUTTONS) if (world.input.buttons[b]) buttons[b] = true
      world.blackboard.set('held', Object.keys(buttons))
      world.blackboard.set('cursorX', round3(world.get(findTagged(world, 'cursor'), Position)?.x ?? 0))
    }),
  ],
  setup(world) {
    world.spawnFrom('cursor')
    world.blackboard.set('gestures', [])
  },
})

export const demo: DemoDef = {
  id: '03-input',
  title: '输入：键盘 / 指针 / 边沿 / 手势（tap·longPress·swipe·pinch）',
  modules: ['input'],
  components,
  scene,
  view,
  viewSize: { w: 400, h: 300 },
  background: 0x0f1115,
  bots,
  probes,
  // 平衡闭环标准参数：design/constraints.ts 的区间以 runs 5 × 600 tick 的报告为依据
  // 页面验收指南（壳渲染"应看到 / 试一试"，功能验收一键跑 probes）
  guide: {
    shouldSee: ['黄色光标（WASD 移动）', '鼠标按住时一个蓝点跟着指针；按住 ≥ 0.5 s 闪一圈粉环，之后点保持粉色直到松开（= 长按已识别）', '松开时：没怎么动 → 绿点（tap）；移动 ≥ 50 px → 蓝色箭头（滑动）；双指捏合 → 紫方块缩放（需要触屏）', 'HUD：轴、按住、本 tick 边沿、手势列表、各手势计数'],
    try: [
      {
        do: '点一下画布',
        expect: '绿点，count_tap +1',
      },
      {
        do: '按住 0.5 s 再松',
        expect: '粉环，count_longPress +1',
      },
      {
        do: '快速拖动 ≥ 50 px',
        expect: '蓝箭头，count_swipe +1',
      },
      {
        do: '按空格',
        expect: '闪白，flashes +1',
      },
    ],
  },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 60, seed: 1, bot: 'tapper' },
}

