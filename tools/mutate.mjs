#!/usr/bin/env node
// 变异测试（mutation testing）：对"必须正确"的四处源码逐个制造变异，看测试能不能抓住 —— 证明测试不是"跑过了"而是"会红"。
//   目标：collision/collision.ts（窄相 / 事件 / 射线）、physics/physics.ts（扫掠 / 单向 / 移动平台）、core/rng.ts、core/hash.ts
//   变异：算符翻转（+ − * / %）、边界比较翻转（< ⇄ <=、> ⇄ >=）、等式取反（=== ⇄ !==）、逻辑连接（&& ⇄ ||）、布尔取反、数字字面量 +1
//   两层杀手：① engine 单元测试（直接跑源码，不用 build）；② 没抓住 → 快速重建 engine（dist 用变异后的源码）→ 认领它的 demo / 游戏的 probe 测试（走 dist + tsx 加载项目）
//   两层都没抓住的，再用全部 engine 测试复核一次（变异可能被别的测试文件覆盖 → 归到①），仍是绿的才算幸存者
//   两层都没抓住 = 幸存者。对照 docs/mutation-baseline.json（{ 文件: { 变异 id: 为什么可以放过 } }）：出现新的幸存者 → 退出 1；基线里不再幸存的 → 提示删掉。
// 用法：node tools/mutate.mjs [--file collision|physics|rng|hash] [--limit n] [--list] [--write-baseline]
//   --write-baseline：把这次的幸存者写进 docs/mutation-baseline.json，每条按规则自动归类（equivalent / degenerate / boundary / margin / unclassified）——
//   归类只是起点：人要逐条看一遍，把真正的测试缺口补成测试后再从基线删掉（基线里的条目被抓住时会提示删）。
// 不在 pnpm check 里（一次完整跑十几分钟）：pnpm verify:mutation。跑完一定恢复源码并完整重建 engine（finally）。
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

const ROOT = resolve(import.meta.dirname, '..')
const OUT = join(ROOT, 'reports', 'mutation')
const BASELINE = join(ROOT, 'docs', 'mutation-baseline.json')
const VITEST = join(ROOT, 'node_modules', 'vitest', 'vitest.mjs')
const TSUP = join(ROOT, 'packages', 'engine', 'node_modules', 'tsup', 'dist', 'cli-default.js')
const ENGINE_SRC = join(ROOT, 'packages', 'engine', 'src', 'collision', 'collision.ts')

