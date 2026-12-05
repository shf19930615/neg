import ts from 'typescript'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

/**
 * API 覆盖率强制：每个引擎模块 barrel 的每个导出，必须被"认领"该模块的 demo 源码触及。
 * - 枚举导出：TS 编译器 API（展开 export *，区分 value / type）
 * - 使用映射：demo 源码 AST 的标识符（类型位置的引用也算；属性访问只认 `import * as M from '@neg/...'` 的 M.Foo）
 * - 同一份数据喂三处：neg coverage（CLI）、demos/_shared/coverage.test.ts（vitest 闸门）、demo 页面的"API 覆盖"面板（api.json）
 */

export interface ExportInfo {
  module: string
  name: string
  kind: 'value' | 'type'
}

export interface ExportCoverage extends ExportInfo {
  coveredIn: string[]
  ignored: boolean
  ignoreReason?: string
}

export interface ModuleCoverage {
  module: string
  barrel: string
  owners: string[]
  total: number
  covered: number
  ignored: number
  /** 计划书（docs/api.plan.json）承诺的导出 */
  planned: string[]
  /** 计划里有、实际没有、也没声明改名的导出 —— 计划符合性门禁 */
  missing: string[]
  /** 计划名 → 实际名（刻意的改名必须写在这里） */
  renamed: Record<string, string>
  ok: boolean
  exports: ExportCoverage[]
}

export interface DemoCoverage {
  id: string
  dir: string
  modules: string[]
  total: number
  covered: number
  exports: ExportCoverage[]
  /** demo.ts 导出了 bots → 按计划必须有 design/constraints.ts */
  hasBots: boolean
  hasConstraints: boolean
  constraintsRequired: boolean
  ok: boolean
}

export interface IgnoreEntry {
  reason: string
  until: string
}

/** 计划书合同（docs/api.plan.json）：逐模块承诺的导出 + 刻意改名 + demo 规则 */
export interface ApiPlanModule {
  exports: string[]
  renamed?: Record<string, string>
  notes?: string
}

export interface ApiPlan {
  modules: Record<string, ApiPlanModule>
  demoRules?: { botsRequireConstraints?: string | boolean; constraintsExempt?: Record<string, string> }
}

export interface CoverageResult {
  root: string
  /** 计划合同路径（null = 没有合同，计划符合性检查跳过 —— 测试会要求它存在） */
  plan: string | null
  modules: ModuleCoverage[]
  demos: DemoCoverage[]
  ok: boolean
}

export interface CoverageOptions {
  ignoreFile?: string
  planFile?: string
  /** YYYY-MM-DD，用于判断豁免是否过期（测试注入） */
  today?: string
}

const PACKAGE_TARGETS: Array<{ module: string; barrel: string; tsconfig: string }> = [
  { module: '@neg/platform', barrel: 'packages/platform/src/index.ts', tsconfig: 'packages/platform/tsconfig.json' },
  { module: '@neg/render-pixi', barrel: 'packages/render-pixi/src/index.ts', tsconfig: 'packages/render-pixi/tsconfig.json' },
  { module: '@neg/content', barrel: 'packages/content/src/index.ts', tsconfig: 'packages/content/tsconfig.json' },
  { module: '@neg/content/vite', barrel: 'packages/content/src/vite.ts', tsconfig: 'packages/content/tsconfig.json' },
]

// ── 导出枚举 ─────────────────────────────────────────────────────────────────

function compilerOptions(tsconfigPath: string): ts.CompilerOptions {
  const cfg = ts.readConfigFile(tsconfigPath, ts.sys.readFile)
  const parsed = ts.parseJsonConfigFileContent(cfg.config ?? {}, ts.sys, dirname(tsconfigPath))
  return { ...parsed.options, noEmit: true, skipLibCheck: true }
}

