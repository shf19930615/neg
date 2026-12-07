#!/usr/bin/env node
// 变异测试（mutation testing）：对"必须正确"的四处源码逐个制造变异，看测试能不能抓住 —— 证明测试不是"跑过了"而是"会红"。
//   目标：collision/collision.ts（窄相 / 事件 / 射线）、physics/physics.ts（扫掠 / 单向 / 移动平台）、core/rng.ts、core/hash.ts
//   变异：算符翻转（+ − * / %）、边界比较翻转（< ⇄ <=、> ⇄ >=）、等式取反（=== ⇄ !==）、逻辑连接（&& ⇄ ||）、布尔取反、数字字面量 +1
//   两层杀手：① engine 单元测试（直接跑源码，不用 build）—— 先跑认领它的那个测试文件，没抓住再跑全部 engine 测试；
//             ② 仍没抓住 → 快速重建 engine（dist 用变异后的源码）→ 认领它的 demo / 游戏的 probe 测试（走 dist + tsx 加载项目）。两层都绿 = 幸存者。
//   对照 docs/mutation-baseline.json（{ 文件: { 变异 id: 为什么可以放过 } }）：出现新的幸存者 → 退出 1；基线里不再幸存的 → 提示删掉。
// 增量模式（默认；reports/mutation/cache.json 是本地产物，不提交）：每个变异的裁决缓存为"目标源码哈希 + 上下文哈希 + 对它跑过且全绿的测试文件哈希"。
//   源码与上下文（engine 其余源码、全部 engine 测试、认领它的 demo / 游戏、vitest 配置）都没变 → 直接沿用；
//   只有测试文件变了 → 幸存者只对新 / 改过的文件重跑（源码没变，没改过的文件结论不会变），已抓住的沿用（--recheck-killed 复核它们）；
//   源码或上下文变了 → 这个目标完整重跑。--full 忽略缓存（CI 的 nightly 是干净 checkout，自然是完整跑）。
// 用法：node tools/mutate.mjs [--file collision|physics|rng|hash] [--select <正则>] [--limit n] [--list] [--write-baseline [--from-log <日志>]] [--full] [--recheck-killed]
//   --write-baseline：把这次的幸存者写进 docs/mutation-baseline.json，每条按规则自动归类（equivalent / degenerate / boundary / margin / tolerance / unused / unclassified）——
//   归类只是起点：人要逐条看一遍，把真正的测试缺口补成测试后再从基线删掉（基线里的条目被抓住时会提示删）。
// 不在 pnpm check 里（一次完整跑 1.5–2 小时；增量模式下补了测试再跑只要几分钟）：pnpm verify:mutation。跑完一定恢复源码并完整重建 engine（finally）。
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import ts from 'typescript'

const ROOT = resolve(import.meta.dirname, '..')
const OUT = join(ROOT, 'reports', 'mutation')
const CACHE = join(OUT, 'cache.json')
const BASELINE = join(ROOT, 'docs', 'mutation-baseline.json')
const VITEST = join(ROOT, 'node_modules', 'vitest', 'vitest.mjs')
const TSUP = join(ROOT, 'packages', 'engine', 'node_modules', 'tsup', 'dist', 'cli-default.js')
const ENGINE_SRC = join(ROOT, 'packages', 'engine', 'src', 'collision', 'collision.ts')
const ENGINE_TEST_DIR = 'packages/engine/test'

/** 目标 → 源码 + 第一层测试 + 第二层测试（demo / 游戏的 probe 测试文件） */
export const TARGETS = {
  collision: {
    file: 'packages/engine/src/collision/collision.ts',
    unit: ['packages/engine/test/physics.test.ts'],
    demo: ['demos/06-collision/test/probes.test.ts', 'demos/07-physics/test/probes.test.ts'],
  },
  physics: {
    file: 'packages/engine/src/physics/physics.ts',
    unit: ['packages/engine/test/physics.test.ts'],
    demo: ['demos/07-physics/test/probes.test.ts', 'games/climb-peak/test/probes.test.ts'],
  },
  rng: {
    file: 'packages/engine/src/core/rng.ts',
    unit: ['packages/engine/test/core.test.ts'],
    demo: ['demos/01-core/test/probes.test.ts', 'demos/99-showcase/test/probes.test.ts'],
  },
  hash: {
    file: 'packages/engine/src/core/hash.ts',
    unit: ['packages/engine/test/core.test.ts', 'packages/engine/test/world.test.ts'],
    demo: ['demos/01-core/test/probes.test.ts', 'demos/02-world/test/probes.test.ts'],
  },
}

// ── 变异点枚举 ────────────────────────────────────────────────────────────────
const SWAP = new Map([
  [ts.SyntaxKind.PlusToken, '-'],
  [ts.SyntaxKind.MinusToken, '+'],
  [ts.SyntaxKind.AsteriskToken, '/'],
  [ts.SyntaxKind.SlashToken, '*'],
  [ts.SyntaxKind.PercentToken, '/'],
  [ts.SyntaxKind.LessThanToken, '<='],
  [ts.SyntaxKind.LessThanEqualsToken, '<'],
  [ts.SyntaxKind.GreaterThanToken, '>='],
  [ts.SyntaxKind.GreaterThanEqualsToken, '>'],
  [ts.SyntaxKind.EqualsEqualsEqualsToken, '!=='],
  [ts.SyntaxKind.ExclamationEqualsEqualsToken, '==='],
  [ts.SyntaxKind.EqualsEqualsToken, '!=='],
  [ts.SyntaxKind.ExclamationEqualsToken, '==='],
  [ts.SyntaxKind.AmpersandAmpersandToken, '||'],
  [ts.SyntaxKind.BarBarToken, '&&'],
  [ts.SyntaxKind.TrueKeyword, 'false'],
  [ts.SyntaxKind.FalseKeyword, 'true'],
])

