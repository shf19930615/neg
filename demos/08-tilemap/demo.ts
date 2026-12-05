import {
  COLLISION_EVENT, CharacterController2D, CharacterState, Tag, TileLayer, Visual, buildTileColliders, parseTiledMap, flipsOf, gidOf, gidRange, solidGrid, tileAnimationFrame, tileSourceRect, defineScene, defineSystem,
  type CharacterStateData, type CollisionPayload, type MoveResult, type TiledMap, type World,
} from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { findTagged, pushSample, round3, type TracePoint } from '../_shared/kit'
import { bots } from './bots'
import { probes } from './probes'
import { view } from './view'
import type { TuningData } from './content'

/**
 * 08-tilemap —— Tiled 地图：解析 level01.json，ground + blocks 层 → 贪心合并的静态碰撞矩形；
 * 三层瓦片由表现层按相机剔除绘制；玩家用 CharacterController2D 在瓦片上走 / 跳，撞两格高的墙不穿透。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

/** 已解析的地图：setup 时解析一次并写回 data（解析后的地图是纯数据，表现层与工具层共用同一份） */
export function mapOf(world: World): TiledMap {
  return parseTiledMap(world.data.get<unknown>('levels/level01'))
}

/** 把 tuning.blocks 写进 blocks 层（gid 2 = 石头），演示"数据驱动的实心格" */
export function applyBlocks(map: TiledMap, blocks: ReadonlyArray<readonly [number, number]>): void {
  const layer = map.layers.find((l) => l.name === 'blocks')
  if (!layer) return
  for (const [c, r] of blocks) layer.cells[r * layer.width + c] = 2
}

export const scene = defineScene({
  name: 'tilemap',
  systems: [
    defineSystem('sim', 'player', (world, dt) => {
      const t = tuning(world)
      const id = findTagged(world, 'player')
      let ctrl = world.blackboard.get('_ctrl') as CharacterController2D | undefined
      if (!ctrl || ctrl.entityId !== id) {
        ctrl = new CharacterController2D(world, id, { width: t.feel.width, height: t.feel.height, coyoteTime: t.feel.coyoteTime, jumpBufferTime: t.feel.jumpBufferTime, jumpCutMultiplier: t.feel.jumpCutMultiplier, mask: 1 })
        world.blackboard.set('_ctrl', ctrl)
      }
      ctrl.setVelocity(world.input.axes.x * t.move, ctrl.velocity.y)
      if (world.input.pressed.a) ctrl.queueJump()
      if (world.input.released.a) ctrl.releaseJump()
      ctrl.setVelocity(ctrl.velocity.x, ctrl.velocity.y + t.gravity * dt)
      ctrl.tryJump(t.jump)
      pushSample(world, id, traceOf(world))
      const r: MoveResult = ctrl.move(ctrl.velocity.x * dt, ctrl.velocity.y * dt, dt)
      const st: CharacterStateData | undefined = world.get(id, CharacterState)
      world.blackboard.set('mirror', st?.grounded ?? null)
      world.blackboard.set('px', round3(r.position.x))
      world.blackboard.set('py', round3(r.position.y))
      world.blackboard.set('grounded', r.grounded)
      world.blackboard.set('wall', r.hittingWall)
      world.blackboard.set('jumps', ((world.blackboard.get('jumps') as number | undefined) ?? 0) + (world.input.pressed.a ? 1 : 0))
    }),
    // 金币上下浮动（纯表现：Visual.oy 由 tick 决定，确定性）
    defineSystem('sim', 'coinBob', (world) => {
      world.query(Tag, (id, tag) => {
        if (tag.value !== 'coin') return
        const v = world.get(id, Visual)
        if (v) v.oy = Math.round(Math.sin(world.tick / 15 + id) * 3)
      })
    }),
    defineSystem('cleanup', 'stats', (world) => {
      const map = mapOf(world)
      const anim = map.animations[2]
      const ts = map.tilesets[0]!
      world.blackboard.set('animFrame', anim ? tileAnimationFrame(anim, world.tick * world.fixedDt * 1000) : -1)
      world.blackboard.set('gidRange', gidRange(map).join('-'))
      world.blackboard.set('srcRect', JSON.stringify(tileSourceRect(ts, 2)))
      world.blackboard.set('solids', world.statics.count)
      const flips = flipsOf(map.layers[0]!.cells[0] ?? 0)
      world.blackboard.set('flipSample', `${flips.h ? 'h' : ''}${flips.v ? 'v' : ''}${flips.d ? 'd' : ''}` || '-')
      world.blackboard.set('gidSample', gidOf(map.layers[0]!.cells[0] ?? 0))
    }),
  ],
  isOver: (world) => (world.blackboard.get('coins') as number | undefined) === 2,
  setup(world) {
    const t = tuning(world)
    const map = mapOf(world)
    world.reload({ ...world.data.toJSON(), 'levels/level01': map })
    applyBlocks(map, t.blocks)
    // 碰撞：ground + blocks 两层 OR → 贪心合并 → 静态 AABB（不画，瓦片层已画）
    const specs = buildTileColliders(map, { layers: ['ground', 'blocks'], layer: 1, mask: 1 })
    for (const s of specs) {
      // 碰撞体不画：瓦片层已经画了同样形状的方块
      // ColliderSpec 的 x/y 是矩形左上角（Rect 约定），实体 Position 是中心
      world.spawnFrom('tile', { Position: { x: s.x + s.w / 2, y: s.y + s.h / 2 }, Collider: { w: s.w, h: s.h }, Visual: { key: 'invisible' } })
    }
    // 表现：三个瓦片层（ground / blocks / deco）交给 render-pixi 的 TileLayerViews
    for (const [name, z] of [['deco', 0], ['ground', 1], ['blocks', 2]] as const) world.spawn(TileLayer({ map: 'levels/level01', layer: name, z }), Tag({ value: 'layer' }))
    world.spawnFrom('player', { Position: { x: 24, y: 180 } })
    // 两枚金币悬在柱子上方（金币 = 金色、上下浮动：coinBob）
    world.spawnFrom('coin', { Position: { x: 9 * 16 + 8, y: 9 * 16 - 12 } })
    world.spawnFrom('coin', { Position: { x: 14 * 16 + 8, y: 8 * 16 - 12 } })
    world.blackboard.set('coins', 0)
    world.blackboard.set('jumps', 0)
    world.blackboard.set('rects', specs.length)
    world.blackboard.set('cells', solidGrid(map, { layers: ['ground', 'blocks'] }).filter(Boolean).length)
    world.events.on<CollisionPayload>(COLLISION_EVENT, (e) => {
      const tagA = world.get(e.payload.a, Tag)?.value
      const tagB = world.get(e.payload.b, Tag)?.value
      if (e.payload.phase === 'begin' && (tagA === 'coin' || tagB === 'coin') && (tagA === 'player' || tagB === 'player')) {
        world.despawn(tagA === 'coin' ? e.payload.a : e.payload.b)
        world.blackboard.set('coins', ((world.blackboard.get('coins') as number | undefined) ?? 0) + 1)
      }
    })
  },
})