/** barrel 的全部导出（展开 export *），按 symbol flags 区分 value / type */
export function listExports(barrel: string, options: ts.CompilerOptions): ExportInfo[] {
  const program = ts.createProgram({ rootNames: [barrel], options })
  const checker = program.getTypeChecker()
  const sf = program.getSourceFiles().find((f) => resolve(f.fileName) === resolve(barrel))
  if (!sf) throw new Error(`cannot load ${barrel}`)
  const modSym = checker.getSymbolAtLocation(sf)
  if (!modSym) return []
  const out: ExportInfo[] = []
  const seen = new Set<string>()
  for (const exp of checker.getExportsOfModule(modSym)) {
    if (exp.name === 'default' || seen.has(exp.name)) continue
    seen.add(exp.name)
    const sym = (exp.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(exp) : exp
    const typeOnly = (exp as { isTypeOnly?: boolean }).isTypeOnly === true || (sym.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias)) !== 0
    out.push({ module: '', name: exp.name, kind: typeOnly ? 'type' : 'value' })
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

// ── 使用映射 ─────────────────────────────────────────────────────────────────

/** 收集文件里引用的标识符 → 文件集合。排除：import 别名、声明名、对象字面量键、与导入无关对象的属性名、被局部声明遮蔽的名字 */
export function scanUsage(files: string[]): Map<string, Set<string>> {
  const usage = new Map<string, Set<string>>()
  const add = (name: string, file: string): void => {
    let set = usage.get(name)
    if (!set) usage.set(name, (set = new Set()))
    set.add(file)
  }
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    const nsImports = new Set<string>()
    const imported = new Set<string>()
    const declared = new Set<string>()
    const collect = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const spec = node.moduleSpecifier.text
        const nb = node.importClause?.namedBindings
        if (nb && ts.isNamespaceImport(nb) && spec.startsWith('@neg/')) nsImports.add(nb.name.text)
        if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) imported.add(el.name.text)
      }
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) declared.add(node.name.text)
      if (ts.isFunctionDeclaration(node) && node.name) declared.add(node.name.text)
      if (ts.isClassDeclaration(node) && node.name) declared.add(node.name.text)
      if (ts.isParameter(node) && ts.isIdentifier(node.name)) declared.add(node.name.text)
      if (ts.isBindingElement(node) && ts.isIdentifier(node.name)) declared.add(node.name.text)
      ts.forEachChild(node, collect)
    }
    collect(sf)
    const visit = (node: ts.Node): void => {
      if (ts.isImportSpecifier(node) || ts.isNamespaceImport(node) || ts.isExportSpecifier(node)) return
      if (ts.isPropertyAccessExpression(node)) {
        const expr = node.expression
        if (ts.isIdentifier(expr) && nsImports.has(expr.text)) add(node.name.text, file)
        else visit(expr)
        return
      }
      if (ts.isIdentifier(node)) {
        const p = node.parent
        const isDeclName =
          (ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p) || ts.isClassDeclaration(p) ||
            ts.isBindingElement(p) || ts.isPropertySignature(p) || ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p) ||
            ts.isInterfaceDeclaration(p) || ts.isTypeAliasDeclaration(p) || ts.isEnumDeclaration(p) || ts.isTypeParameterDeclaration(p) ||
            ts.isNamedImports(p) || ts.isImportClause(p)) && 'name' in p && (p as { name?: unknown }).name === node
        if (!isDeclName) {
          const shadowed = declared.has(node.text) && !imported.has(node.text)
          if (!shadowed) add(node.text, file)
        }
        return
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }
  return usage
}

// ── demo 发现（静态，不执行 demo.ts）────────────────────────────────────────

export interface DemoMeta {
  id: string
  dir: string
  modules: string[]
  title: string
  /** 额外计入覆盖率的源码文件（相对 demo 目录），如 harness demo 认领 _shared 里的壳 */
  includes: string[]
  hasBots: boolean
  hasConstraints: boolean
}