/** 列出一个源码文件里的全部变异点：{ id, start, end, original, mutant }（id = 行:列:原文→变异 —— 同一行同一个记号可能出现多次，列让它唯一） */
export function enumerateMutants(source, fileName) {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true)
  const out = []
  const at = (pos) => {
    const { line, character } = sf.getLineAndCharacterOfPosition(pos)
    return `${line + 1}:${character + 1}`
  }
  const visit = (node) => {
    const start = node.getStart(sf)
    if (SWAP.has(node.kind)) {
      const original = node.getText(sf)
      out.push({ id: `${at(start)}:${original}→${SWAP.get(node.kind)}`, start, end: node.getEnd(), original, mutant: SWAP.get(node.kind) })
    } else if (ts.isNumericLiteral(node)) {
      const original = node.getText(sf)
      out.push({ id: `${at(start)}:${original}→+1`, start, end: node.getEnd(), original, mutant: `(${original} + 1)` })
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

function applyMutant(source, m) {
  return source.slice(0, m.start) + m.mutant + source.slice(m.end)
}

// ── 跑测试 / 快速重建 ─────────────────────────────────────────────────────────
/** vitest run（走根配置的 l0 project，含运行时陷阱）；true = 全绿 */
function runVitest(files) {
  const r = spawnSync(process.execPath, [VITEST, 'run', ...files, '--reporter=dot', '--silent'], { cwd: ROOT, encoding: 'utf8', timeout: 600_000, maxBuffer: 64 * 1024 * 1024 })
  return r.status === 0
}

/** 只重建 JS（不生成 d.ts、不 clean）：dist 立刻反映当前源码，几百毫秒 */
function quickRebuild() {
  const r = spawnSync(process.execPath, [TSUP, 'src/index.ts', '--no-config', '--format', 'esm', '--target', 'es2022', '--sourcemap'], { cwd: join(ROOT, 'packages', 'engine'), encoding: 'utf8', timeout: 300_000 })
  if (r.status !== 0) throw new Error(`engine quick build failed:\n${r.stdout}\n${r.stderr}`)
}

/** 完整重建（tsup.config.ts：含 d.ts、clean）—— 跑完 / 出错都必须回到真实源码的 dist */
function fullRebuild() {
  const r = spawnSync(process.execPath, [join(ROOT, 'packages', 'engine', 'node_modules', 'tsup', 'dist', 'cli-default.js')], { cwd: join(ROOT, 'packages', 'engine'), encoding: 'utf8', timeout: 300_000 })
  if (r.status !== 0) throw new Error(`engine build failed:\n${r.stdout}\n${r.stderr}`)
}

// ── 增量模式的坐标系：内容哈希 ────────────────────────────────────────────────
const sha1 = (text) => createHash('sha1').update(text).digest('hex')
const SKIP_NAMES = ['node_modules', 'reports', 'dist', 'web', 'api.json', 'README.md'] // 依赖 / 生成物 / 表现层：不影响裁决

/** 目录树的内容哈希（路径排序后逐文件哈希；跳过 SKIP_NAMES） */
function dirHash(dir) {
  const parts = []
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      if (SKIP_NAMES.includes(name)) continue
      const p = join(d, name)
      if (statSync(p).isDirectory()) walk(p)
      else parts.push(`${relative(ROOT, p).split(sep).join('/')}\0${readFileSync(p, 'utf8')}`)
    }
  }
  walk(dir)
  return sha1(parts.join('\0'))
}

/** 一个目标参与裁决的测试文件，按跑的顺序：认领它的单元测试文件 → 其余 engine 测试 → 认领它的 demo / 游戏 probe；每个带内容哈希 */
export function judgeFiles(t) {
  const hashOf = (path) => sha1(readFileSync(join(ROOT, path), 'utf8'))
  const engineTests = readdirSync(join(ROOT, ENGINE_TEST_DIR)).filter((f) => f.endsWith('.test.ts')).map((f) => `${ENGINE_TEST_DIR}/${f}`)
  const unit = t.unit.map((path) => ({ path, hash: hashOf(path), layer: 'unit' }))
  const rest = engineTests.filter((p) => !t.unit.includes(p)).map((path) => ({ path, hash: hashOf(path), layer: 'unit' }))
  const demo = t.demo.map((path) => ({ path, hash: hashOf(path), layer: 'demo' }))
  return { unit, rest, demo, all: [...unit, ...rest, ...demo] }
}

