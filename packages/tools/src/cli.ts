#!/usr/bin/env node
import { existsSync, readFileSync, mkdirSync, copyFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Command, InvalidArgumentError } from 'commander'
import {
  checkAssets, computeCoverage, defaultSceneKey, formatCoverage, formatDemoProbeReport, generateAssets, getScene, inspectRun, listDemos, listProject, loadProject,
  replayRecord, runDemoProbes, runHeadless, simulate, validateConstraints, writeApiJson, writeReadmeTables,
  type ListKind, type ValidationResultLike,
} from '@neg/core-api'
import { latestReport, readReport, reportsDir, writeJson, writeSimulateReport, writeValidationReport } from './reports'
import { baselinePath, diffPath, diffPng, shotName } from './visual-diff'
import { demoUrl, startDevServer } from './dev'
import { formatHealth, takeScreenshot } from './screenshot'

/**
 * neg —— AI 与终端共用的命令行。所有命令输出单行 JSON（--pretty 美化）；出错 stderr {"error"} 并退出 1。
 * 与 MCP server 共用 @neg/core-api，两边行为不分叉。
 */

const LIST_KINDS: ListKind[] = ['scenes', 'bots', 'components', 'systems', 'stages', 'data', 'constraints', 'templates', 'probes', 'demos']

interface GlobalOpts {
  root: string
  project?: string
  demo?: string
  pretty: boolean
}

const program = new Command()
program
  .name('neg')
  .description('neg — AI-first 2D game engine: headless tooling')
  .version('0.1.0')
  .option('-r, --root <dir>', 'repo root (demos/, reports/, docs/)', process.env['NEG_ROOT'] ?? process.cwd())
  .option('-p, --project <dir>', 'project directory (overrides --demo)', process.env['NEG_PROJECT'])
  .option('-d, --demo <id>', 'demo id under <root>/demos')
  .option('--pretty', 'pretty-print JSON output')

const opts = (): GlobalOpts => program.opts<GlobalOpts>()

function emit(value: unknown): void {
  const o = opts()
  console.log(JSON.stringify(value, null, o.pretty ? 2 : 0))
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000
}

function intArg(v: string): number {
  const n = Number(v)
  if (!Number.isInteger(n)) throw new InvalidArgumentError(`expected an integer, got "${v}"`)
  return n
}

function projectDir(o: GlobalOpts): string {
  if (o.project) return resolve(o.project)
  if (o.demo) return resolve(o.root, 'demos', o.demo)
  throw new Error('provide --demo <id> or --project <dir>')
}