export function traceOf(world: World): TracePoint[] {
  let tr = world.blackboard.get('_trace') as TracePoint[] | undefined
  if (!tr) {
    tr = []
    world.blackboard.set('_trace', tr)
  }
  return tr
}

export function controllerOf(world: World): CharacterController2D {
  return world.blackboard.get('_ctrl') as CharacterController2D
}

export const demo: DemoDef = {
  id: '08-tilemap',
  title: 'Tilemap：Tiled 解析 / 实心格合并碰撞 / 瓦片动画 / 可见范围',
  modules: ['tilemap', '@neg/render-pixi', '@neg/content'],
  components: [CharacterState, TileLayer],
  scene,
  view,
  viewSize: { w: 400, h: 240 },
  background: 0x0f1115,
  bots,
  probes,
  // 平衡闭环标准参数：design/constraints.ts 的区间以 runs 5 × 600 tick 的报告为依据
  // 页面验收指南（壳渲染"应看到 / 试一试"，功能验收一键跑 probes）
  guide: {
    shouldSee: ['Tiled 地图瓦片：地面两层 + 绿色柱子 / 台阶', '黄色玩家方块在地面上', '两枚金色金币上下浮动：悬在两根高柱顶上', 'HUD：jumps / coins / rects（合并矩形数）/ animFrame'],
    try: [
      {
        do: '←→ 走、空格跳',
        expect: '被台阶挡住 → 跳上去；两格高的墙不穿透',
      },
      {
        do: '跳起碰到金币',
        expect: '金币消失，HUD coins +1；集满 2 枚场景结束（isOver）',
      },
      {
        do: '点「运行 probe」',
        expect: '外链 firstgid 守卫、合并矩形 ≤ 墙面数、翻转、动画帧、tileRange 剔除全 ✓',
      },
    ],
  },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 120, seed: 1, bot: 'walker' },
}

