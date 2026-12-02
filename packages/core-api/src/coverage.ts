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
}

export interface IgnoreEntry {
  reason: string
  until: string
}

export interface CoverageResult {
  root: string
  modules: ModuleCoverage[]
  demos: DemoCoverage[]
  ok: boolean
}

export interface CoverageOptions {
  ignoreFile?: string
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
}

export function readDemoMeta(demoFile: string): { id: string; modules: string[]; title: string; includes: string[] } | null {
  const dir = dirname(demoFile)
  const id = dir.split(/[\\/]/).filter(Boolean).pop() ?? dir
  const text = readFileSync(demoFile, 'utf8')
  const sf = ts.createSourceFile(demoFile, text, ts.ScriptTarget.Latest, true)
  let modules: string[] | null = null
  let title = ''
  let includes: string[] = []
  const strings = (init: ts.Expression): string[] | null =>
    ts.isArrayLiteralExpression(init) ? init.elements.map((e) => (ts.isStringLiteral(e) ? e.text : '')).filter(Boolean) : null
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) {
      if (node.name.text === 'modules') modules = strings(node.initializer)
      if (node.name.text === 'includes') includes = strings(node.initializer) ?? []
      if (node.name.text === 'title' && ts.isStringLiteral(node.initializer)) title = node.initializer.text
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  if (!modules) return null
  return { id, modules, title, includes }
}

export function listDemos(root: string): DemoMeta[] {
  const demosRoot = join(root, 'demos')
  if (!existsSync(demosRoot)) return []
  const out: DemoMeta[] = []
  for (const d of readdirSync(demosRoot, { withFileTypes: true })) {
    if (!d.isDirectory()) continue
    const file = join(demosRoot, d.name, 'demo.ts')
    if (!existsSync(file)) continue
    const meta = readDemoMeta(file)
    if (meta) out.push({ id: meta.id, dir: join(demosRoot, d.name), modules: meta.modules, title: meta.title, includes: meta.includes })
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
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

export function computeCoverage(root: string, opts: CoverageOptions = {}): CoverageResult {
  const today = opts.today ?? new Date().toISOString().slice(0, 10)
  const ignore = readIgnore(opts.ignoreFile ?? join(root, 'demos', 'coverage.ignore.json'))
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
    modules.push({
      module: t.module,
      barrel: relative(root, t.barrel).split('\\').join('/'),
      owners,
      total: covered.length,
      covered: coveredCount,
      ignored: ignoredCount,
      ok: (owners.length > 0 || moduleIgnored) && covered.every((c) => c.coveredIn.length > 0 || c.ignored),
      exports: covered,
    })
  }

  const demoCov: DemoCoverage[] = demos.map((d) => {
    const exps = modules.filter((m) => d.modules.includes(m.module)).flatMap((m) => m.exports)
    return { id: d.id, dir: relative(root, d.dir).split('\\').join('/'), modules: d.modules, total: exps.length, covered: exps.filter((e) => e.coveredIn.length > 0).length, exports: exps }
  })

  return { root, modules, demos: demoCov, ok: modules.every((m) => m.ok) }
}

/** 写 demos/<id>/api.json（页面"API 覆盖"面板的数据源） */
export function writeApiJson(result: CoverageResult): string[] {
  const written: string[] = []
  for (const d of result.demos) {
    const dir = join(result.root, d.dir)
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'api.json')
    writeFileSync(file, JSON.stringify({ demo: d.id, modules: d.modules, total: d.total, covered: d.covered, exports: d.exports }, null, 2) + '\n')
    written.push(file)
  }
  return written
}

export function formatCoverage(result: CoverageResult): string {
  const lines = [`API coverage: ${result.ok ? '✓ 100%' : '✗ 未达标'}  (${result.modules.length} modules, ${result.demos.length} demos)`]
  for (const m of result.modules) {
    const mark = m.ok ? '✓' : '✗'
    const owners = m.owners.length > 0 ? m.owners.join(',') : '(无 demo 认领)'
    lines.push(`  ${mark} ${m.module}  ${m.covered}/${m.total}${m.ignored > 0 ? ` (+${m.ignored} ignored)` : ''}  ← ${owners}`)
    const wholeModuleIgnored = m.ignored > 0 && m.ignored === m.total
    if (wholeModuleIgnored) {
      lines.push(`      ~ 整模块豁免：${m.exports[0]?.ignoreReason ?? ''}`)
      continue
    }
    for (const e of m.exports) {
      if (e.coveredIn.length === 0 && !e.ignored) lines.push(`      · ${e.name} (${e.kind})`)
      else if (e.ignored) lines.push(`      ~ ${e.name} (${e.kind}) — 豁免：${e.ignoreReason ?? ''}`)
    }
  }
  for (const d of result.demos) lines.push(`  demo ${d.id}: ${d.covered}/${d.total}  [${d.modules.join(', ')}]`)
  return lines.join('\n')
}
