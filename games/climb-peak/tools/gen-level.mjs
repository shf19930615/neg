#!/usr/bin/env node
// climb-peak 关卡生成器：ASCII 画布 → data/levels/peak01.json（Tiled 导出格式，引擎 parseTiledMap 可读）。
// 用法：node games/climb-peak/tools/gen-level.mjs   （改画布后重跑；地图是数据，不是手工 JSON）
// 画布字符：# 地形（顶面自动草 / 雪，内部泥土 / 石头）  = 木板平台  o 金币  E 敌人  F 旗帜  P 出生点
//           c 云  b 灌木  f 花  g 草丛  r 石头  t 木牌（装饰 → deco 层，渲染成 forge 的 deco 精灵表帧）  . 空
// 分段（每段 30 列，方便对齐；拼起来每行必须正好 120 列）：
//   0–14   起点高原 + 1 格台阶（挡住第一只敌人的巡逻，教玩家跳）；最左一列是 5 格高的崖壁（往左走不出地图：满跳 56 px < 80 px）
//   15–33  两段坑（2 格 / 3 格宽）：短跳 / 满跳
//   34–52  四级台阶（每级 2 格高）→ 高原
//   53–77  五块木板平台（间隙 2 格、高低差 1–2 格）：连跳，掉下去 = 死
//   78–95  中段高原 + 两只被台阶隔开的敌人
//   96–119 五级台阶登顶（顶面雪），旗帜在 114 列
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const D = '.'.repeat(30)
const G = '#'.repeat(30)
const ROWS = [
  D + D + D + D,
  '........................c.....' + '............................c.' + D + '....c.........................',
  '......c.......................' + '......c.......................' + '..........c...................' + '..............c...............',
  '..............c...............' + '.................c............' + '.......................c......' + '........................o.co..',
  D + D + D + '.......................fF.g.br',
  D + D + D + '....................o.########',
  D + D + D + '..................gb.f########',
  D + D + D + '................o.############',
  D + D + '.....o.........o..............' + '..............gf..############',
  D + '..................o.o.........' + D + '............o.################',
  D + '.................b.E.g........' + 'o...===...o...===.............' + '..........gf.b################',
  D + '..............oo#######..o....' + D + '......gfob####################',
  '#' + '.............................' + '.............g..#######......=' + '==.......===..................' + '..........####################',
  '#........................oo...' + '..........oo###########.===...' + '...................ooo......oo' + '..oo..########################',
  '#..................oo.........' + '.........b..###########.......' + '...................gfbE.rg#f..' + 'Egb.fr########################',
  '#.....................o.......' + '........###############.......' + '..................############' + G,
  '#tPbf#.oooEgrb..g.....rb....gf' + 'E.br.rgf###############.......' + '..................############' + G,
  '###################..###...###' + '#######################.......' + '..................############' + G,
  '###################..###...###' + '#######################.......' + '..................############' + G,
  '###################..###...###' + '#######################.......' + '..................############' + G,
]

const WIDTH = 120
const HEIGHT = 20
const TILE = 16
const GID = { grass: 1, dirt: 2, stone: 3, snow: 4, plank: 5, coin: 30, enemy: 31, flag: 32, spawn: 33, decoBase: 20 }
const DECO = { c: 0, b: 1, f: 2, g: 3, r: 4, t: 5 }
const ITEM = { o: GID.coin, E: GID.enemy, F: GID.flag, P: GID.spawn }
const SNOW_ROW = 8 // 顶面在这一行及以上的地形 = 雪顶；石头过渡到第 12 行

// ── 校验画布 ────────────────────────────────────────────────────────────────
const problems = []
if (ROWS.length !== HEIGHT) problems.push(`行数 ${ROWS.length} ≠ ${HEIGHT}`)
ROWS.forEach((r, y) => {
  if (r.length !== WIDTH) problems.push(`第 ${y} 行长度 ${r.length} ≠ ${WIDTH}`)
  for (let x = 0; x < r.length; x++) {
    const ch = r[x]
    if (!'#.=oEFPcbfgrt'.includes(ch)) problems.push(`第 ${y} 行第 ${x} 列未知字符 "${ch}"`)
  }
})
const solid = (x, y) => x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT && '#='.includes(ROWS[y][x])
if (!solid(0, 17)) problems.push('起点高原不在预期位置')
if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}

// ── 分层 ─────────────────────────────────────────────────────────────────────
const cells = () => new Array(WIDTH * HEIGHT).fill(0)
const ground = cells()
const deco = cells()
const items = cells()
const spawn = { x: 2, y: 16 }
for (let y = 0; y < HEIGHT; y++) {
  for (let x = 0; x < WIDTH; x++) {
    const ch = ROWS[y][x]
    const i = y * WIDTH + x
    if (ch === '#') {
      const top = !solid(x, y - 1)
      ground[i] = top ? (y <= SNOW_ROW ? GID.snow : GID.grass) : y <= 12 ? GID.stone : GID.dirt
    } else if (ch === '=') ground[i] = GID.plank
    else if (ch in ITEM) {
      items[i] = ITEM[ch]
      if (ch === 'P') {
        spawn.x = x
        spawn.y = y
      }
      if (solid(x, y)) problems.push(`(${x},${y}) 的 "${ch}" 与地形重叠`)
    } else if (ch in DECO) {
      deco[i] = GID.decoBase + DECO[ch]
      if (solid(x, y)) problems.push(`(${x},${y}) 的装饰 "${ch}" 与地形重叠`)
    }
  }
}
if (items.filter((g) => g === GID.spawn).length !== 1) problems.push('出生点必须恰好 1 个')
if (items.filter((g) => g === GID.flag).length !== 1) problems.push('旗帜必须恰好 1 面')
if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}

const layer = (name, data) => ({ name, width: WIDTH, height: HEIGHT, data })
const map = {
  orientation: 'orthogonal',
  width: WIDTH,
  height: HEIGHT,
  tilewidth: TILE,
  tileheight: TILE,
  // tileset.image = forge 的 terrain 精灵表（5 帧横排：草顶 / 泥土 / 石头 / 雪顶 / 木板，每帧 16×16）：
  // render-pixi 的 TileLayer 按矩形切子纹理画贴图瓦片。items / deco 层的 gid（金币 30 等）只是标记、不画：图里只有 gid 1–5
  tilesets: [{ firstgid: 1, name: 'terrain', tilewidth: TILE, tileheight: TILE, tilecount: 5, columns: 5, image: 'terrain.png', imagewidth: TILE * 5, imageheight: TILE, margin: 0, spacing: 0 }],
  layers: [layer('ground', ground), layer('deco', deco), layer('items', items)],
}
const out = resolve(import.meta.dirname, '..', 'data', 'levels', 'peak01.json')
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, JSON.stringify(map, null, 1) + '\n')
const count = (g) => items.filter((v) => v === g).length
console.log(`✓ ${out}`)
console.log(`  ${WIDTH}×${HEIGHT} 格（${WIDTH * TILE}×${HEIGHT * TILE} px）· 金币 ${count(GID.coin)} · 敌人 ${count(GID.enemy)} · 旗帜 1 · 出生点 (${spawn.x},${spawn.y}) · 实心格 ${ground.filter(Boolean).length} · 装饰 ${deco.filter(Boolean).length}`)