export function readDemoMeta(demoFile: string, opts: { requireModules?: boolean } = {}): { id: string; modules: string[]; title: string; includes: string[]; hasBots: boolean; hasConstraints: boolean } | null {
  const dir = dirname(demoFile)
  const id = dir.split(/[\\/]/).filter(Boolean).pop() ?? dir
  const text = readFileSync(demoFile, 'utf8')
  const sf = ts.createSourceFile(demoFile, text, ts.ScriptTarget.Latest, true)
  let modules: string[] | null = null
  let title = ''
  let includes: string[] = []
  let hasBots = false
  let hasConstraints = false
  const strings = (init: ts.Expression): string[] | null =>
    ts.isArrayLiteralExpression(init) ? init.elements.map((e) => (ts.isStringLiteral(e) ? e.text : '')).filter(Boolean) : null
  const visit = (node: ts.Node): void => {
    const name = ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node) ? node.name : undefined
    const key = name && ts.isIdentifier(name) ? name.text : ''
    if (key === 'bots') hasBots = true
    if (key === 'constraints') hasConstraints = true
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) {
      if (node.name.text === 'modules') modules = strings(node.initializer)
      if (node.name.text === 'includes') includes = strings(node.initializer) ?? []
      if (node.name.text === 'title' && ts.isStringLiteral(node.initializer)) title = node.initializer.text
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  if (!modules && opts.requireModules !== false) return null // 游戏不认领模块
  // 约束按约定也可以放 design/constraints.ts（loadProject 读取；demo.ts 不 import 它）
  if (!hasConstraints && existsSync(join(dir, 'design', 'constraints.ts'))) hasConstraints = true
  return { id, modules: modules ?? [], title, includes, hasBots, hasConstraints }
}

function listProjects(root: string, kind: 'demos' | 'games'): DemoMeta[] {
  const projectsRoot = join(root, kind)
  if (!existsSync(projectsRoot)) return []
  const out: DemoMeta[] = []
  for (const d of readdirSync(projectsRoot, { withFileTypes: true })) {
    if (!d.isDirectory()) continue
    const file = join(projectsRoot, d.name, 'demo.ts')
    if (!existsSync(file)) continue
    // 游戏不认领模块（modules 可省）；demo 必须认领
    const meta = readDemoMeta(file, { requireModules: kind === 'demos' })
    if (meta) out.push({ id: meta.id, dir: join(projectsRoot, d.name), modules: meta.modules, title: meta.title, includes: meta.includes, hasBots: meta.hasBots, hasConstraints: meta.hasConstraints })
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

export function listDemos(root: string): DemoMeta[] {
  return listProjects(root, 'demos')
}

/** games/<name>/demo.ts 的项目（neg new 脚手架产出；与 demo 同一份 DemoDef 契约，不要求 modules） */
export function listGames(root: string): DemoMeta[] {
  return listProjects(root, 'games')
}

function demoFiles(dir: string, includes: string[]): string[] {
  // demo 的全部源码都算：demo/bots/probes/view/content（L0）、web/*.ts（浏览器入口）、test/*.ts（Node 侧 API 的合法使用处）、design/
  const out: string[] = []
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === 'dist') continue
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile() && e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) out.push(p)
    }
  }
  walk(dir)
  for (const inc of includes) {
    const p = resolve(dir, inc)
    if (existsSync(p) && statSync(p).isFile()) out.push(p)
  }
  return out.sort()
}

// ── 计算 ─────────────────────────────────────────────────────────────────────

function readIgnore(file: string | undefined): Record<string, IgnoreEntry> {
  if (!file || !existsSync(file)) return {}
  return JSON.parse(readFileSync(file, 'utf8')) as Record<string, IgnoreEntry>
}

function expired(entry: IgnoreEntry, today: string): boolean {
  return !entry.until || entry.until < today
}

/** 计划合同：docs/api.plan.json。不存在 → null（计划符合性检查跳过） */
export function readPlan(file: string | undefined): ApiPlan | null {
  if (!file || !existsSync(file)) return null
  return JSON.parse(readFileSync(file, 'utf8')) as ApiPlan
}

