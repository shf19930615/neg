import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { Rng, isEmptyInput, clonePartial, type PartialInput, type World, type WorldSnapshot } from '@neg/engine'
import {
  botSeed, checkAssets, computeCoverage, createProjectWorld, defaultSceneKey, findSelf, formatCoverage, formatValidationMarkdown, generateAssets,
  getScene, inspectRun, listDemos, listGames, listProject, loadProject, replayRecord, runDemoProbes, runHeadless, simulate, validateConstraints, writeApiJson,
  type Bot, type InputRecord, type Project,
} from '@neg/core-api'
import { latestReport, readReport, reportsDir, writeSimulateReport, writeValidationReport } from './reports'
import { baselinePath, diffPath, diffPng, shotName } from './visual-diff'
import { takeScreenshot } from './screenshot'
import { summarize } from './assets-command'
import { runStress } from './stress'
import { runShip } from './ship'

/**
 * neg MCP server：让 Claude Code 原生驾驭引擎。CLI 与 MCP 共用 core-api，不分叉。
 * stdout 是传输通道 —— 日志只能写 stderr。
 * 会话模型：neg_session_* 在 server 内维持一个 World，"逐步执行 → 观察 → 注入输入 → 快照/回滚 → 再观察" = 文本化调试器。
 */

const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] })
const image = (b64: string, meta: unknown) => ({
  content: [
    { type: 'image' as const, data: b64, mimeType: 'image/png' },
    { type: 'text' as const, text: JSON.stringify(meta) },
  ],
})

interface Session {
  world: World
  project: Project
  bot: Bot | null
  botRng: Rng | null
  snapshot: WorldSnapshot | null
}

export interface McpOptions {
  rootDir?: string
  projectDir?: string
}

const argValue = (name: string): string | undefined => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

