#!/usr/bin/env node
import { existsSync, readFileSync, mkdirSync, copyFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { Command, InvalidArgumentError } from 'commander'
import {
  computeCoverage, defaultSceneKey, formatCoverage, formatDemoProbeReport, getScene, inspectRun, listDemos, listProject, loadProject,
  replayRecord, runDemoProbes, runHeadless, simulate, validateConstraints, writeApiJson, writeReadmeTables,
  type ListKind, type ValidationResultLike,
} from '@neg/core-api'
import { latestReport, readReport, writeJson, writeSimulateReport, writeValidationGate, writeValidationReport } from './reports'
import { baselinePath, diffPath, diffPng, shotName } from './visual-diff'
import { registerAssetsCommand } from './assets-command'
import { registerFontCommand } from './font-command'
import { formatStress, runStress, stressTargets } from './stress'
import { formatShip, runShip } from './ship'
import { demoUrl, pageUrl, startDevServer } from './dev'
import { inRepoProject, repoProjectRoot, resolveProject, type ProjectRef } from './project'
import { listGames } from '@neg/core-api'
import { spawnSync } from 'node:child_process'
import { formatHealth, launchChromium, takeScreenshot } from './screenshot'

/**
 * neg —— AI 与终端共用的命令行。所有命令输出单行 JSON（--pretty 美化）；出错 stderr {"error"} 并退出 1。
 * 与 MCP server 共用 @neg/core-api，两边行为不分叉。
 * 项目定位：--demo <id> / --game <id>（仓库内的多页项目 demos/、games/）或 --project <dir>（任意目录，含 neg init 生成的仓库外项目）。
 */

const LIST_KINDS: (ListKind | 'games')[] = ['scenes', 'bots', 'components', 'systems', 'stages', 'data', 'constraints', 'templates', 'probes', 'demos', 'games']

/** 本 CLI 所在的引擎仓库根（new / init 的脚手架脚本在 <root>/tools/）：按 CLI 自己的位置找，与 --root / cwd 无关（仓库外项目也用得到） */
const ENGINE_ROOT = resolve(import.meta.dirname, '..', '..', '..')

interface GlobalOpts {
  root: string
  project?: string
  demo?: string
  /** games/ 下的游戏 id（覆盖 --demo） */
  game?: string
  /** 对 games/ 项目而不是 demos/（dev / screenshot / visual-diff / stress / probe --all / ship） */
  games: boolean
  pretty: boolean
}

const program = new Command()
program
  .name('neg')
  .description('neg — AI-first 2D game engine: headless tooling')
  .version('0.1.0')
  .option('-r, --root <dir>', 'repo root (demos/, reports/, docs/)', process.env['NEG_ROOT'] ?? process.cwd())
  .option('-p, --project <dir>', 'project directory: a repo demo/game dir, or any external project made with `neg init` (overrides --demo)', process.env['NEG_PROJECT'])
  .option('-d, --demo <id>', 'demo (or game with --games) id under <root>/demos|games')
  .option('--game <id>', 'game id under <root>/games')
  .option('--games', 'operate on games/ (the games made with the engine) instead of demos/')
  .option('--pretty', 'pretty-print JSON output')

const opts = (): GlobalOpts => program.opts<GlobalOpts>()

function emit(value: unknown): void {
  const o = opts()
  console.log(JSON.stringify(value, null, o.pretty ? 2 : 0))
}

function intArg(v: string): number {
  const n = Number(v)
  if (!Number.isInteger(n)) throw new InvalidArgumentError(`expected an integer, got "${v}"`)
  return n
}

function projectDir(o: GlobalOpts): string {
  if (o.project) return resolve(o.project)
  if (o.game) return resolve(o.root, 'games', o.game)
  if (o.demo || o.games) return resolve(o.root, o.games ? 'games' : 'demos', o.demo ?? (() => { throw new Error('provide --demo <id> / --game <id> or --project <dir>') })())
  throw new Error('provide --demo <id> / --game <id> or --project <dir>')
}

function projectRoot(o: GlobalOpts): 'demos' | 'games' {
  return o.games || o.game ? 'games' : 'demos'
}

/** 单个项目的坐标（vite 根 / 页面 / 报告目录）：仓库内的 demo / 游戏，或 --project 指向的任意目录 */
function projectRef(o: GlobalOpts): ProjectRef {
  return resolveProject(o.root, projectDir(o))
}

/** reports.* 系列函数收的是"根"（内部再拼 reports/）：仓库内一个仓库一份，仓库外项目就是项目目录本身 */
function reportRoot(o: GlobalOpts, ref: ProjectRef): string {
  return ref.kind === 'external' ? ref.dir : o.root
}

async function main(): Promise<void> {
  // ── list ─────────────────────────────────────────────────────────────────
  program
    .command('list')
    .description('List scenes / bots / components / systems / stages / data / constraints / templates / probes / demos')
    .argument('<kind>', `one of: ${LIST_KINDS.join(' | ')}`, (v) => {
      if (!LIST_KINDS.includes(v as ListKind)) throw new InvalidArgumentError(`kind must be one of ${LIST_KINDS.join(', ')}`)
      return v as ListKind
    })
    .option('--scene <name>', 'scene for systems/components')
    .action(async (kind: ListKind, local: { scene?: string }) => {
      const o = opts()
      if ((kind as string) === 'games') return emit(listGames(o.root))
      if (kind === 'demos') {
        if (o.project || o.demo || o.game) {
          const p = await loadProject(projectDir(o))
          return emit(listProject(p, 'demos'))
        }
        return emit(listDemos(o.root))
      }
      const p = await loadProject(projectDir(o))
      emit(listProject(p, kind, local.scene ?? defaultSceneKey(p)))
    })

  // ── run ──────────────────────────────────────────────────────────────────
  program
    .command('run')
    .description('Run a scene headlessly')
    .option('--scene <name>', 'scene key')
    .option('--seed <n>', 'seed', intArg, 0)
    .option('--ticks <n>', 'ticks to advance', intArg, 600)
    .option('--bot <name>', 'bot key')
    .option('--hash-every <n>', 'record a hash every n ticks', intArg, 0)
    .option('--event-tail <n>', 'include last n events', intArg, 20)
    .option('--record [file]', 'record inputs (optionally to file)')
    .action(async (local: { scene?: string; seed: number; ticks: number; bot?: string; hashEvery: number; eventTail: number; record?: string | boolean }) => {
      const o = opts()
      const p = await loadProject(projectDir(o))
      const scene = getScene(p, local.scene ?? defaultSceneKey(p))
      const bot = local.bot ? p.bots[local.bot] : null
      if (local.bot && !bot) throw new Error(`unknown bot "${local.bot}"; known: ${Object.keys(p.bots).join(', ') || '(none)'}`)
      const r = runHeadless({ scene, sceneKey: local.scene ?? defaultSceneKey(p), projectName: p.name, data: p.content, components: p.components, seed: local.seed, ticks: local.ticks, bot, hashEvery: local.hashEvery, eventTail: local.eventTail, record: local.record !== undefined })
      if (typeof local.record === 'string') writeJson(local.record, r.record)
      emit(r)
    })

  // ── inspect ──────────────────────────────────────────────────────────────
  program
    .command('inspect')
    .description('Run to a tick, then dump entities by component names ("Position & Tag")')
    .option('--scene <name>')
    .option('--seed <n>', '', intArg, 0)
    .option('--tick <n>', 'advance to this tick', intArg, 0)
    .option('--query <components>', 'component names, e.g. "Position & Health"')
    .option('--limit <n>', 'max rows', intArg, 50)
    .option('--bot <name>')
    .action(async (local: { scene?: string; seed: number; tick: number; query?: string; limit: number; bot?: string }) => {
      const o = opts()
      const p = await loadProject(projectDir(o))
      const key = local.scene ?? defaultSceneKey(p)
      const bot = local.bot ? p.bots[local.bot] : null
      if (local.bot && !bot) throw new Error(`unknown bot "${local.bot}"`)
      emit(inspectRun({ scene: getScene(p, key), sceneKey: key, projectName: p.name, data: p.content, components: p.components, seed: local.seed, tick: local.tick, query: local.query, limit: local.limit, bot }))
    })

  // ── replay ───────────────────────────────────────────────────────────────
  program
    .command('replay')
    .description('Replay a recorded InputRecord and verify checkpoints')
    .requiredOption('--file <record.json>')
    .option('--scene <name>')
    .action(async (local: { file: string; scene?: string }) => {
      const o = opts()
      const p = await loadProject(projectDir(o))
      const key = local.scene ?? defaultSceneKey(p)
      const record = JSON.parse(readFileSync(local.file, 'utf8')) as Parameters<typeof replayRecord>[1]
      emit(replayRecord(getScene(p, key), record, { data: p.content, components: p.components }))
    })

  // ── probe ────────────────────────────────────────────────────────────────
  program
    .command('probe')
    .description('Run a demo\'s probes (each twice: determinism). --all runs every demo')
    .option('--all', 'all demos under <root>/demos')
    .action(async (local: { all?: boolean }) => {
      const o = opts()
      const dirs = local.all ? (o.games ? listGames(o.root) : listDemos(o.root)).map((d) => ({ id: d.id, dir: d.dir })) : [{ id: o.demo ?? o.game ?? o.project ?? 'project', dir: projectDir(o) }]
      const reports = []
      let ok = true
      for (const d of dirs) {
        const p = await loadProject(d.dir)
        if (!p.demo) throw new Error(`${d.dir} has no demo.ts`)
        const report = runDemoProbes(p.demo, { data: p.content, components: p.components })
        ok &&= report.ok
        reports.push(report)
      }
      if (opts().pretty) {
        for (const r of reports) console.log(formatDemoProbeReport(r))
        console.log(JSON.stringify({ ok, demos: reports.map((r) => ({ id: r.id, ok: r.ok })) }))
      } else emit({ ok, demos: reports })
      if (!ok) process.exitCode = 1
    })

  // ── simulate / validate ──────────────────────────────────────────────────
  program
    .command('simulate')
    .description('Run N games per bot and aggregate blackboard metrics → reports/*.simulate.{json,md} (--all respects --games)')
    .option('--scene <name>')
    .option('--bots <a,b>', 'bot keys', (v) => v.split(',').map((s) => s.trim()).filter(Boolean))
    .option('--runs <n>', 'runs per bot (default: demo.simulate.runs or 20)', intArg)
    .option('--ticks <n>', 'max ticks per run (default: demo.simulate.ticks or 18000)', intArg)
    .option('--seed-start <n>', '', intArg, 1)
    .option('--all', 'every demo under demos/ (each with its demo.simulate defaults)')
    .action(async (local: { scene?: string; bots?: string[]; runs?: number; ticks?: number; seedStart: number; all?: boolean }) => {
      const o = opts()
      if (local.all) {
        const out = []
        for (const d of (o.games ? listGames(o.root) : listDemos(o.root))) {
          const p = await loadProject(d.dir)
          const sim = p.demo?.simulate
          const names = local.bots ?? sim?.bots ?? Object.keys(p.bots)
          if (names.length === 0) continue
          const result = simulate({ scene: getScene(p, defaultSceneKey(p)), sceneKey: defaultSceneKey(p), projectName: p.name, bots: p.bots, botNames: names, runs: local.runs ?? sim?.runs ?? 20, ticks: local.ticks ?? sim?.ticks ?? 18_000, seedStart: local.seedStart, data: p.content, components: p.components, metrics: sim?.metrics })
          const written = writeSimulateReport(o.root, result, p.demo?.id ?? defaultSceneKey(p))
          out.push({ demo: d.id, report: written.json, runsPerBot: result.runsPerBot, maxTicks: result.maxTicks })
          if (o.pretty) console.log(`✓ simulate ${d.id} (${result.bots.length} bots × ${result.runsPerBot} runs × ${result.maxTicks} ticks)`)
        }
        emit({ ok: true, demos: out })
        return
      }
      const p = await loadProject(projectDir(o))
      const key = local.scene ?? defaultSceneKey(p)
      const sim = p.demo?.simulate
      const names = local.bots ?? sim?.bots ?? Object.keys(p.bots)
      if (names.length === 0) throw new Error('project has no bots')
      const result = simulate({ scene: getScene(p, key), sceneKey: key, projectName: p.name, bots: p.bots, botNames: names, runs: local.runs ?? sim?.runs ?? 20, ticks: local.ticks ?? sim?.ticks ?? 18_000, seedStart: local.seedStart, data: p.content, components: p.components, metrics: sim?.metrics })
      // 报告落在项目自己的 reports/（仓库内 = <root>/reports，仓库外项目 = <dir>/reports）
      const written = writeSimulateReport(reportRoot(o, projectRef(o)), result, p.demo?.id ?? key)
      emit({ ok: true, report: written.json, markdown: written.md, bots: result.bots.map((b) => ({ bot: b.bot, stats: b.stats })), maxTicks: result.maxTicks, runsPerBot: result.runsPerBot })
    })

  program
    .command('validate')
    .description('Check the latest simulate report against design constraints (exit 1 on fail); --all = every demo with bots')
    .option('--report <file>', 'simulate json (default: latest for this demo/scene)')
    .option('--all', 'validate every demo under demos/ against its latest report')
    .option('--write-gate', 'also write the verdict to <project>/design/validate.json (committable: tests assert pass + fingerprints + run hashes against it)')
    .action(async (local: { report?: string; all?: boolean; writeGate?: boolean }) => {
      const o = opts()
      if (local.all) {
        const results = []
        let ok = true
        for (const d of (o.games ? listGames(o.root) : listDemos(o.root)).filter((x) => x.hasConstraints)) {
          const p = await loadProject(d.dir)
          const file = latestReport(o.root, d.id)
          if (!file) {
            ok = false
            results.push({ demo: d.id, pass: false, problems: [`no simulate report — run \`neg simulate --all\` first`] })
            if (o.pretty) console.log(`✗ ${d.id}: 没有 simulate 报告`)
            continue
          }
          const v = validateConstraints(p.constraints ?? { name: d.id, rules: [] }, readReport(file))
          writeValidationReport(o.root, v, d.id)
          // 不通过 / 不可证伪的裁决不落成闸门文件：提交一份"失败"的裁决没有意义，先调数值
          const gate = local.writeGate && v.pass && v.unfalsifiable.length === 0 ? writeValidationGate(p, v, readReport(file), file) : undefined
          ok &&= v.pass && v.unfalsifiable.length === 0
          results.push({ demo: d.id, pass: v.pass, unfalsifiable: v.unfalsifiable, failed: v.results.filter((r) => !r.ok).map((r) => `${r.metric}${r.bot ? `[${r.bot}]` : ''} ${r.expected} actual ${r.actual}`), ...(gate ? { gate } : {}) })
          if (o.pretty) console.log(`${v.pass && v.unfalsifiable.length === 0 ? '✓' : '✗'} ${d.id}: ${v.results.length} 条规则${v.results.some((r) => !r.ok) ? '，失败 ' + v.results.filter((r) => !r.ok).length : ''}${v.unfalsifiable.length ? '，不可证伪 ' + v.unfalsifiable.length : ''}${gate ? '，裁决已写入 design/validate.json' : ''}`)
        }
        emit({ ok, results })
        if (!ok) process.exitCode = 1
        return
      }
      const p = await loadProject(projectDir(o))
      const prefix = p.demo?.id ?? defaultSceneKey(p)
      const ref = projectRef(o)
      const root = reportRoot(o, ref)
      const file = local.report ?? latestReport(root, prefix)
      if (!file) throw new Error(`no simulate report for "${prefix}" under ${join(root, 'reports')} — run \`neg simulate\` first`)
      const result = validateConstraints(p.constraints ?? { name: prefix, rules: [] }, readReport(file))
      const md = writeValidationReport(root, result, prefix)
      const gate = local.writeGate && result.pass && result.unfalsifiable.length === 0 ? writeValidationGate(p, result, readReport(file), file) : undefined
      emit({ ...result, report: file, markdown: md, ...(gate ? { gate } : {}) })
      if (!result.pass) process.exitCode = 1
    })

  // ── coverage ─────────────────────────────────────────────────────────────
  program
    .command('coverage')
    .description('Every module export must be touched by its demo, every planned export (docs/api.plan.json) must exist, every demo with bots must have design/constraints.ts (exit 1 otherwise)')
    .option('--write', 'write demos/<id>/api.json for the in-page "API 覆盖" panel + README "API 覆盖" table')
    .action(async (local: { write?: boolean }) => {
      const o = opts()
      const result = computeCoverage(o.root)
      if (local.write) {
        writeApiJson(result)
        writeReadmeTables(result)
      }
      if (o.pretty) {
        console.log(formatCoverage(result))
      } else emit(result)
      if (!result.ok) process.exitCode = 1
    })

  // ── screenshot / visual-diff ─────────────────────────────────────────────
  program
    .command('screenshot')
    .description('Deterministic screenshot of a demo at a tick (headless Chromium) + health: no JS errors, non-blank, draw budget (demo.screenshot.budget)')
    .option('--tick <n>', '', intArg)
    .option('--bot <name>')
    .option('--seed <n>', '', intArg)
    .option('--out <file>')
    .option('--all', 'every demo (uses demo.screenshot defaults)')
    .action(async (local: { tick?: number; bot?: string; seed?: number; out?: string; all?: boolean }) => {
      const o = opts()
      const targets: ProjectRef[] = local.all
        ? (o.games ? listGames(o.root) : listDemos(o.root)).map((d) => inRepoProject(o.root, projectRoot(o), d.id))
        : [projectRef(o)]
      const results = []
      for (const ref of targets) {
        const p = await loadProject(ref.dir)
        const sc = p.demo?.screenshot
        const tick = local.tick ?? sc?.tick ?? 300
        const bot = local.bot ?? sc?.bot ?? null
        const seed = local.seed ?? sc?.seed ?? 0
        results.push(await takeScreenshot({ root: o.root, ref, demo: ref.id, tick, bot, seed, out: local.out, width: p.demo?.viewSize?.w, height: p.demo?.viewSize?.h, budget: sc?.budget }))
      }
      const ok = results.every((r) => r.ok)
      if (o.pretty) for (const r of results) console.log(formatHealth(r))
      emit(local.all ? { ok, shots: results } : results[0])
      if (!ok) process.exitCode = 1
    })

  program
    .command('visual-diff')
    .description('Fresh screenshot (must be healthy) compared with reports/baseline (exit 1 if drift > 0.1%); --update refreshes baseline')
    .option('--tick <n>', '', intArg)
    .option('--bot <name>')
    .option('--seed <n>', '', intArg)
    .option('--update', 'write current shot as the new baseline')
    .option('--baseline-dir <dir>', 'baseline directory (default <reportsDir>/baseline; CI keeps a per-platform one: fonts / rasterization differ from the dev machine)')
    .action(async (local: { tick?: number; bot?: string; seed?: number; update?: boolean; baselineDir?: string }) => {
      const o = opts()
      if (!o.demo && !o.game && !o.project) throw new Error('--demo <id> / --game <id> / --project <dir> is required')
      const ref = projectRef(o)
      const p = await loadProject(ref.dir)
      const tick = local.tick ?? p.demo?.screenshot?.tick ?? 300
      const bot = local.bot ?? p.demo?.screenshot?.bot ?? null
      const seed = local.seed ?? p.demo?.screenshot?.seed ?? 0
      const shot = await takeScreenshot({ root: o.root, ref, demo: ref.id, tick, bot, seed, width: p.demo?.viewSize?.w, height: p.demo?.viewSize?.h, budget: p.demo?.screenshot?.budget })
      if (o.pretty) console.log(formatHealth(shot))
      if (!shot.ok) {
        emit({ ok: false, health: shot.problems, current: shot.path, hash: shot.hash })
        process.exitCode = 1
        return
      }
      const name = shotName(ref.id, tick, bot, seed)
      const baseline = baselinePath(ref.reportsDir, name, local.baselineDir)
      if (local.update || !existsSync(baseline)) {
        mkdirSync(resolve(baseline, '..'), { recursive: true })
        copyFileSync(shot.path, baseline)
        emit({ ok: true, updated: true, baseline, current: shot.path, hash: shot.hash, image: shot.image, stats: shot.stats })
        return
      }
      const diff = diffPng(baseline, shot.path, diffPath(ref.reportsDir, name))
      emit({ ...diff, hash: shot.hash, ratio: diff.ratio, image: shot.image, stats: shot.stats })
      if (!diff.ok) process.exitCode = 1
    })

  // ── assets ───────────────────────────────────────────────────────────────
  registerAssetsCommand(program, { root: () => opts().root, pretty: () => opts().pretty, projectDir: () => projectDir(opts()), emit })

  // ── font（位图字体：bake 从系统字体烘焙 / import BMFont）──────────────────
  registerFontCommand(program, { projectDir: () => projectDir(opts()), pretty: () => opts().pretty, emit })

  // ── stress ────────────────────────────────────────────────────────────────
  program
    .command('stress')
    .description('T4 gate: real-Chromium frame-time percentiles + optional soak (memory / scene tree) at a stress workload (?stress=L; demo.stress gives level / seconds / budget). SwiftShader = upper bound, not a 60 fps proof. Exit 1 over budget')
    .option('--all', 'every demo that defines demo.stress')
    .option('--level <n>', 'stress multiplier (default demo.stress.level)', intArg)
    .option('--seconds <n>', 'measurement window in seconds (default demo.stress.seconds)', intArg)
    .option('--soak <n>', 'soak seconds after the window (default: demo.stress.soak for one demo, 0 for --all; 0 = skip)', intArg)
    .option('--bot <name>', 'bot driving the page (default demo.stress.bot / screenshot.bot)')
    .action(async (local: { all?: boolean; level?: number; seconds?: number; soak?: number; bot?: string }) => {
      const o = opts()
      const targets: ProjectRef[] = local.all
        ? (await stressTargets(o.root, projectRoot(o))).map((id) => inRepoProject(o.root, projectRoot(o), id))
        : [projectRef(o)]
      const dev = await startDevServer(targets[0]!.viteRoot, { logLevel: 'silent' })
      const browser = await launchChromium(['--enable-precise-memory-info'])
      const results = []
      try {
        for (const ref of targets) {
          const r = await runStress({ root: o.root, ref, demo: ref.id, level: local.level, seconds: local.seconds, soak: local.soak ?? (local.all ? 0 : undefined), bot: local.bot, shared: { dev, browser } })
          results.push(r)
          if (o.pretty) console.log(formatStress(r))
        }
      } finally {
        await browser.close()
        await dev.close()
      }
      const ok = results.every((r) => r.ok)
      emit({ ok, results })
      if (!ok) process.exitCode = 1
    })

  // ── ship ──────────────────────────────────────────────────────────────────
  program
    .command('ship')
    .description('T5 gate: vite production build → first-screen size budget per entry → load the BUILT pages in Chromium (0 JS errors / 0 failed loads) → real-device checklist. Exit 1 on any problem')
    .option('--games', 'ship the games/ project instead of demos/')
    .option('--all', 'report every entry (default with --demo / --game / --project: only that one)')
    .option('--out <dir>', 'build output directory (default reports/ship/<project>)')
    .option('--max-kb <n>', 'first-screen budget per entry in KB (default 1500)', intArg)
    .option('--no-build', 'reuse the existing build output')
    .option('--no-smoke', 'skip loading the built pages')
    .action(async (local: { games?: boolean; all?: boolean; out?: string; maxKb?: number; build: boolean; smoke: boolean }) => {
      const o = opts()
      // 单个项目（--demo / --game / --project）只报告它；否则整个多页项目
      const single = o.project || o.demo || o.game ? projectRef(o) : null
      const kind = single?.kind === 'games' || local.games || o.games || o.game ? 'games' : 'demos'
      const ref = single && single.kind === 'external' ? single : repoProjectRoot(o.root, kind)
      const r = await runShip({ root: o.root, project: ref.kind, ref, only: local.all || !single ? undefined : [single.id], outDir: local.out ? resolve(local.out) : undefined, maxKb: local.maxKb, skipBuild: local.build === false, skipSmoke: local.smoke === false })
      if (o.pretty) {
        console.log(formatShip(r))
        console.log('')
      }
      emit(r)
      if (!r.ok) process.exitCode = 1
    })

  // ── new / init ────────────────────────────────────────────────────────────
  program
    .command('new')
    .description('Scaffold a game under <root>/games/<name> (demo.ts + bots + probes + view + content + forge + constraints + web + tests + FRICTION.md); no shared-file edits needed')
    .argument('<name>', 'lowercase / digits / -')
    .argument('[title]', 'human title', undefined)
    .action((name: string, title?: string) => {
      const r = spawnSync(process.execPath, [resolve(ENGINE_ROOT, 'tools', 'gen-game.mjs'), name, '--root', opts().root, ...(title ? [title] : [])], { stdio: 'inherit' })
      if (r.status !== 0) process.exitCode = r.status ?? 1
    })

  program
    .command('init')
    .description('Scaffold a standalone project OUTSIDE the engine repo (<dir>/ = its own package.json / vite config / tsconfigs + the same demo/bots/probes/forge/constraints/tests as `neg new`); engine packages are linked with pnpm link:')
    .argument('<dir>', 'project directory to create (must not contain demo.ts)')
    .argument('[title]', 'human title', undefined)
    .action((dir: string, title?: string) => {
      const r = spawnSync(process.execPath, [resolve(ENGINE_ROOT, 'tools', 'gen-game.mjs'), basename(resolve(dir)), '--out', resolve(dir), '--engine', ENGINE_ROOT, ...(title ? [title] : [])], { stdio: 'inherit' })
      if (r.status !== 0) process.exitCode = r.status ?? 1
    })

  // ── dev ──────────────────────────────────────────────────────────────────
  program
    .command('dev')
    .description('Start the demos (or games with --games, or one project with --project) vite dev server (data/*.yaml hot reload)')
    .option('--port <n>', '', intArg)
    .option('--games', 'serve games/ (default port 5174) instead of demos/')
    .option('--open', 'print demo URLs')
    .action(async (local: { port?: number; games?: boolean; open?: boolean }) => {
      const o = opts()
      if (o.project) {
        // 单个项目（仓库外的 neg init 项目，或仓库内某个 demo / 游戏目录）：vite 根按项目坐标来，页面只有一个
        const ref = projectRef(o)
        const dev = await startDevServer(ref.viteRoot, { port: local.port ?? 5173 })
        const p = await loadProject(ref.dir)
        emit({ url: dev.url, demos: [{ id: ref.id, title: p.demo?.title ?? ref.id, url: pageUrl(dev.url, ref.page) }] })
        console.error(`[neg] dev: ${dev.url}  (Ctrl+C to stop)`)
        await new Promise<void>(() => {})
      }
      const kind = local.games || o.games ? 'games' : 'demos'
      const port = local.port ?? (kind === 'games' ? 5174 : 5173)
      const dev = await startDevServer(resolve(o.root, kind), { port })
      const demos = kind === 'games' ? listGames(o.root) : listDemos(o.root)
      emit({ url: dev.url, demos: demos.map((d) => ({ id: d.id, title: d.title, url: demoUrl(dev.url, d.id) })) })
      if (!local.open && demos.length > 0) console.error(`[neg] hub: ${dev.url}  (Ctrl+C to stop)`)
      await new Promise<void>(() => {})
    })

  await program.parseAsync(process.argv)
}

main().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err)
  process.stderr.write(JSON.stringify({ error: msg }) + '\n')
  process.exit(1)
})

export { program, main }
export type { ValidationResultLike }