export function computeCoverage(root: string, opts: CoverageOptions = {}): CoverageResult {
  const today = opts.today ?? new Date().toISOString().slice(0, 10)
  const ignore = readIgnore(opts.ignoreFile ?? join(root, 'demos', 'coverage.ignore.json'))
  const planFile = opts.planFile ?? join(root, 'docs', 'api.plan.json')
  const plan = readPlan(planFile)
  const demos = listDemos(root)
  const usageByDemo = new Map<string, Map<string, Set<string>>>()
  for (const d of demos) usageByDemo.set(d.id, scanUsage(demoFiles(d.dir, d.includes)))

  const engineSrc = join(root, 'packages', 'engine', 'src')
  const targets: Array<{ module: string; barrel: string; tsconfig: string }> = []
  if (existsSync(engineSrc)) {
    for (const d of readdirSync(engineSrc, { withFileTypes: true })) {
      if (d.isDirectory() && existsSync(join(engineSrc, d.name, 'index.ts'))) {
        targets.push({ module: d.name, barrel: join(engineSrc, d.name, 'index.ts'), tsconfig: join(root, 'packages', 'engine', 'tsconfig.json') })
      }
    }
  }
  for (const p of PACKAGE_TARGETS) if (existsSync(join(root, p.barrel))) targets.push({ ...p, barrel: join(root, p.barrel), tsconfig: join(root, p.tsconfig) })

  const modules: ModuleCoverage[] = []
  for (const t of targets) {
    const options = compilerOptions(t.tsconfig)
    const exports = listExports(t.barrel, options)
    const owners = demos.filter((d) => d.modules.includes(t.module)).map((d) => d.id)
    // 模块级豁免（"还没轮到的模块"）：键就是模块名
    const modIgn = ignore[t.module]
    const moduleIgnored = modIgn !== undefined && !expired(modIgn, today)
    const covered: ExportCoverage[] = exports.map((e) => {
      const ign = ignore[`${t.module}/${e.name}`] ?? (moduleIgnored ? modIgn : undefined)
      const ignored = ign !== undefined && !expired(ign, today)
      const coveredIn = owners.filter((id) => usageByDemo.get(id)?.has(e.name) === true)
      return { ...e, module: t.module, coveredIn, ignored, ignoreReason: ign?.reason }
    })
    const coveredCount = covered.filter((c) => c.coveredIn.length > 0).length
    const ignoredCount = covered.filter((c) => c.ignored).length
    // 计划符合性：计划书承诺的导出必须存在（或声明改名）
    const planMod = plan?.modules[t.module]
    const planned = planMod?.exports ?? []
    const renamed = planMod?.renamed ?? {}
    const names = new Set(exports.map((e) => e.name))
    const missing = planned.filter((n) => !names.has(n) && !(n in renamed))
    const badRenames = Object.entries(renamed).filter(([, to]) => !names.has(to)).map(([from, to]) => `${from}→${to}`)
    modules.push({
      module: t.module,
      barrel: relative(root, t.barrel).split('\\').join('/'),
      owners,
      total: covered.length,
      covered: coveredCount,
      ignored: ignoredCount,
      planned,
      missing: [...missing, ...badRenames],
      renamed,
      ok: (owners.length > 0 || moduleIgnored) && covered.every((c) => c.coveredIn.length > 0 || c.ignored) && missing.length === 0 && badRenames.length === 0,
      exports: covered,
    })
  }

  const rules = plan?.demoRules ?? {}
  const exempt = rules.constraintsExempt ?? {}
  const demoCov: DemoCoverage[] = demos.map((d) => {
    const exps = modules.filter((m) => d.modules.includes(m.module)).flatMap((m) => m.exports)
    const constraintsRequired = Boolean(rules.botsRequireConstraints) && d.hasBots && !(d.id in exempt)
    const ok = !constraintsRequired || d.hasConstraints
    return {
      id: d.id,
      dir: relative(root, d.dir).split('\\').join('/'),
      modules: d.modules,
      total: exps.length,
      covered: exps.filter((e) => e.coveredIn.length > 0).length,
      exports: exps,
      hasBots: d.hasBots,
      hasConstraints: d.hasConstraints,
      constraintsRequired,
      ok,
    }
  })

  return { root, plan: plan ? relative(root, planFile).split('\\').join('/') : null, modules, demos: demoCov, ok: modules.every((m) => m.ok) && demoCov.every((d) => d.ok) }
}

/** 写 demos/<id>/api.json（页面"API 覆盖"面板的数据源） */
export function writeApiJson(result: CoverageResult): string[] {
  const written: string[] = []
  for (const d of result.demos) {
    const dir = join(result.root, d.dir)
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'api.json')
    const planMissing = result.modules.filter((m) => d.modules.includes(m.module)).flatMap((m) => m.missing.map((n) => `${m.module}/${n}`))
    writeFileSync(file, JSON.stringify({ demo: d.id, modules: d.modules, total: d.total, covered: d.covered, exports: d.exports, planMissing, constraints: { has: d.hasConstraints, required: d.constraintsRequired } }, null, 2) + '\n')
    written.push(file)
  }
  return written
}