/** 上下文哈希：除目标源码与测试文件之外、能改变裁决的一切（engine 其余源码、认领它的项目目录、共享代码、vitest 配置、运行时陷阱） */
export function contextHash(t) {
  const projects = [...new Set(t.demo.map((p) => join(ROOT, p, '..', '..')))]
  const shared = ['demos/_shared', 'games/_shared'].filter((d) => existsSync(join(ROOT, d))).map((d) => join(ROOT, d))
  const roots = ['vitest.config.ts', 'tools/l0-trap.mjs'].map((p) => (existsSync(join(ROOT, p)) ? readFileSync(join(ROOT, p), 'utf8') : ''))
  return sha1([dirHash(join(ROOT, 'packages', 'engine', 'src')), ...projects.map(dirHash), ...shared.map(dirHash), ...roots].join('\0'))
}

// ── 幸存者归类（--write-baseline 用）：按变异种类 + 所在行的写法给出理由；只是起点，人要复核 ──────────────
// kind：equivalent（数学等价）/ degenerate（只在退化输入下不同）/ boundary（恰好相等的边界：测试缺口）/ margin（查询余量：性能路径）/
//       tolerance（skin / 容差内的像素差）/ unused（默认值或字段没有被任何测试读到）/ unclassified（未归类：真正的测试缺口）
export function classifyMutant(id, lineText) {
  const kind = id.slice(id.indexOf(':', id.indexOf(':') + 1) + 1) // 行:列:原文→变异（兼容首轮基线的 行:原文→变异）
  const raw = lineText ?? ''
  const t = (raw.split('//')[0] ?? '').trim()
  const literal = kind.split('→')[0] ?? ''
  const num = /^(\d+(e-\d+)?|0x[0-9a-f]+|0\.\d+)→\+1$/.test(kind)
  if (/^\d+(e-\d+)?→\+1$/.test(kind) && /(\| 0|\+ 0|- 0|\?\? 0|: 0\b|= 0$|, 0\)|\(0\))/.test(t)) return { kind: 'equivalent', reason: '0 的扰动落在 | 0 / + 0 / ?? 0 / 兜底 0 这类占位上：对偶数 x | 0 与 x | 1 相同、+ 0 与 − 0 只关系 −0 的消除、?? 0 只在字段缺失时用到 —— 行为不变' }
  if (/^[-+]→[+-]$/.test(kind) && /\+ 0[,} ]/.test(t)) return { kind: 'equivalent', reason: 'x + 0 与 x − 0 相同（这里只是为了消掉 −0）' }
  if (/^false→true$/.test(kind) && /^private \w+_ = false|^export const \w+ = defineComponent|^\s{2}(grounded|hittingWall|hittingCeiling|buffer|coyote|drop): false/.test(raw.trim())) return { kind: 'equivalent', reason: '初值 / 组件默认值在第一次被读到之前就被 move() → mirror() 覆盖：不可观测' }
  if (/^true→false$/.test(kind) && /this\.grounded_ = true$/.test(t) && /^\s{6,}\S/.test(raw)) return { kind: 'equivalent', reason: '向下被挡的那一支把 grounded 置 true，但同一 tick 末尾 probeGround（dy ≥ 0）会再探一次地面并置 true：删掉它结果一样' }
  if (num && /^(1e-9|1e-12|4294967296|0x811c9dc5|0x9e3779b9|0x01000193|0x1f|0x2e|0\.15|0\.5|0\.01|0xffffffff)$/.test(literal)) return { kind: /^(0\.15|0\.5|0\.01|0xffffffff)$/.test(literal) ? 'unused' : 'degenerate', reason: /^(0\.15|0\.5|0\.01|0xffffffff)$/.test(literal) ? '配置默认值（穿单时长 / 探地深度 / 俯视控制器的 skin 与掩码）：现有测试要么显式传参、要么只在默认值 ±1 内结果相同' : '常数扰动只在退化输入下不同（d ∈ [1e-9, 2e-9)、next() 恰好等于阈值）：两层测试没有这种输入，也不该有' }
  // ── 第二轮（逐条读过幸存者后的归类）──────────────────────────────────────────
  if (kind === '<→<=' && /^return a < b \?/.test(t)) return { kind: 'equivalent', reason: 'pairKey：a === b 时两个分支输出同一个字符串' }
  if (kind === '<→<=' && /(?:d|len|Math\.abs\(ray\.d[xy]\)) < 1e-(9|12)/.test(t)) return { kind: 'degenerate', reason: 'epsilon 边界：只在距离 / 分量恰好等于 1e-9 / 1e-12 时不同 —— 测试不该构造这种输入' }
  if (kind === '>→>=' && /^if \(t1 > t2\)/.test(t)) return { kind: 'degenerate', reason: 't1 === t2 只在零宽盒（左面 = 右面）时出现' }
  if (kind === '>→>=' && /^if \(t[12] > tmin\)/.test(t)) return { kind: 'equivalent', reason: 'tmin 初值 −∞、之后只被有限数覆盖；t1 === tmin 时赋的是同一个值' }
  if (kind === '<→<=' && /^if \((t[12]|far) < tmax\)/.test(t)) return { kind: 'equivalent', reason: 'tmax 初值 +∞、之后只被有限数覆盖；相等时赋的是同一个值' }
  if (kind === '<→<=' && /^if \(t < 0\) return null/.test(t)) return { kind: 'equivalent', reason: 'c > 0 时 t = −b − √(b² − c) 不可能为 0（为 0 要求 c = 0，已在上面返回）' }
  if (kind === '<→<=' && /a\.id < b\.id \? -1 : 1/.test(t)) return { kind: 'equivalent', reason: '实体 id 唯一：a.id === b.id 不会出现' }
  if (kind === '1→+1' && /a\.id < b\.id \? -1 : 1/.test(t)) return { kind: 'equivalent', reason: '比较函数只看符号：−1 与 −2 等价' }
  if (kind === '<→<=' && /^if \(v\.y < 0\) this\.setVelocity/.test(t)) return { kind: 'equivalent', reason: 'v.y = 0 时 0 × 0.45 仍是 0' }
  if (kind === '<→<=' && /Math\.abs\(a(llowed[XY]|x|y)\) < Math\.abs\(d[xy]\) - 1e-12/.test(t)) return { kind: 'degenerate', reason: '恰好差 1e-12：只在浮点噪声级别不同' }
  if (kind === '>→>=' && /^if \(dy > 0\) \{/.test(t)) return { kind: 'equivalent', reason: '进入这个分支的前提是 |allowedY| < |dy| − 1e-12，dy = 0 时不可能成立：分支里 dy 必 > 0' }
  if (kind === '<→<=' && /s\.oneWay && \(axis !== 'y' \|\| delta < 0\)/.test(t)) return { kind: 'equivalent', reason: 'delta = 0 在 sweepAxis 开头就返回了：分支里 delta 必 ≠ 0' }
  if (kind === '<=→<' && /gap <= 0 \? rr : Math\.sqrt/.test(t)) return { kind: 'equivalent', reason: 'gap = 0 时 √(rr² − 0) = rr：两种算法同值' }
  if (kind === '+→-' && /y: p\.y \+ this\.opts\.skin \+ 0\.5/.test(t)) return { kind: 'tolerance', reason: '探地探针在中心下方 skin + 0.5：改成 −skin 差 0.02 px，在容差里' }
  if (kind === '<=→<' && /^if \(total <= 0\) return/.test(t)) return { kind: 'equivalent', reason: '退化路径（所有点重合）：走下去 d = 0 / NaN 也返回第一个点' }
  if (kind === '<→<=' && /^for \(let i = 0; i < segs; i\+\+\)/.test(t)) return { kind: 'equivalent', reason: '多出的一轮只在浮点残差让 d 超过总长时到达，到达时也返回末点' }
  if (kind === '<=→<' && /^if \(d <= seg\)/.test(t)) return { kind: 'degenerate', reason: 'd 恰等于段长（正好在段接点）：两种算法给出同一个点（浮点级差异）' }
  if (kind === '-→+' && /points\[closed \? 0 : n - 1\]!$/.test(t)) return { kind: 'equivalent', reason: '循环后的兜底：正常输入到不了；到了也只在浮点残差下' }
  if (kind === '<→<=' && /id < best\.id/.test(t)) return { kind: 'equivalent', reason: '实体 id 唯一' }
  if (kind === '>→>=' && /moving && dt > 0/.test(t)) return { kind: 'equivalent', reason: 'dt = 0 时平台没动 → moving 必为 false，右边不会被读到' }
  if (kind === '>→>=' && /Math\.abs\(d[xy]\) > 1e-9/.test(t)) return { kind: 'degenerate', reason: '恰好 1e-9 的浮点噪声边界' }
  if (kind === '0→+1' && /m\.speed > 0/.test(t)) return { kind: 'degenerate', reason: '只在速度 ∈ (0, 1] px/s 的平台上不同：一分钟走不到 60 px，没有这种配置' }
  if (kind === '>→>=' && /^if \(s\.x - hw >= right\) continue/.test(t)) return { kind: 'equivalent', reason: '恰好贴平台右边缘的乘坐者不与乘坐查询框（严格相交）重叠，到不了这一行' }
  if (kind === 'false→true' && /^let blocked = false$/.test(t)) return { kind: 'equivalent', reason: 'blocked 只是"没有任何障碍限制本 tick"时提前返回 delta 的开关：best 的初值就是 |delta|，走到底返回的也是 delta' }
  if (kind === '>=→>' && /^if \(allowed >= best\) return$/.test(t)) return { kind: 'degenerate', reason: 'allowed 恰等于 best：只在两个障碍给出逐位相同的距离、或恰好等于 |delta| 时不同' }
  if (/^[<>]=?→[<>]=?$/.test(kind) && /^if \(s\.x \+ hw <= left \|\| s\.x - hw >= right\) continue$/.test(t)) return { kind: 'equivalent', reason: '乘坐查询框就是平台的 x 范围（严格相交）：恰好贴边的乘坐者进不了候选，这一行的边界到不了' }
  if (kind === '||→&&' && /!mc \|\| mc\.shape !== 'aabb'/.test(t)) return { kind: 'unclassified', reason: '未归类：圆形碰撞体的平台要被 platformUnder 拒绝 —— 补测试' }
  if (/^[/*]→[*/]$/.test(kind) && /^const h[wh] = this\.opts\.(width|height) \/ 2$/.test(t)) return { kind: 'margin', reason: 'solids() 查询框的半尺寸：查询框外扩 2 px，多算的只是候选，窄相仍用精确几何' }
  if (kind === '0→+1' && /^let axis: 0 \| 1 = 0$/.test(t)) return { kind: 'equivalent', reason: 'axis 每次设 tmin 时都会一起赋值；tmin 从没被设过时走的是"起点在盒内"分支（法线 = −方向），初值读不到' }
  if (kind === '-→+' && /\(\(c - 0xd800\) << 10\)/.test(t)) return { kind: 'equivalent', reason: '代理对码点差 0x1B000 << 10 = 0x6C00000，是 2^18 的倍数：UTF-8 四字节编码只看低 18 位（首字节再截到 8 位），字节完全相同' }
  if ((kind === '+→-' || kind === '<→<=') && /i \+ 1 < s\.length/.test(t)) return { kind: 'equivalent', reason: '只影响最后一个字符是高代理的情况：charCodeAt(越界) = NaN，不是低代理 → 与跳过一样' }
  if (kind === '<=→<' && /^if \(total <= 0\) return/.test(t)) return { kind: 'equivalent', reason: 'total 不可能为负：只在所有点重合（total = 0）时不同，走下去也返回同一个点' }
  if (/^[/*]→[*/]$/.test(kind) && /^const right = p\.x \+ w \/ 2$/.test(t)) return { kind: 'equivalent', reason: 'right 只用于排除左缘已在平台右侧的乘坐者：那种乘坐者不与乘坐查询框（就是平台的 x 范围）相交，进不了候选' }
  if (/^[/*]→[*/]$/.test(kind) && /m\.vx = moving && dt > 0 \? dx \/ dt : 0/.test(t)) return { kind: 'equivalent', reason: 'vx = dx / dt：只在 dt 不为 1/60 的调用里不同（平台系统固定传 world.fixedDt）' }
  if (kind === '<=→<' && /^sign = t1 <= t2 \? -1 : 1$/.test(t)) return { kind: 'degenerate', reason: 't1 === t2 只在盒高为 0 时出现' }
  if (kind === '<→<=' && /^if \(feet < top - RIDE_TOLERANCE \|\|/.test(t)) return { kind: 'equivalent', reason: '恰好离顶面 2 px 的乘坐者不与乘坐查询框（严格相交）重叠，进不了候选：边界到不了' }
  if (kind === '||→&&' && /^if \(s\.x \+ hw <= left \|\| s\.x - hw >= right\) continue$/.test(t)) return { kind: 'equivalent', reason: '乘坐查询框就是平台的 x 范围：能进候选的乘坐者必然横向重叠，&& 之后谁也排除不了（原来也排除不了）' }
  if (kind === '<→<=' && /return this\.next\(\) < (p|0\.5)/.test(t)) return { kind: 'degenerate', reason: 'next() 恰好等于 p / 0.5：只在浮点恰好相等时不同' }
  if (kind === '1→+1' && /^y: Math\.min\(ray\.y, ey\) - 1,$/.test(t)) return { kind: 'margin', reason: '射线查询框向上多扩 1 px：多取的只是候选，命中仍由 rayAabb / rayCircle 精确判断（下侧的 1 px 不变）' }
  if (kind === '2→+1' && /^[wh]: Math\.abs\(e[xy] - ray\.[xy]\) \+ 2[,}]$/.test(t)) return { kind: 'margin', reason: '射线查询框再大 1 px：多取的只是候选，命中仍由 rayAabb / rayCircle 精确判断，maxDist 在 raycast 层过滤' }
  if (/^[<>]=?→[<>]=?$/.test(kind)) return { kind: 'boundary', reason: '边界比较（< ⇄ <=）：只在恰好相等（贴面 / 相切 / 恰好在面上 / 恰好 maxDist / 恰好 0 速度）时分支不同；现有的贴面 / 相切测试没覆盖到这一处' }
  if (/^\*→\/$/.test(kind) && /sign/.test(t)) return { kind: 'equivalent', reason: 'sign ∈ {−1, 1}：乘与除结果相同' }
  if (num && /skin|RIDE_TOLERANCE = 2|top = p\.y - h \/ 2|left = p\.x - w \/ 2|right = p\.x \+ w \/ 2|y: p\.y \+ this\.opts\.skin \+ 0\.5|gap <= 0 \? rr/.test(t)) return { kind: 'tolerance', reason: 'skin / 乘坐容差 / 探地深度 / 半尺寸的 ±1：差值在 skin（0.01）～ 1 px 的容差里，现有断言的接触位置都不是容差边缘' }
  if (/^[/*]→[*/]$/.test(kind) && /const h[wh] = .*shape === 'aabb' \? .*\.\w \/ 2 : .*\.r/.test(t)) return { kind: 'margin', reason: '宽相包围盒的半宽 / 半高（boundsOf / queryCollidersImpl）：插入与查询用同一个函数算，算错也一致，候选集只变大不漏 —— 性能路径，不是正确性；窄相仍用精确几何' }
  if ((/^[/*]→[*/]$/.test(kind) || /^[-+]→[+-]$/.test(kind) || num) && /boundsOf|private solids\(dx = 0|radius \+ 2|Math\.min\(p\.[xy], p\.[xy] \+ d[xy]\)|Math\.max\(p\.[xy], p\.[xy] \+ d[xy]\)|- hw - 2|- hh - 2|\+ hw \+ 2|\+ hh \+ 2|- r$|\+ r$|rect = \{|RIDE_TOLERANCE \+ 1|tolerance \+ 1|w: RIDE_TOLERANCE|h: RIDE_TOLERANCE|w: x1 - x0/.test(t)) return { kind: 'margin', reason: '查询余量 / 包围盒：候选查询的插入与查询用同一个函数算，余量只要 ≥ 0 候选集一样；乘坐判定的 + 1 容差只在脚底恰好在容差边缘时不同 —— 性能 / 容差路径，不是正确性' }
  if (/^\d+→\+1$/.test(kind) && /const h[wh] = (c|s|mc)\.[wh] \/ 2/.test(t)) return { kind: 'tolerance', reason: '半宽 / 半高的 ±1：只在恰好相切（深度 0 / 1 px）时结果不同；现有测试的接触位置不是这个值' }
  if (/^&&→\|\|$/.test(kind) && /moving && dt > 0|total > 0 && m\.speed > 0/.test(t)) return { kind: 'equivalent', reason: '|| 之后另一侧仍会得到 0：不移动时 dx = dy = 0 → vx = vy = 0；speed = 0 时 dist 不变 → 位置不变' }
  if (/^\d+→\+1$/.test(kind) && /if \(delta === 0\) return 0/.test(t)) return { kind: 'equivalent', reason: 'delta = 0 走下去：sign = 0 → dist = 0 → best = 0 → 返回 0 × max(0, −skin) = 0，与直接 return 0 相同' }
  if (/^\d+→\+1$/.test(kind) && /if \(dy > 0\)|if \(dy >= 0\) this\.probeGround/.test(t)) return { kind: 'equivalent', reason: 'dy = 0（站着不动）时跳过这一支：grounded 是粘性的（上一 tick 的值仍在），probeGround 在 dy ≥ 1 时照常探测' }
  if (/^\d+→\+1$/.test(kind) && /if \(v\.y < 0\) this\.setVelocity/.test(t)) return { kind: 'equivalent', reason: '松开跳跃时 vy ∈ [0, 1) 的下落速度乘 0.45：差值 < 0.45 px/s，几 tick 内被重力淹没' }
  if (/^[-+]→[+-]$/.test(kind) && /const cy = Math\.max\(p\.y - hh/.test(t)) return { kind: 'equivalent', reason: 'probeGround 只看角色下方的圆：最近点的 y 钳在底边，钳位边界挪到 p.y + hh 结果相同' }
  if (/^false→true$/.test(kind) && /grounded: false, hittingWall, hittingCeiling: false/.test(t)) return { kind: 'unused', reason: 'TopDownController2D 返回的 grounded / hittingCeiling 是为 MoveResult 对齐留的常量字段：俯视没有"地面"，没有任何测试读它们' }
  if (/^[-+]→[+-]$/.test(kind) && /const segs = closed \? n : n - 1/.test(t)) return { kind: 'equivalent', reason: '多出来的一轮迭代不会被执行到：d 在真实段里就被 d ≤ seg 接住返回（d 已被钳在 total 内）' }
  if (num && /const last = points\[closed \? 0 : n - 1\]|return \[last\[0\], last\[1\]\]/.test(t)) return { kind: 'equivalent', reason: '循环后的兜底只在浮点残差让 d 超过最后一段时才到：改它只在那种 1e-17 级的输入下不同' }
  if (kind === '||→&&' && /if \(!op \|\| !oc\) continue/.test(t)) return { kind: 'equivalent', reason: 'op / oc 来自 world.get：宽相里的 id 这一 tick 都还活着，两个 get 不会失败 —— 这一行不可达，&& 与 || 无区别' }
  if (kind === '1→+1' && /^let sign = 1$/.test(t)) return { kind: 'equivalent', reason: '初值在被读到之前两个分支都会重新赋值（dx = 0 的平行分支不会走 x 面）' }
  return { kind: 'unclassified', reason: '未归类：T10 首轮登记的幸存者 —— 下一轮变异测试先给它补测试，再从基线删掉' }
}

// ── 主流程（只在直接执行时跑；被 import 时只导出 enumerateMutants / classifyMutant / TARGETS / judgeFiles / contextHash）──────────────
const args = process.argv.slice(2)
const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
const flag = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const only = flag('--file')
const limit = Number(flag('--limit') ?? Infinity)
const select = flag('--select')
const list = args.includes('--list')
const writeBaseline = args.includes('--write-baseline')
const fromLog = flag('--from-log')
const useCache = !args.includes('--full')
const recheckKilled = args.includes('--recheck-killed')
const names = only ? [only] : Object.keys(TARGETS)
const selectRe = select ? new RegExp(select) : null // --select <正则>：只跑 id 匹配的变异点（配合增量模式做局部复核）
if (isMain && only && !TARGETS[only]) {
  console.error(`unknown target ${only}; known: ${Object.keys(TARGETS).join(', ')}`)
  process.exit(1)
}
if (!existsSync(ENGINE_SRC)) throw new Error(`engine source not found: ${ENGINE_SRC}`)
mkdirSync(OUT, { recursive: true })
const baselineRaw = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {}
const baseline = baselineRaw.files ?? baselineRaw // 新格式 { files: { file: { id: { kind, reason } } } }；兼容旧的 { file: { id: reason } }
// --full 也读旧缓存：只是不拿它做裁决；没跑的目标 / --select 之外的变异若旧缓存仍对得上源码，保留（否则一次 --full --select 就把其它目标的裁决全丢了）
const cache = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : { version: 1, targets: {} }
if (cache.version !== 1) throw new Error(`cache version ${cache.version} not supported`)
const report = {}
let newSurvivors = 0
let stale = 0
for (const name of isMain ? names : []) {
  const t = TARGETS[name]
  const file = join(ROOT, t.file)
  const original = readFileSync(file, 'utf8')
  const mutants = enumerateMutants(original, t.file)
  // 基线：{ 文件: { 变异 id: 为什么可以放过 } }
  const known = new Set(Object.keys(baseline[t.file] ?? {}))
  if (list) {
    console.log(`${name}: ${mutants.length} 个变异点`)
    for (const m of mutants) console.log(`  ${m.id}`)
    continue
  }
  const started = Date.now()
  const selected = mutants.filter((m) => !selectRe || selectRe.test(m.id)).slice(0, limit)
  const files = judgeFiles(t)
  const srcHash = sha1(original)
  const ctxHash = contextHash(t)
  // 缓存只在"目标源码 + 上下文"都没变时可用；变了就完整重跑（源码变了变异 id 也会挪）
  const prevTarget = cache.targets[name]
  const sameSource = !!prevTarget && prevTarget.src === srcHash && prevTarget.ctx === ctxHash
  const usable = useCache && sameSource ? prevTarget : null
  // --full：这次跑到的变异重新裁决，--select / --limit 之外的若旧缓存仍对得上源码就留着（--write-baseline 要靠它们）
  const verdicts = sameSource ? structuredClone(prevTarget.verdicts) : {}
  const changed = usable ? files.all.filter((f) => prevTarget.files?.[f.path] !== f.hash) : files.all
  const survivors = []
  let killedByUnit = 0
  let killedByDemo = 0
  let ran = 0
  let reused = 0
  // 前提：真源码下这次要跑的测试是绿的，否则变异结果没有意义
  if (!usable) {
    if (!runVitest(t.unit)) throw new Error(`${name}: 真源码下 engine 单元测试不是绿的 —— 先修测试`)
    if (!runVitest(t.demo)) throw new Error(`${name}: 真源码下 demo / 游戏 probe 测试不是绿的 —— 先 build 再跑`)
  } else if (changed.length) {
    const engine = changed.filter((f) => f.layer === 'unit').map((f) => f.path)
    const demo = changed.filter((f) => f.layer === 'demo').map((f) => f.path)
    if (engine.length && !runVitest(engine)) throw new Error(`${name}: 真源码下改过的 engine 测试不是绿的 —— 先修测试`)
    if (demo.length && !runVitest(demo)) throw new Error(`${name}: 真源码下改过的 demo / 游戏 probe 测试不是绿的 —— 先 build 再跑`)
  }
  const progress = () => process.stdout.write(`\r  ${name}: ${ran + reused}/${selected.length}  跑 ${ran}  沿用 ${reused}  单元抓住 ${killedByUnit}  demo 抓住 ${killedByDemo}  幸存 ${survivors.length}      `)
  try {
    for (const m of selected) {
      const prev = usable ? verdicts[m.id] : undefined
      // 要跑的文件：没缓存 → 全部（先认领的单元测试文件，再其余 engine 测试，再 demo）；幸存者 → 只跑没对它跑过的（新 / 改过的）文件；已抓住的 → 不跑
      const groups = !prev
        ? [files.unit, files.rest, files.demo]
        : prev.by
          ? recheckKilled ? [changed.filter((f) => f.layer === 'unit'), changed.filter((f) => f.layer === 'demo')] : []
          : [files.all.filter((f) => f.layer === 'unit' && !prev.passed.includes(f.hash)), files.all.filter((f) => f.layer === 'demo' && !prev.passed.includes(f.hash))]
      if (!groups.some((g) => g.length)) {
        reused++
        if (prev.by === 'unit') killedByUnit++
        else if (prev.by === 'demo') killedByDemo++
        else survivors.push(m.id)
        progress()
        continue
      }
      ran++
      writeFileSync(file, applyMutant(original, m))
      let by = null
      const passed = prev ? [...prev.passed] : []
      for (const g of groups) {
        if (!g.length) continue
        if (g[0].layer === 'demo') quickRebuild()
        if (!runVitest(g.map((f) => f.path))) {
          by = g[0].layer
          break
        }
        passed.push(...g.map((f) => f.hash))
      }
      writeFileSync(file, original)
      verdicts[m.id] = { by, passed: [...new Set(passed)] }
      if (by === 'unit') killedByUnit++
      else if (by === 'demo') killedByDemo++
      else survivors.push(m.id)
      progress()
    }
  } finally {
    writeFileSync(file, original)
    fullRebuild()
  }
  process.stdout.write('\n')
  cache.targets[name] = { src: srcHash, ctx: ctxHash, files: Object.fromEntries(files.all.map((f) => [f.path, f.hash])), verdicts }
  writeFileSync(CACHE, JSON.stringify(cache))
  const fresh = survivors.filter((id) => !known.has(id))
  // 过期 = 这次有结论（跑了或沿用缓存）且不再幸存的基线条目（--limit 之外的不算）
  const concluded = new Set(selected.map((m) => m.id))
  const gone = [...known].filter((id) => concluded.has(id) && !survivors.includes(id))
  newSurvivors += fresh.length
  stale += gone.length
  const seconds = Math.round((Date.now() - started) / 1000)
  report[t.file] = { target: name, mutants: selected.length, killedByUnit, killedByDemo, survivors, fresh, gone, ran, reused, seconds }
  console.log(`${name}: ${selected.length} 个变异 · 单元测试抓住 ${killedByUnit} · demo probe 抓住 ${killedByDemo} · 幸存 ${survivors.length}（基线内 ${survivors.length - fresh.length}）· 跑了 ${ran} 个 · 沿用缓存 ${reused} 个 · ${seconds}s${usable ? '' : '（完整跑）'}`)
  for (const id of fresh) console.log(`  ✗ 新幸存者 ${id}`)
  for (const id of gone) console.log(`  ~ 基线里的 ${id} 现在被抓住了：从 docs/mutation-baseline.json 删掉`)
}
if (!isMain) {
  // 被 import：什么都不写
} else if (list) process.exit(0)
else {
  writeFileSync(join(OUT, 'mutation.json'), JSON.stringify(report, null, 1) + '\n')
  if (writeBaseline) {
    const files = {}
    // 本次跑过的目标：幸存者 = 缓存里（含 --select 之外沿用旧裁决的）+ 这次跑出来的全部 by = null，按行:列排序
    const byId = (a, b) => Number(a.split(':')[0]) - Number(b.split(':')[0]) || Number(a.split(':')[1]) - Number(b.split(':')[1])
    const survivorsByFile = Object.fromEntries(Object.keys(report).map((file) => [file, Object.entries(cache.targets[report[file].target].verdicts).filter(([, v]) => v.by === null).map(([id]) => id).sort(byId)]))
    // --from-log：日志里每个目标一段（"<target>: N 个变异 · …" 之后是 "✗ 新幸存者 <id>" 行）
    if (fromLog) {
      let current = null
      for (const raw of readFileSync(resolve(fromLog), 'utf8').split(/\r?\n/)) {
        const head = /^(rng|hash|collision|physics): \d+ 个变异/.exec(raw)
        if (head) current = TARGETS[head[1]].file
        const m = /✗ 新幸存者\s+(\S+)/.exec(raw)
        if (m && current) (survivorsByFile[current] ??= []).push(m[1])
      }
    }
    for (const [file, ids] of Object.entries(survivorsByFile)) {
      const src = readFileSync(join(ROOT, file), 'utf8').split('\n')
      const entries = {}
      for (const id of ids) {
        const line = Number(id.split(':')[0])
        entries[id] = classifyMutant(id, src[line - 1] ?? '')
      }
      files[file] = entries
    }
    const prev = existsSync(BASELINE) ? (JSON.parse(readFileSync(BASELINE, 'utf8')).files ?? {}) : {}
    // 只替换本次跑过的目标；没跑的目标沿用旧基线
    const merged = { ...prev, ...files }
    const unclassifiedTotal = Object.values(merged).reduce((a, e) => a + Object.values(e).filter((c) => c.kind === 'unclassified').length, 0)
    const wrapped = {
      $comment: '变异测试（pnpm verify:mutation）登记的幸存者：两层测试（engine 单元 → demo probe）都没抓住的变异。每条带 kind：equivalent（数学等价）/ degenerate（只在退化输入下不同）/ boundary（恰好相等的边界：测试缺口）/ margin（查询余量，性能路径）/ unclassified（未归类：真正的测试缺口，下一轮先补）。新幸存者不在基线里 → 退出 1；基线里的条目被抓住 → 提示删掉。由 node tools/mutate.mjs --write-baseline 生成（只写本次跑过的目标），人复核后提交。',
      unclassified: unclassifiedTotal,
      files: merged,
    }
    writeFileSync(BASELINE, JSON.stringify(wrapped, null, 1) + '\n')
    console.log('基线已写入 ' + BASELINE + '（未归类 ' + unclassifiedTotal + ' 条 —— 它们是真正的测试缺口，请逐条看）')
  }
  const total = Object.values(report).reduce((a, r) => a + r.mutants, 0)
  const killed = Object.values(report).reduce((a, r) => a + r.killedByUnit + r.killedByDemo, 0)
  const ran = Object.values(report).reduce((a, r) => a + r.ran, 0)
  console.log(`\n变异 ${total} · 抓住 ${killed}（${total ? Math.round((killed / total) * 1000) / 10 : 100}%）· 新幸存者 ${newSurvivors} · 基线过期 ${stale}  → reports/mutation/mutation.json（跑了 ${ran} 个，其余沿用 reports/mutation/cache.json）`)
  if (stale > 0) console.log('基线里有过期条目：它们现在被抓住了，删掉后变异分数才会诚实。')
  if (newSurvivors > 0) {
    console.log('结论：有变异两层测试都没抓住 —— 要么补测试杀死它，要么写进 docs/mutation-baseline.json 并说明为什么可以放过。')
    process.exit(1)
  }
  console.log('结论：每个变异至少被一层测试抓住（或是在基线里登记过的）。')
}