function demoDir(root: string, id: string): string {
  const dir = resolve(root, 'demos', id)
  if (!existsSync(resolve(dir, 'demo.ts'))) throw new Error(`demo "${id}" not found under ${resolve(root, 'demos')}`)
  return dir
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
      if (kind === 'demos') {
        if (o.project || o.demo) {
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
      const dirs = local.all ? listDemos(o.root).map((d) => ({ id: d.id, dir: d.dir })) : [{ id: o.demo ?? o.project ?? 'project', dir: projectDir(o) }]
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
    .description('Run N games per bot and aggregate blackboard metrics → reports/*.simulate.{json,md}')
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
        for (const d of listDemos(o.root)) {
          const p = await loadProject(d.dir)
          const sim = p.demo?.simulate
          const names = local.bots ?? sim?.bots ?? Object.keys(p.bots)
          if (names.length === 0) continue
          const result = simulate({ scene: getScene(p, defaultSceneKey(p)), sceneKey: defaultSceneKey(p), projectName: p.name, bots: p.bots, botNames: names, runs: local.runs ?? sim?.runs ?? 20, ticks: local.ticks ?? sim?.ticks ?? 18_000, seedStart: local.seedStart, data: p.content, components: p.components })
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
      const result = simulate({ scene: getScene(p, key), sceneKey: key, projectName: p.name, bots: p.bots, botNames: names, runs: local.runs ?? sim?.runs ?? 20, ticks: local.ticks ?? sim?.ticks ?? 18_000, seedStart: local.seedStart, data: p.content, components: p.components })
      const written = writeSimulateReport(o.root, result, p.demo?.id ?? key)
      emit({ ok: true, report: written.json, markdown: written.md, bots: result.bots.map((b) => ({ bot: b.bot, stats: b.stats })), maxTicks: result.maxTicks, runsPerBot: result.runsPerBot })
    })

  program
    .command('validate')
    .description('Check the latest simulate report against design constraints (exit 1 on fail); --all = every demo with bots')
    .option('--report <file>', 'simulate json (default: latest for this demo/scene)')
    .option('--all', 'validate every demo under demos/ against its latest report')
    .action(async (local: { report?: string; all?: boolean }) => {
      const o = opts()
      if (local.all) {
        const results = []
        let ok = true
        for (const d of listDemos(o.root).filter((x) => x.hasConstraints)) {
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
          ok &&= v.pass && v.unfalsifiable.length === 0
          results.push({ demo: d.id, pass: v.pass, unfalsifiable: v.unfalsifiable, failed: v.results.filter((r) => !r.ok).map((r) => `${r.metric}${r.bot ? `[${r.bot}]` : ''} ${r.expected} actual ${r.actual}`) })
          if (o.pretty) console.log(`${v.pass && v.unfalsifiable.length === 0 ? '✓' : '✗'} ${d.id}: ${v.results.length} 条规则${v.results.some((r) => !r.ok) ? '，失败 ' + v.results.filter((r) => !r.ok).length : ''}${v.unfalsifiable.length ? '，不可证伪 ' + v.unfalsifiable.length : ''}`)
        }
        emit({ ok, results })
        if (!ok) process.exitCode = 1
        return
      }
      const p = await loadProject(projectDir(o))
      const prefix = p.demo?.id ?? defaultSceneKey(p)
      const file = local.report ?? latestReport(o.root, prefix)
      if (!file) throw new Error(`no simulate report for "${prefix}" under ${reportsDir(o.root)} — run \`neg simulate\` first`)
      const result = validateConstraints(p.constraints ?? { name: prefix, rules: [] }, readReport(file))
      const md = writeValidationReport(o.root, result, prefix)
      emit({ ...result, report: file, markdown: md })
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
      const targets = local.all ? listDemos(o.root).map((d) => d.id) : [o.demo ?? (() => { throw new Error('--demo <id> or --all') })()]
      const results = []
      for (const id of targets) {
        const p = await loadProject(demoDir(o.root, id))
        const sc = p.demo?.screenshot
        const tick = local.tick ?? sc?.tick ?? 300
        const bot = local.bot ?? sc?.bot ?? null
        const seed = local.seed ?? sc?.seed ?? 0
        results.push(await takeScreenshot({ root: o.root, demo: id, tick, bot, seed, out: local.out, width: p.demo?.viewSize?.w, height: p.demo?.viewSize?.h, budget: sc?.budget }))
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
    .action(async (local: { tick?: number; bot?: string; seed?: number; update?: boolean }) => {
      const o = opts()
      if (!o.demo) throw new Error('--demo <id> is required')
      const p = await loadProject(demoDir(o.root, o.demo))
      const tick = local.tick ?? p.demo?.screenshot?.tick ?? 300
      const bot = local.bot ?? p.demo?.screenshot?.bot ?? null
      const seed = local.seed ?? p.demo?.screenshot?.seed ?? 0
      const shot = await takeScreenshot({ root: o.root, demo: o.demo, tick, bot, seed, width: p.demo?.viewSize?.w, height: p.demo?.viewSize?.h, budget: p.demo?.screenshot?.budget })
      if (o.pretty) console.log(formatHealth(shot))
      if (!shot.ok) {
        emit({ ok: false, health: shot.problems, current: shot.path, hash: shot.hash })
        process.exitCode = 1
        return
      }
      const name = shotName(o.demo, tick, bot, seed)
      const baseline = baselinePath(o.root, name)
      if (local.update || !existsSync(baseline)) {
        mkdirSync(resolve(baseline, '..'), { recursive: true })
        copyFileSync(shot.path, baseline)
        emit({ ok: true, updated: true, baseline, current: shot.path, hash: shot.hash, image: shot.image, stats: shot.stats })
        return
      }
      const diff = diffPng(baseline, shot.path, diffPath(o.root, name))
      emit({ ...diff, hash: shot.hash, ratio: diff.ratio, image: shot.image, stats: shot.stats })
      if (!diff.ok) process.exitCode = 1
    })

  // ── assets ───────────────────────────────────────────────────────────────
  program
    .command('assets')
    .description('Asset forge. gen: data/forge.yaml → assets/*.png|wav + manifest.json (+ contact sheets / waveforms under reports/assets/<id>); check: files ↔ manifest ↔ generator. Exit 1 on any issue')
    .argument('<action>', 'gen | check', (v) => {
      if (v !== 'gen' && v !== 'check') throw new InvalidArgumentError('action must be gen | check')
      return v
    })
    .option('--out <dir>', 'output directory (default <project>/assets)')
    .option('--review-dir <dir>', 'contact sheets / waveforms directory (default reports/assets/<id>)')
    .option('--no-review', 'do not write review images')
    .option('--force', 'gen: write even when the continuity gate (keepFrames) fails — a human decision')
    .action(async (action: 'gen' | 'check', local: { out?: string; reviewDir?: string; review: boolean; force?: boolean }) => {
      const o = opts()
      const p = await loadProject(projectDir(o))
      const outDir = local.out ? resolve(local.out) : undefined
      if (action === 'check') {
        const c = checkAssets(p, { outDir })
        if (o.pretty) {
          for (const x of c.issues) console.log(`✗ ${x}`)
          console.log(`${c.ok ? '✓' : '✗'} ${c.files.length} 个文件 ↔ 清单${c.ok ? ' 一致' : ''}`)
        }
        emit({ ok: c.ok, outDir: c.outDir, files: c.files, issues: c.issues, diff: c.diff })
        if (!c.ok) process.exitCode = 1
        return
      }
      const name = p.demo?.id ?? p.name
      const r = generateAssets(p, { outDir, reviewDir: local.review ? (local.reviewDir ? resolve(local.reviewDir) : resolve(o.root, 'reports', 'assets', name)) : null, force: local.force })
      const assets = [
        ...r.result.images.map((i) => ({ key: i.key, file: i.file, w: i.w, h: i.h, frames: i.frames, hash: i.hash, bytes: i.png.length, alphaRatio: round3(i.probe.alphaRatio), paletteSize: i.probe.paletteSize, frameDiffs: i.probe.frameDiffs.map(round3), issues: i.issues })),
        ...r.result.audio.map((a) => ({ key: a.key, file: a.file, seconds: Math.round(a.seconds * 1000) / 1000, loop: a.loop, hash: a.hash, bytes: a.wav.length, peak: round3(a.probe.peak), rmsDb: Math.round(a.probe.rmsDb * 10) / 10, silenceRatio: round3(a.probe.silenceRatio), loopSeamJump: round3(a.probe.loopSeamJump), issues: a.issues })),
      ]
      if (o.pretty) {
        for (const x of r.issues) console.log(`✗ ${x}`)
        for (const a of assets) console.log(`${a.issues.length ? '✗' : '✓'} ${a.key} ${a.file} ${a.bytes} B${a.issues.length ? '  ' + a.issues.join('；') : ''}`)
        if (r.written.length) console.log(`→ 写出 ${r.written.length} 个文件到 ${r.outDir}`)
        if (r.review.length) console.log(`→ 目检（Read）：${r.review.join(' ')}`)
      }
      emit({ ok: r.ok, outDir: r.outDir, written: r.written, review: r.review, issues: r.issues, diff: r.diff, assets })
      if (!r.ok) process.exitCode = 1
    })

  // ── dev ──────────────────────────────────────────────────────────────────
  program
    .command('dev')
    .description('Start the demos vite dev server (data/*.yaml hot reload)')
    .option('--port <n>', '', intArg, 5173)
    .option('--open', 'print demo URLs')
    .action(async (local: { port: number; open?: boolean }) => {
      const o = opts()
      const dev = await startDevServer(resolve(o.root, 'demos'), { port: local.port })
      const demos = listDemos(o.root)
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