export const README_API_START = '<!-- neg:api:start -->'
export const README_API_END = '<!-- neg:api:end -->'

/** 单个 demo 的"API 覆盖"表（Markdown） */
export function formatApiTable(d: DemoCoverage): string {
  if (d.modules.length === 0) return '_集成 demo：不认领模块覆盖（每个模块的 API 由各自的 NN- demo 负责）。_' + '\n'
  const lines = ['| 模块 | 导出（✓ = 本 demo 触及；多 demo 共同认领的模块这里只显示本 demo 触及的部分） |', '|---|---|']
  for (const m of d.modules) {
    const exps = d.exports.filter((e) => e.module === m)
    const marks = exps.map((e) => `${e.coveredIn.includes(d.id) ? '✓' : '·'} ${e.name}${e.ignored ? '（豁免）' : ''}`)
    lines.push(`| \`${m}\` | ${marks.filter((x) => x.startsWith('✓')).length}/${exps.length}：${marks.join('、')} |`)
  }
  return lines.join('\n') + '\n'
}

/** 把"API 覆盖"表写进每个 demo 的 README（标记之间；没有标记则追加一节） */
export function writeReadmeTables(result: CoverageResult): string[] {
  const written: string[] = []
  for (const d of result.demos) {
    const file = join(result.root, d.dir, 'README.md')
    if (!existsSync(file)) continue
    const table = formatApiTable(d)
    const text = readFileSync(file, 'utf8')
    const block = `${README_API_START}\n## API 覆盖（由 \`neg coverage --write\` 生成，勿手改）\n\n${table}${README_API_END}`
    let next: string
    if (text.includes(README_API_START) && text.includes(README_API_END)) {
      const a = text.indexOf(README_API_START)
      const b = text.indexOf(README_API_END) + README_API_END.length
      next = text.slice(0, a) + block + text.slice(b)
    } else next = text.replace(/\s+$/, '') + '\n\n' + block + '\n'
    if (next !== text) writeFileSync(file, next)
    written.push(file)
  }
  return written
}

export function formatCoverage(result: CoverageResult): string {
  const lines = [`API coverage: ${result.ok ? '✓ 100%' : '✗ 未达标'}  (${result.modules.length} modules, ${result.demos.length} demos; 计划合同 ${result.plan ?? '无'})`]
  for (const m of result.modules) {
    const mark = m.ok ? '✓' : '✗'
    const owners = m.owners.length > 0 ? m.owners.join(',') : '(无 demo 认领)'
    const planMark = m.planned.length > 0 ? ` 计划 ${m.planned.length - m.missing.length}/${m.planned.length}` : ''
    lines.push(`  ${mark} ${m.module}  ${m.covered}/${m.total}${m.ignored > 0 ? ` (+${m.ignored} ignored)` : ''}${planMark}  ← ${owners}`)
    for (const x of m.missing) lines.push(x.includes('→') ? `      ✗ 计划改名目标不存在：${x}` : `      ✗ 计划里有、实际没有：${x}（实现它，或在 docs/api.plan.json 写 renamed / notes）`)
    const wholeModuleIgnored = m.ignored > 0 && m.covered === 0
    if (wholeModuleIgnored) {
      lines.push(`      ~ 整模块豁免：${m.exports[0]?.ignoreReason ?? ''}`)
      continue
    }
    for (const e of m.exports) {
      if (e.coveredIn.length > 0) continue
      if (e.ignored) lines.push(`      ~ ${e.name} (${e.kind}) — 豁免：${e.ignoreReason ?? ''}`)
      else lines.push(`      · ${e.name} (${e.kind})`)
    }
  }
  for (const d of result.demos) {
    const c = d.constraintsRequired ? (d.hasConstraints ? 'constraints ✓' : '✗ 有 bots 但没有 design/constraints.ts') : ''
    lines.push(`  ${d.ok ? ' ' : '✗'} demo ${d.id}: ${d.covered}/${d.total}  [${d.modules.join(', ')}]${c ? `  ${c}` : ''}`)
  }
  return lines.join('\n')
}
