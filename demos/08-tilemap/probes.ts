import {
  FLIP_D, FLIP_H, FLIP_V, GID_MASK, Position, TileLayer, buildTileColliders, defineProbe, flipsOf, gidOf, gidRange, isSolidTile, mergeSolidRects, parseTiledMap, solidGrid, tileAnimationFrame, tileRangeOf,
  tileSourceRect,
  type ColliderSpec, type ParseOptions, type Probe, type SolidOptions, type TileAnimation, type TileLayerData, type TiledLayer, type TiledMap, type TiledTileset, type TileRange, type World,
} from '@neg/engine'
import { Tag } from '@neg/engine'
import { countRises, findTagged, type TracePoint } from '../_shared/kit'
import { applyBlocks, controllerOf, mapOf, traceOf, tuning } from './demo'

interface S {
  trace: TracePoint[]
}

const setup = (world: World): S => ({ trace: traceOf(world) })

const level = (w: World): TiledMap => mapOf(w)

export const probes: Probe<S>[] = [
  defineProbe({
    id: 'parse',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const m = level(t.world)
      t.eq([m.width, m.height, m.tileWidth, m.tileHeight], [25, 15, 16, 16], '地图尺寸')
      t.eq(m.layers.map((l) => l.name), ['ground', 'blocks', 'deco'], '三个图层')
      const ts: TiledTileset = m.tilesets[0]!
      t.eq([ts.firstgid, ts.columns, ts.tileCount, ts.image], [1, 5, 5, 'terrain.png'], '图集')
      const layer: TiledLayer = m.layers[0]!
      t.eq(layer.cells.filter((c) => c !== 0).length, 50, 'ground 层 50 个实心格（两行）')
      t.eq(layer.cells[0], 0, '空格为 0')
      const anim: TileAnimation | undefined = m.animations[2]
      t.truthy(anim !== undefined && anim.totalMs === 400, '瓦片动画（本地 id 2，400ms）')
      t.eq([GID_MASK, FLIP_H, FLIP_V, FLIP_D], [0x1fffffff, 0x80000000, 0x40000000, 0x20000000], '翻转位常量')
      const flipped = FLIP_H | 3
      t.eq([gidOf(flipped), flipsOf(flipped)], [3, { h: true, v: false, d: false }], 'gidOf 剥离翻转位；flipsOf 解析')
      t.eq(gidRange(m), [1, 5], 'gidRange')
      t.eq(tileSourceRect(ts, 3), { x: 48, y: 0, w: 16, h: 16 }, 'tileSourceRect：第 4 格')
      t.eq(tileSourceRect({ ...ts, margin: 1, spacing: 2, columns: 2 }, 3), { x: 1 + 1 * 18, y: 1 + 1 * 18, w: 16, h: 16 }, 'tileSourceRect：margin + spacing')
      // 重新解析一份原始 JSON（data 里的地图已被 applyBlocks 修改，重新 parse 验证纯函数）
      const raw = parseTiledMap(JSON.parse(JSON.stringify({ orientation: 'orthogonal', width: 2, height: 1, tilewidth: 16, tileheight: 16, tilesets: [{ ...ts, firstgid: 1, tilecount: 5, columns: 5 }], layers: [{ name: 'a', width: 2, height: 1, data: [1, 2] }] })) as unknown, {} as ParseOptions)
      t.eq(raw.layers[0]!.cells, [1, 2], 'parseTiledMap：最小地图')
      let threw = ''
      try {
        parseTiledMap({ orientation: 'hexagonal' })
      } catch (e) {
        threw = (e as Error).message
      }
      t.truthy(threw.includes('orthogonal'), '非正交地图抛错')
      const reblocked = parseTiledMap(JSON.parse(JSON.stringify({ orientation: 'orthogonal', width: 25, height: 15, tilewidth: 16, tileheight: 16, tilesets: [{ ...ts, firstgid: 1, tilecount: 5, columns: 5 }], layers: [{ name: 'blocks', width: 25, height: 15, data: new Array(375).fill(0) }] })) as unknown)
      applyBlocks(reblocked, [[3, 3], [4, 3]])
      t.eq(reblocked.layers[0]!.cells[3 * 25 + 4], 2, 'applyBlocks 写入实心格')
    },
  }),
  defineProbe({
    id: 'colliders',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      const m = level(w)
      const opts: SolidOptions = { layers: ['ground'] }
      const groundOnly = solidGrid(m, opts)
      t.eq(groundOnly.filter(Boolean).length, 50, 'solidGrid：仅 ground')
      t.eq([isSolidTile(0), isSolidTile(1), isSolidTile(1 | FLIP_H), isSolidTile(2)], [false, true, true, true], 'isSolidTile：默认非空即实心（翻转位不影响）')
      t.eq([isSolidTile(2, { test: (_c, gid) => gid === 2 }), isSolidTile(1, { test: (_c, gid) => gid === 2 })], [true, false], 'isSolidTile：自定义判定')
      const both = solidGrid(m, { layers: ['ground', 'blocks'] })
      t.eq(both.filter(Boolean).length, 50 + new Set(tuning(w).blocks.map((b) => b[1] * 25 + b[0])).size, 'solidGrid：ground ∪ blocks')
      const rects = mergeSolidRects(both, 25, 15, 16, 16)
      t.eq(rects.length, w.blackboard.get('rects'), 'mergeSolidRects 数 = HUD rects')
      t.lt(rects.length, both.filter(Boolean).length, '合并后矩形数 < 实心格数')
      t.eq(rects.filter((r) => r.w === 400).length, 1, '底部两行合并成一个 400×32（竖直的两格 / 四格柱是别的矩形）')
      t.eq(rects.find((r) => r.w === 400), { x: 0, y: 208, w: 400, h: 32 }, '底部矩形（左上 0,208）')
      t.eq(rects.find((r) => r.x === 224 && r.y === 144), { x: 224, y: 144, w: 16, h: 64 }, '列 14 的四格柱合并成 16×64')
      const specs: ColliderSpec[] = buildTileColliders(m, { layers: ['ground', 'blocks'], layer: 1, mask: 1 })
      t.eq(specs.length, rects.length, 'buildTileColliders')
      t.truthy(specs.every((s) => s.layer === 1 && s.mask === 1), '层掩码透传')
      t.eq(w.statics.count, specs.length, '世界的静态索引 = 矩形数')
      t.eq(w.blackboard.get('cells'), both.filter(Boolean).length, 'HUD cells')
    },
  }),
  defineProbe({
    id: 'walk_and_wall',
    ticks: 400,
    inputs: [{ f: 1, type: 'key', button: 'right', phase: 'down' }],
    setup,
    expect: (s, t) => {
      const w = t.world
      const x = Number(w.blackboard.get('px'))
      // 台阶在列 6（x 96..112）顶面 y=192；玩家不跳 → 被第一级台阶挡住：x ≤ 96 − 8 = 88
      t.lt(x, 88, '不跳时被台阶挡住（墙面 96 − 半宽 8）')
      t.gt(x, 70, '确实走到了台阶前')
      t.eq(w.blackboard.get('wall'), true, 'hittingWall')
      t.eq(countRises(s.trace), 0, '没跳')
      t.eq(w.blackboard.get('grounded'), true, '站在地面瓦片上：y = 208 − 12 = 196')
      t.near(Number(w.blackboard.get('py')), 196, 0.5, '落地 y')
    },
  }),
  defineProbe({
    id: 'jump_onto_step',
    ticks: 200,
    inputs: [
      { f: 1, type: 'key', button: 'right', phase: 'down' },
      { f: 60, type: 'key', button: 'a', phase: 'down' },
      { f: 80, type: 'key', button: 'a', phase: 'up' },
    ],
    setup,
    expect: (s, t) => {
      const w = t.world
      t.eq(countRises(s.trace), 1, '跳了一次')
      t.lt(Number(w.blackboard.get('py')), 196, '跳起后高于地面')
      t.truthy(controllerOf(w) !== undefined, '控制器可取回')
    },
  }),
  defineProbe({
    id: 'range_and_anim',
    ticks: 30,
    setup,
    expect: (_s, t) => {
      const m = level(t.world)
      const full: TileRange = tileRangeOf(m, { x: 0, y: 0, w: 400, h: 240 }, 0)
      t.eq(full, { c0: 0, c1: 25, r0: 0, r1: 15 }, '全图可见范围')
      t.eq(tileRangeOf(m, { x: 100, y: 100, w: 32, h: 32 }, 1), { c0: 5, c1: 10, r0: 5, r1: 10 }, '局部范围含 1 格 margin')
      t.eq(tileRangeOf(m, { x: 1000, y: 1000, w: 10, h: 10 }, 1), { c0: 61, c1: 25, r0: 61, r1: 15 }, '范围外 → 空区间（c0 > c1，循环不执行）')
      const anim = m.animations[2]!
      t.eq([tileAnimationFrame(anim, 0), tileAnimationFrame(anim, 199), tileAnimationFrame(anim, 200), tileAnimationFrame(anim, 399), tileAnimationFrame(anim, 400)], [2, 2, 2, 2, 2], '动画帧按毫秒循环')
      t.eq(t.world.blackboard.get('animFrame'), 2, 'HUD animFrame')
      const layerId = findTagged(t.world, 'layer')
      t.gt(layerId, 0, 'TileLayer 实体存在')
      const ld: TileLayerData | undefined = t.world.get(layerId, TileLayer)
      t.eq([ld?.map, ld?.layer], ['levels/level01', 'deco'], 'TileLayerData 指向地图 key 与图层名')
      t.eq(t.world.count(Position), 1 + 2 + Number(t.world.blackboard.get('rects')), 'Position 实体 = 玩家 + 金币 + 碰撞矩形')
    },
  }),

  // 金币真的能吃：把玩家放到第一枚金币上 → 碰撞 begin → despawn + coins +1（曾因玩家没有 Collider 永远配不上对）
  defineProbe({
    id: 'coin_pickup',
    ticks: 2,
    setup,
    expect: (_s, t) => {
      const w = t.world
      let coin = -1
      w.query(Tag, (id, tag) => {
        if (tag.value === 'coin' && coin < 0) coin = id
      })
      const player = findTagged(w, 'player')
      w.get(player, Position)!.x = w.get(coin, Position)!.x
      w.get(player, Position)!.y = w.get(coin, Position)!.y
      w.get(player, Position)!.px = w.get(coin, Position)!.x
      w.get(player, Position)!.py = w.get(coin, Position)!.y
      w.step()
      w.step()
      t.falsy(w.alive(coin), '08-tilemap：碰到即消失')
      t.eq(w.blackboard.get('coins'), 1, '08-tilemap：HUD coins +1')
      t.gt(t.collisionPairCount('player', 'coin'), 0, 'player × coin 碰撞对')
    },
  }),
]