/** 目标 → 源码 + 第一层测试 + 第二层测试（demo / 游戏的 probe 测试文件） */
const TARGETS = {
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

/** 列出一个源码文件里的全部变异点：{ id, start, end, original, mutant }（id = 行:原文→变异） */
export function enumerateMutants(source, fileName) {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true)
  const out = []
  const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1
  const visit = (node) => {
    const start = node.getStart(sf)
    if (SWAP.has(node.kind)) {
      const original = node.getText(sf)
      out.push({ id: `${lineOf(start)}:${original}→${SWAP.get(node.kind)}`, start, end: node.getEnd(), original, mutant: SWAP.get(node.kind) })
    } else if (ts.isNumericLiteral(node)) {
      const original = node.getText(sf)
      out.push({ id: `${lineOf(start)}:${original}→+1`, start, end: node.getEnd(), original, mutant: `(${original} + 1)` })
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

// ── 幸存者归类（--write-baseline 用）：按变异种类 + 所在行的写法给出理由；只是起点，人要复核 ──────────────
// kind：equivalent（数学等价）/ degenerate（只在退化输入下不同）/ boundary（恰好相等的边界：测试缺口）/ margin（查询余量：性能路径）/
//       tolerance（skin / 容差内的像素差）/ unused（默认值或字段没有被任何测试读到）/ unclassified（未归类：真正的测试缺口）
export function classifyMutant(id, lineText) {
  const kind = id.slice(id.indexOf(':') + 1)
  const raw = lineText ?? ''
  const t = (raw.split('//')[0] ?? '').trim()
  const literal = kind.split('→')[0] ?? ''
  const num = /^(\d+(e-\d+)?|0x[0-9a-f]+|0\.\d+)→\+1$/.test(kind)
  if (/^\d+(e-\d+)?→\+1$/.test(kind) && /(\| 0|\+ 0|- 0|\?\? 0|: 0\b|= 0$|, 0\)|\(0\))/.test(t)) return { kind: 'equivalent', reason: '0 的扰动落在 | 0 / + 0 / ?? 0 / 兜底 0 这类占位上：对偶数 x | 0 与 x | 1 相同、+ 0 与 − 0 只关系 −0 的消除、?? 0 只在字段缺失时用到 —— 行为不变' }
  if (/^[-+]→[+-]$/.test(kind) && /\+ 0[,} ]/.test(t)) return { kind: 'equivalent', reason: 'x + 0 与 x − 0 相同（这里只是为了消掉 −0）' }
  if (/^false→true$/.test(kind) && /^private \w+_ = false|^export const \w+ = defineComponent|^\s{2}(grounded|hittingWall|hittingCeiling|buffer|coyote|drop): false/.test(raw.trim())) return { kind: 'equivalent', reason: '初值 / 组件默认值在第一次被读到之前就被 move() → mirror() 覆盖：不可观测' }
  if (/^true→false$/.test(kind) && /this\.grounded_ = true$/.test(t) && /^\s{6}\S/.test(raw)) return { kind: 'equivalent', reason: '向下被挡的那一支把 grounded 置 true，但同一 tick 末尾 probeGround（dy ≥ 0）会再探一次地面并置 true：删掉它结果一样' }
  if (num && /^(1e-9|1e-12|4294967296|0x811c9dc5|0x9e3779b9|0x01000193|0x1f|0x2e|0\.15|0\.5|0\.01|0xffffffff)$/.test(literal)) return { kind: /^(0\.15|0\.5|0\.01|0xffffffff)$/.test(literal) ? 'unused' : 'degenerate', reason: /^(0\.15|0\.5|0\.01|0xffffffff)$/.test(literal) ? '配置默认值（穿单时长 / 探地深度 / 俯视控制器的 skin 与掩码）：现有测试要么显式传参、要么只在默认值 ±1 内结果相同' : '常数扰动只在退化输入下不同（d ∈ [1e-9, 2e-9)、next() 恰好等于阈值）：两层测试没有这种输入，也不该有' }
  if (/^[<>]=?→[<>]=?$/.test(kind)) return { kind: 'boundary', reason: '边界比较（< ⇄ <=）：只在恰好相等（贴面 / 相切 / 恰好在面上 / 恰好 maxDist / 恰好 0 速度）时分支不同；现有的贴面 / 相切测试没覆盖到这一处' }
  if (/^\*→\/$/.test(kind) && /sign/.test(t)) return { kind: 'equivalent', reason: 'sign ∈ {−1, 1}：乘与除结果相同' }
  if (num && /skin|RIDE_TOLERANCE = 2|top = p\.y - h \/ 2|left = p\.x - w \/ 2|right = p\.x \+ w \/ 2|y: p\.y \+ this\.opts\.skin \+ 0\.5|gap <= 0 \? rr/.test(t)) return { kind: 'tolerance', reason: 'skin / 乘坐容差 / 探地深度 / 半尺寸的 ±1：差值在 skin（0.01）～ 1 px 的容差里，现有断言的接触位置都不是容差边缘' }
  if (/^[/*]→[*/]$/.test(kind) && /const h[wh] = .*shape === 'aabb' \? .*\.\w \/ 2 : .*\.r/.test(t)) return { kind: 'margin', reason: '宽相包围盒的半宽 / 半高（boundsOf / queryCollidersImpl）：插入与查询用同一个函数算，算错也一致，候选集只变大不漏 —— 性能路径，不是正确性；窄相仍用精确几何' }
  if ((/^[/*]→[/*]$/.test(kind) || /^[-+]→[+-]$/.test(kind) || num) && /boundsOf|private solids\(dx = 0|radius \+ 2|Math\.min\(p\.[xy], p\.[xy] \+ d[xy]\)|Math\.max\(p\.[xy], p\.[xy] \+ d[xy]\)|- hw - 2|- hh - 2|\+ hw \+ 2|\+ hh \+ 2|- r$|\+ r$|rect = \{|RIDE_TOLERANCE \+ 1|tolerance \+ 1|w: RIDE_TOLERANCE|h: RIDE_TOLERANCE|w: x1 - x0/.test(t)) return { kind: 'margin', reason: '查询余量 / 包围盒：候选查询的插入与查询用同一个函数算，余量只要 ≥ 0 候选集一样；乘坐判定的 + 1 容差只在脚底恰好在容差边缘时不同 —— 性能 / 容差路径，不是正确性' }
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

// ── 主流程（只在直接执行时跑；被 import 时只导出 enumerateMutants / classifyMutant）──────────────
const args = process.argv.slice(2)
const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
const flag = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const only = flag('--file')
const limit = Number(flag('--limit') ?? Infinity)
const list = args.includes('--list')
const writeBaseline = args.includes('--write-baseline')
const fromLog = flag('--from-log')
const names = only ? [only] : Object.keys(TARGETS)
if (isMain && only && !TARGETS[only]) {
  console.error(`unknown target ${only}; known: ${Object.keys(TARGETS).join(', ')}`)
  process.exit(1)
}
if (!existsSync(ENGINE_SRC)) throw new Error(`engine source not found: ${ENGINE_SRC}`)
mkdirSync(OUT, { recursive: true })
const baselineRaw = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {}
const baseline = baselineRaw.files ?? baselineRaw // 新格式 { files: { file: { id: { kind, reason } } } }；兼容旧的 { file: { id: reason } }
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
  // 前提：真源码下两层测试都是绿的，否则变异结果没有意义
  if (!runVitest(t.unit)) throw new Error(`${name}: 真源码下 engine 单元测试不是绿的 —— 先修测试`)
  if (!runVitest(t.demo)) throw new Error(`${name}: 真源码下 demo / 游戏 probe 测试不是绿的 —— 先 build 再跑`)

  const started = Date.now()
  const selected = mutants.slice(0, limit)
  const survivors = []
  let killedByUnit = 0
  let killedByDemo = 0
  try {
    for (let i = 0; i < selected.length; i++) {
      const m = selected[i]
      writeFileSync(file, applyMutant(original, m))
      let killedBy = null
      if (!runVitest(t.unit)) killedBy = 'unit'
      if (!killedBy) {
        quickRebuild()
        if (!runVitest(t.demo.slice(0, 1))) killedBy = 'demo' // 第二层先只跑认领它的那个 demo（省时间）；幸存者复核时再跑全部
      }
      if (killedBy === 'unit') killedByUnit++
      else if (killedBy === 'demo') killedByDemo++
      else survivors.push(m.id)
      process.stdout.write(`\r  ${name}: ${i + 1}/${selected.length}  单元抓住 ${killedByUnit}  demo 抓住 ${killedByDemo}  幸存 ${survivors.length}      `)
    }
  } finally {
    writeFileSync(file, original)
    fullRebuild()
  }
  process.stdout.write('\n')
  // 幸存者复核：全部 engine 测试（变异可能被别的测试文件覆盖 → 归到①）+ 全部 demo / 游戏 probe；仍绿才是真幸存者
  const confirmed = []
  let rechecked = 0
  for (const id of survivors) {
    const m = selected.find((x) => x.id === id)
    writeFileSync(file, applyMutant(original, m))
    let caughtBy = null
    if (!runVitest(['packages/engine/test'])) caughtBy = 'unit'
    else {
      quickRebuild()
      if (!runVitest(t.demo)) caughtBy = 'demo'
    }
    writeFileSync(file, original)
    rechecked++
    if (caughtBy === 'unit') killedByUnit++
    else if (caughtBy === 'demo') killedByDemo++
    else confirmed.push(id)
    process.stdout.write(`\r  ${name}: 复核 ${rechecked}/${survivors.length}  真幸存 ${confirmed.length}      `)
  }
  fullRebuild()
  process.stdout.write('\n')
  survivors.length = 0
  survivors.push(...confirmed)
  const fresh = survivors.filter((id) => !known.has(id))
  // 过期 = 这次真的跑了（--limit 之外的不算）且被抓住了的基线条目
  const selectedIds = new Set(selected.map((m) => m.id))
  const gone = [...known].filter((id) => selectedIds.has(id) && !survivors.includes(id))
  newSurvivors += fresh.length
  stale += gone.length
  report[t.file] = { target: name, mutants: selected.length, killedByUnit, killedByDemo, survivors, fresh, gone, seconds: Math.round((Date.now() - started) / 1000) }
  console.log(`${name}: ${selected.length} 个变异 · 单元测试抓住 ${killedByUnit} · demo probe 抓住 ${killedByDemo} · 幸存 ${survivors.length}（基线内 ${survivors.length - fresh.length}）· ${report[t.file].seconds}s`)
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
  let unclassified = 0
  // --from-log：日志里每个目标一段（"<target>: N 个变异 · …" 之后是 "✗ 新幸存者 <id>" 行）
  const survivorsByFile = Object.fromEntries(Object.entries(report).map(([file, r]) => [file, r.survivors]))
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
      const c = classifyMutant(id, src[line - 1] ?? '')
      entries[id] = c
    }
    files[file] = entries
    unclassified += Object.values(entries).filter((c) => c.kind === 'unclassified').length
  }
  const wrapped = {
    $comment: '变异测试（pnpm verify:mutation）登记的幸存者：两层测试（engine 单元 → demo probe）都没抓住的变异。每条带 kind：equivalent（数学等价）/ degenerate（只在退化输入下不同）/ boundary（恰好相等的边界：测试缺口）/ margin（查询余量，性能路径）/ unclassified（未归类：真正的测试缺口，下一轮先补）。新幸存者不在基线里 → 退出 1；基线里的条目被抓住 → 提示删掉。由 node tools/mutate.mjs --write-baseline 生成（只写本次跑过的目标），人复核后提交。',
    unclassified,
    files,
  }
  const prev = existsSync(BASELINE) ? (JSON.parse(readFileSync(BASELINE, 'utf8')).files ?? {}) : {}
  writeFileSync(BASELINE, JSON.stringify({ ...wrapped, files: { ...prev, ...files } }, null, 1) + '\n')
  console.log('基线已写入 ' + BASELINE + '（未归类 ' + unclassified + ' 条 —— 它们是真正的测试缺口，请逐条看）')
}
const total = Object.values(report).reduce((a, r) => a + r.mutants, 0)
const killed = Object.values(report).reduce((a, r) => a + r.killedByUnit + r.killedByDemo, 0)
console.log(`\n变异 ${total} · 抓住 ${killed}（${total ? Math.round((killed / total) * 1000) / 10 : 100}%）· 新幸存者 ${newSurvivors} · 基线过期 ${stale}  → reports/mutation/mutation.json`)
if (stale > 0) console.log('基线里有过期条目：它们现在被抓住了，删掉后变异分数才会诚实。')
if (newSurvivors > 0) {
  console.log('结论：有变异两层测试都没抓住 —— 要么补测试杀死它，要么写进 docs/mutation-baseline.json 并说明为什么可以放过。')
  process.exit(1)
}
console.log('结论：每个变异至少被一层测试抓住（或是在基线里登记过的）。')
}