function readDocs(root: string): Array<{ title: string; body: string }> {
  const file = resolve(root, 'docs', 'ENGINE_API.md')
  if (!existsSync(file)) return []
  const md = readFileSync(file, 'utf8')
  const parts = md.split(/^##\s+/m).slice(1)
  return parts.map((p) => {
    const nl = p.indexOf('\n')
    return { title: p.slice(0, nl).trim(), body: p.slice(nl + 1) }
  })
}

export async function startMcp(opts: McpOptions = {}): Promise<void> {
  const rootDir = resolve(opts.rootDir ?? argValue('--root') ?? process.env['NEG_ROOT'] ?? process.cwd())
  const defaultProjectDir = opts.projectDir ?? argValue('--project') ?? process.env['NEG_PROJECT']
  const sessions = new Map<string, Session>()
  let sessionCounter = 0

  const load = async (v: { project?: string; demo?: string; game?: string }): Promise<Project> => {
    const dir = v.project ? resolve(v.project) : v.game ? resolve(rootDir, 'games', v.game) : v.demo ? resolve(rootDir, 'demos', v.demo) : defaultProjectDir
    if (!dir) throw new Error('provide `demo` (id) / `game` (id) or `project` (dir)')
    return loadProject(dir)
  }

  const server = new McpServer({ name: 'neg', version: '0.1.0' }, { instructions: 'neg engine tools. Start with neg_list(kind="demos"), then neg_probe / neg_run / neg_inspect / neg_session_*.' })
  const target = { demo: z.string().optional().describe('demo id under <root>/demos'), game: z.string().optional().describe('game id under <root>/games (takes precedence over demo)'), project: z.string().optional().describe('project directory') }

  server.registerTool(
    'neg_list',
    { title: 'List', description: 'Discover: demos (default project tree), scenes, bots, components, systems, stages, data, constraints, templates, probes.', inputSchema: { kind: z.enum(['scenes', 'bots', 'components', 'systems', 'stages', 'data', 'constraints', 'templates', 'probes', 'demos', 'games']), ...target, scene: z.string().optional() } },
    async ({ kind, demo, game, project, scene }) => {
      if (kind === 'games' && !game && !project) return text(listGames(rootDir))
      if (kind === 'demos' && !demo && !game && !project) return text(listDemos(rootDir))
      const p = await load({ demo, game, project })
      return text(listProject(p, kind === 'games' ? 'demos' : kind, scene ?? defaultSceneKey(p)))
    },
  )

  server.registerTool(
    'neg_docs',
    { title: 'Engine docs', description: 'Sections of docs/ENGINE_API.md (data source of truth for L0 API).', inputSchema: { topic: z.string().optional() } },
    async ({ topic }) => {
      const sections = readDocs(rootDir)
      if (!topic) return text({ topics: sections.map((s) => s.title) })
      const hit = sections.find((s) => s.title.toLowerCase().includes(topic.toLowerCase()))
      return text(hit ?? { topics: sections.map((s) => s.title), note: `no section matching "${topic}"` })
    },
  )

  server.registerTool(
    'neg_run',
    {
      title: 'Run headless',
      description: 'Advance a scene for N ticks without rendering. Returns hash, blackboard metrics, event counts, collision pairs by tag, optional InputRecord.',
      inputSchema: { ...target, scene: z.string().optional(), seed: z.number().int().optional(), ticks: z.number().int().positive().default(600), bot: z.string().optional(), hashEvery: z.number().int().optional(), eventTail: z.number().int().optional(), record: z.boolean().optional() },
    },
    async ({ demo, project, scene, seed, ticks, bot, hashEvery, eventTail, record }) => {
      const p = await load({ demo, project })
      const key = scene ?? defaultSceneKey(p)
      const b = bot ? p.bots[bot] : null
      if (bot && !b) throw new Error(`unknown bot "${bot}"`)
      return text(runHeadless({ scene: getScene(p, key), sceneKey: key, projectName: p.name, data: p.content, components: p.components, seed, ticks, bot: b ?? null, hashEvery, eventTail, record }))
    },
  )

  server.registerTool(
    'neg_inspect',
    {
      title: 'Inspect entities',
      description: 'Run to a tick then dump entities having all listed components. Query syntax: "Position & Health". Give sessionId OR demo/project.',
      inputSchema: { sessionId: z.string().optional(), ...target, scene: z.string().optional(), tick: z.number().int().nonnegative().optional(), seed: z.number().int().optional(), query: z.string().optional(), limit: z.number().int().positive().default(50), bot: z.string().optional() },
    },
    async ({ sessionId, demo, project, scene, tick, seed, query, limit, bot }) => {
      if (sessionId) {
        const s = sessions.get(sessionId)
        if (!s) throw new Error(`unknown session ${sessionId}`)
        const names = (query ?? '').split(/[&,\s]+/).map((x: string) => x.trim()).filter(Boolean)
        return text({ session: sessionId, tick: s.world.tick, hash: s.world.hash(), entities: s.world.stats().entities, query: names, rows: s.world.dump(names, limit + 1).slice(0, limit), truncated: false })
      }
      const p = await load({ demo, project })
      const key = scene ?? defaultSceneKey(p)
      const b = bot ? p.bots[bot] : null
      if (bot && !b) throw new Error(`unknown bot "${bot}"`)
      return text(inspectRun({ scene: getScene(p, key), sceneKey: key, projectName: p.name, data: p.content, components: p.components, seed, tick, query, limit, bot: b }))
    },
  )

  server.registerTool(
    'neg_replay',
    { title: 'Replay record', description: 'Replay an InputRecord (JSON object or file path) and verify checkpoints.', inputSchema: { ...target, scene: z.string().optional(), record: z.unknown().optional(), file: z.string().optional() } },
    async ({ demo, project, scene, record, file }) => {
      const p = await load({ demo, project })
      const key = scene ?? defaultSceneKey(p)
      const rec = record ?? (file ? JSON.parse(readFileSync(file, 'utf8')) : null)
      if (!rec) throw new Error('provide `record` (object) or `file`')
      return text(replayRecord(getScene(p, key), rec as InputRecord, { data: p.content, components: p.components }))
    },
  )

  server.registerTool(
    'neg_probe',
    { title: 'Run probes', description: 'Run a demo\'s probes twice each (assertions + determinism). `demo: "all"` runs every demo.', inputSchema: { demo: z.string().optional(), project: z.string().optional() } },
    async ({ demo, project }) => {
      if (demo === 'all') {
        const out = []
        for (const d of listDemos(rootDir)) {
          const p = await loadProject(d.dir)
          if (p.demo) out.push(runDemoProbes(p.demo, { data: p.content, components: p.components }))
        }
        return text({ ok: out.every((r) => r.ok), reports: out })
      }
      const p = await load({ demo, project })
      if (!p.demo) throw new Error('project has no demo.ts')
      return text(runDemoProbes(p.demo, { data: p.content, components: p.components }))
    },
  )

  server.registerTool(
    'neg_simulate',
    { title: 'Simulate', description: 'Run N games per bot, aggregate blackboard metrics (p10/p50/p90), write reports/<demo>-<stamp>.simulate.{json,md}.', inputSchema: { ...target, bots: z.string().optional().describe('comma-separated bot keys'), runs: z.number().int().positive().default(20), ticks: z.number().int().positive().default(18000), seedStart: z.number().int().optional() } },
    async ({ demo, project, bots, runs, ticks, seedStart }) => {
      const p = await load({ demo, project })
      const key = defaultSceneKey(p)
      const names = bots ?? Object.keys(p.bots).join(',')
      if (!names) throw new Error('project has no bots')
      const result = simulate({ scene: getScene(p, key), sceneKey: key, projectName: p.name, bots: p.bots, botNames: names, runs, ticks, seedStart, data: p.content, components: p.components, metrics: p.demo?.simulate?.metrics })
      const written = writeSimulateReport(rootDir, result, p.demo?.id ?? key)
      return text({ report: written.json, markdown: written.md, bots: result.bots.map((b) => ({ bot: b.bot, stats: b.stats })), maxTicks: result.maxTicks, runsPerBot: result.runsPerBot })
    },
  )

  server.registerTool(
    'neg_validate',
    { title: 'Validate constraints', description: 'Check the latest simulate report against design constraints; flags unfalsifiable rules.', inputSchema: { ...target, report: z.string().optional() } },
    async ({ demo, project, report }) => {
      const p = await load({ demo, project })
      const prefix = p.demo?.id ?? defaultSceneKey(p)
      const file = report ?? latestReport(rootDir, prefix)
      if (!file) throw new Error(`no simulate report for "${prefix}" — run neg_simulate first`)
      const v = validateConstraints(p.constraints ?? { name: prefix, rules: [] }, readReport(file))
      const md = writeValidationReport(rootDir, v, prefix)
      return text({ ...v, report: file, markdown: md, summary: formatValidationMarkdown(v) })
    },
  )

  server.registerTool(
    'neg_coverage',
    { title: 'API coverage', description: 'Every module export must be touched by the demo that claims the module. Fails (ok=false) otherwise.', inputSchema: { write: z.boolean().optional() } },
    async ({ write }) => {
      const r = computeCoverage(rootDir)
      if (write) writeApiJson(r)
      return text({ ok: r.ok, summary: formatCoverage(r), modules: r.modules.map((m) => ({ module: m.module, covered: m.covered, total: m.total, owners: m.owners, uncovered: m.exports.filter((e) => !e.coveredIn.length && !e.ignored).map((e) => e.name) })), demos: r.demos.map((d) => ({ id: d.id, covered: d.covered, total: d.total })) })
    },
  )

  server.registerTool(
    'neg_screenshot',
    { title: 'Screenshot', description: 'Deterministic screenshot of a demo at a tick (headless Chromium). Returns the PNG for visual review.', inputSchema: { demo: z.string(), tick: z.number().int().nonnegative().optional(), bot: z.string().optional(), seed: z.number().int().optional() } },
    async ({ demo, tick, bot, seed }) => {
      const p = await loadProject(resolve(rootDir, 'demos', demo))
      const sc = p.demo?.screenshot
      const shot = await takeScreenshot({ root: rootDir, demo, tick: tick ?? sc?.tick ?? 300, bot: bot ?? sc?.bot ?? null, seed: seed ?? sc?.seed ?? 0, width: p.demo?.viewSize?.w, height: p.demo?.viewSize?.h })
      return image(readFileSync(shot.path).toString('base64'), shot)
    },
  )

  server.registerTool(
    'neg_assets',
    {
      title: 'Asset forge',
      description: 'gen: data/forge.yaml → assets/*.png|wav + manifest.json; contact sheets / waveforms (reports/assets/<id>) are returned as images for visual review — read issues FIRST, only look at images when ok. check: files ↔ manifest ↔ generator. Any issue → ok=false.',
      inputSchema: { action: z.enum(['gen', 'check']), demo: target.demo, project: target.project, force: z.boolean().optional().describe('gen: write even if the keepFrames continuity gate fails') },
    },
    async ({ action, demo, project, force }) => {
      const p = await load({ demo, project })
      if (action === 'check') return text(checkAssets(p))
      const r = generateAssets(p, { reviewDir: resolve(rootDir, 'reports', 'assets', p.demo?.id ?? p.name), force })
      const summary = { ok: r.ok, outDir: r.outDir, written: r.written, issues: r.issues, diff: r.diff, assets: summarize(r) }
      return { content: [{ type: 'text' as const, text: JSON.stringify(summary) }, ...r.review.map((f) => ({ type: 'image' as const, data: readFileSync(f).toString('base64'), mimeType: 'image/png' }))] }
    },
  )

  server.registerTool(
    'neg_stress',
    {
      title: 'Stress (T4)',
      description: 'Real-Chromium frame-time percentiles (p50/p95/p99), dropped frames and optional soak (memory / scene-tree growth) at a stress workload (?stress=L). SwiftShader = upper bound. ok=false lists budget violations.',
      inputSchema: { demo: z.string(), level: z.number().int().positive().optional(), seconds: z.number().int().positive().optional(), soak: z.number().int().nonnegative().optional() },
    },
    async ({ demo, level, seconds, soak }) => {
      const r = await runStress({ root: rootDir, demo, level, seconds, soak })
      return text(r)
    },
  )

  server.registerTool(
    'neg_ship',
    {
      title: 'Ship gate (T5)',
      description: 'Production build (vite) → first-screen size per entry → load the BUILT pages in Chromium (0 JS errors). Returns the real-device checklist (touch / audio unlock / save / orientation / fps) that only a human can confirm.',
      inputSchema: { demo: z.string().optional(), games: z.boolean().optional(), maxKb: z.number().int().positive().optional() },
    },
    async ({ demo, games, maxKb }) => text(await runShip({ root: rootDir, project: games ? 'games' : 'demos', only: demo ? [demo] : undefined, maxKb })),
  )

  server.registerTool(
    'neg_visual_diff',
    { title: 'Visual diff', description: 'Fresh screenshot vs reports/baseline/<name>.png (pixelmatch). Drift > 0.1% → ok=false. update=true refreshes baseline.', inputSchema: { demo: z.string(), tick: z.number().int().optional(), bot: z.string().optional(), seed: z.number().int().optional(), update: z.boolean().optional() } },
    async ({ demo, tick, bot, seed, update }) => {
      const p = await loadProject(resolve(rootDir, 'demos', demo))
      const sc = p.demo?.screenshot
      const t = tick ?? sc?.tick ?? 300
      const b = bot ?? sc?.bot ?? null
      const s = seed ?? sc?.seed ?? 0
      const shot = await takeScreenshot({ root: rootDir, demo, tick: t, bot: b, seed: s, width: p.demo?.viewSize?.w, height: p.demo?.viewSize?.h })
      const name = shotName(demo, t, b, s)
      const baseline = baselinePath(reportsDir(rootDir), name)
      if (update || !existsSync(baseline)) {
        const { copyFileSync, mkdirSync } = await import('node:fs')
        mkdirSync(resolve(baseline, '..'), { recursive: true })
        copyFileSync(shot.path, baseline)
        return text({ ok: true, updated: true, baseline, hash: shot.hash })
      }
      return text({ ...diffPng(baseline, shot.path, diffPath(reportsDir(rootDir), name)), hash: shot.hash })
    },
  )

  // ── 会话：文本化调试器 ──────────────────────────────────────────────────────
  const sessionTarget = { sessionId: z.string() }
  const getSession = (id: string): Session => {
    const s = sessions.get(id)
    if (!s) throw new Error(`unknown session ${id}`)
    return s
  }

  server.registerTool(
    'neg_session_open',
    { title: 'Open session', description: 'Create a live World for a demo/project. Returns sessionId. Optionally attach a bot.', inputSchema: { ...target, scene: z.string().optional(), seed: z.number().int().optional(), bot: z.string().optional() } },
    async ({ demo, project, scene, seed, bot }) => {
      const p = await load({ demo, project })
      const key = scene ?? defaultSceneKey(p)
      const b = bot ? p.bots[bot] : null
      if (bot && !b) throw new Error(`unknown bot "${bot}"`)
      const world = createProjectWorld(getScene(p, key), seed ?? 0, p.content, p.components)
      const id = `s${++sessionCounter}`
      sessions.set(id, { world, project: p, bot: b ?? null, botRng: b ? new Rng(botSeed(b.name, seed ?? 0)) : null, snapshot: null })
      return text({ sessionId: id, scene: key, tick: world.tick, hash: world.hash(), bot: bot ?? null })
    },
  )

  server.registerTool(
    'neg_session_step',
    { title: 'Step session', description: 'Advance the session world N ticks (bot decides each tick if attached).', inputSchema: { ...sessionTarget, ticks: z.number().int().positive().default(1) } },
    async ({ sessionId, ticks }) => {
      const s = getSession(sessionId)
      for (let i = 0; i < ticks; i++) {
        if (s.bot && s.botRng) {
          const self = findSelf(s.world, s.bot.selfTag ?? 'player')
          const p = s.bot.decide(s.world, self, { rng: s.botRng, skill: s.bot.skill ?? 0.5, tick: s.world.tick })
          if (!isEmptyInput(p)) s.world.setInput(p)
        }
        s.world.step()
      }
      return text({ sessionId, tick: s.world.tick, hash: s.world.hash(), entities: s.world.stats().entities, over: s.project.scenes[defaultSceneKey(s.project)]?.isOver?.(s.world) ?? false })
    },
  )

  server.registerTool(
    'neg_session_input',
    { title: 'Inject input', description: 'Set input for the next step: buttons {a:true}, axes {x:1}, pointers [{id,x,y,down}]. Persists until changed (buttons/axes).', inputSchema: { ...sessionTarget, buttons: z.record(z.string(), z.boolean()).optional(), axes: z.object({ x: z.number().optional(), y: z.number().optional() }).optional(), pointers: z.array(z.object({ id: z.number(), x: z.number(), y: z.number(), down: z.boolean() })).optional() } },
    async ({ sessionId, buttons, axes, pointers }) => {
      const s = getSession(sessionId)
      const p: PartialInput = { axes, buttons: buttons as PartialInput['buttons'], pointers }
      s.world.setInput(clonePartial(p))
      return text({ sessionId, tick: s.world.tick, pending: p })
    },
  )

  server.registerTool(
    'neg_session_snapshot',
    { title: 'Snapshot', description: 'Capture the session world state (for later restore / branching).', inputSchema: sessionTarget },
    async ({ sessionId }) => {
      const s = getSession(sessionId)
      s.snapshot = s.world.snapshot()
      return text({ sessionId, tick: s.world.tick, hash: s.world.hash() })
    },
  )

  server.registerTool(
    'neg_session_restore',
    { title: 'Restore', description: 'Restore the last snapshot of this session.', inputSchema: sessionTarget },
    async ({ sessionId }) => {
      const s = getSession(sessionId)
      if (!s.snapshot) throw new Error('no snapshot in this session')
      s.world.restore(s.snapshot)
      return text({ sessionId, tick: s.world.tick, hash: s.world.hash() })
    },
  )

  server.registerTool(
    'neg_session_close',
    { title: 'Close session', description: 'Dispose a session.', inputSchema: sessionTarget },
    async ({ sessionId }) => {
      sessions.delete(sessionId)
      return text({ sessionId, closed: true })
    },
  )

  const transport = new StdioServerTransport()
  await server.connect(transport)
  console.error(`[neg-mcp] root=${rootDir} sessions=memory`)
}

const isMain = (): boolean => {
  const argv1 = process.argv[1]
  if (!argv1) return false
  try {
    return resolve(argv1).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
  } catch {
    return false
  }
}

if (isMain()) {
  startMcp().catch((err: unknown) => {
    console.error('[neg-mcp] fatal:', err)
    process.exit(1)
  })
}
