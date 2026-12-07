import { existsSync, rmSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { gate } from './_gates'
import { findChromiumExecutable } from '../src'

/** 真实 stdio 集成：spawn dist/mcp.js，用 SDK Client 调工具（与 Claude Code 的接法一致）。 */

const HERE = fileURLToPath(new URL('.', import.meta.url))
const ROOT = resolve(HERE, '..', '..', '..')
const MCP = join(HERE, '..', 'dist', 'mcp.js')
const FIXTURE = join(ROOT, 'packages', 'core-api', 'test', 'fixtures', 'demo-fixture')
const hasDist = existsSync(MCP)
const hasDemos = existsSync(join(ROOT, 'demos', 'vite.config.ts')) && existsSync(join(ROOT, 'demos', '00-smoke', 'demo.ts'))

type Text = { content: Array<{ type: string; text?: string; data?: string }> }
const parse = (r: unknown): unknown => JSON.parse((r as Text).content[0]!.text ?? 'null')

describe.skipIf(gate(hasDist, 'mcp.js（先 corepack pnpm build）'))('neg MCP server over stdio', () => {
  let client: Client
  let transport: StdioClientTransport
  // root = 仓库根（coverage 需要看到 packages/ 与 demos/）；simulate 写出的 fixture 报告在 afterAll 清掉
  const written: string[] = []

  beforeAll(async () => {
    transport = new StdioClientTransport({ command: process.execPath, args: [MCP, '--root', ROOT] })
    client = new Client({ name: 'neg-test', version: '0' })
    await client.connect(transport)
  })
  afterAll(async () => {
    await client.close()
    for (const f of written) if (existsSync(f)) unlinkSync(f)
  })

  it('工具清单', async () => {
    const tools = await client.listTools()
    const names = tools.tools.map((t) => t.name)
    expect(names).toEqual(expect.arrayContaining([
      'neg_list', 'neg_docs', 'neg_run', 'neg_inspect', 'neg_replay', 'neg_probe', 'neg_simulate', 'neg_validate', 'neg_coverage',
      'neg_screenshot', 'neg_visual_diff', 'neg_assets', 'neg_session_open', 'neg_session_step', 'neg_session_input', 'neg_session_snapshot', 'neg_session_restore', 'neg_session_close',
    ]))
    expect(names.every((n) => n.startsWith('neg_'))).toBe(true)
  })

  it('neg_list / neg_run / neg_inspect / neg_probe / neg_simulate / neg_validate', async () => {
    const scenes = parse(await client.callTool({ name: 'neg_list', arguments: { kind: 'scenes', project: FIXTURE } })) as Array<{ key: string }>
    expect(scenes[0]?.key).toBe('fixture')
    const run = parse(await client.callTool({ name: 'neg_run', arguments: { project: FIXTURE, ticks: 30, seed: 1 } })) as { ticks: number; hash: string }
    expect(run.ticks).toBe(30)
    expect(run.hash).toHaveLength(16)
    const insp = parse(await client.callTool({ name: 'neg_inspect', arguments: { project: FIXTURE, tick: 10, query: 'Position & Tag' } })) as { rows: unknown[] }
    expect(insp.rows).toHaveLength(1)
    const probe = parse(await client.callTool({ name: 'neg_probe', arguments: { project: FIXTURE } })) as { ok: boolean; probes: unknown[] }
    expect(probe.ok).toBe(true)
    expect(probe.probes).toHaveLength(1)
    const sim = parse(await client.callTool({ name: 'neg_simulate', arguments: { project: FIXTURE, bots: 'runner', runs: 2, ticks: 300 } })) as { bots: Array<{ stats: Record<string, number> }>; report: string; markdown: string }
    expect(sim.bots[0]?.stats.ticks_p50).toBe(101)
    expect(existsSync(sim.report)).toBe(true)
    written.push(sim.report, sim.markdown)
    const v = parse(await client.callTool({ name: 'neg_validate', arguments: { project: FIXTURE } })) as { pass: boolean; unfalsifiable: string[]; markdown: string }
    expect(v.pass).toBe(true)
    expect(v.unfalsifiable).toHaveLength(1)
    written.push(v.markdown)
  })

  it.skipIf(gate(hasDemos, 'demos/'))('neg_assets：check 读回 15-assets 的落盘文件；gen 返回目检图（MCP image）与 JSON 摘要', async () => {
    const check = parse(await client.callTool({ name: 'neg_assets', arguments: { action: 'check', demo: '15-assets' } })) as { ok: boolean; files: unknown[]; issues: string[] }
    expect([check.ok, check.files.length, check.issues]).toEqual([true, 7, []])
    const gen = (await client.callTool({ name: 'neg_assets', arguments: { action: 'gen', demo: '15-assets' } })) as Text
    const images = gen.content.filter((c) => c.type === 'image')
    const summary = JSON.parse(gen.content[0]!.text ?? '{}') as { ok: boolean; written: string[]; assets: Array<{ key: string; issues: string[] }> }
    expect([summary.ok, summary.written.length, summary.assets.every((a) => a.issues.length === 0)]).toEqual([true, 8, true])
    expect(images).toHaveLength(7) // 3 张联系表 + 4 张波形图：AI 先读 issues，ok 才看图
    expect(images.every((c) => (c as { data?: string }).data?.length ?? 0 > 0)).toBe(true)
    const bad = await client.callTool({ name: 'neg_assets', arguments: { action: 'gen', project: join(ROOT, 'packages', 'tools', 'test', 'fixtures', 'forge-fixture'), force: true } })
    const badText = JSON.parse((bad as Text).content[0]!.text ?? '{}') as { ok: boolean; issues: string[]; written: string[] }
    expect([badText.ok, badText.issues, badText.written]).toEqual([false, ['bad: paletteSize 4 > 2'], ['bad.png', 'manifest.json']])
    rmSync(join(ROOT, 'packages', 'tools', 'test', 'fixtures', 'forge-fixture', 'assets'), { recursive: true, force: true }) // 夹具目录不留产物
    expect(parse(await client.callTool({ name: 'neg_assets', arguments: { action: 'check', project: join(ROOT, 'packages', 'tools', 'test', 'fixtures', 'forge-fixture') } }))).toMatchObject({ ok: false })
  })

  it('neg_session_*：open → input → step → snapshot → step → restore → inspect → close', async () => {
    const open = parse(await client.callTool({ name: 'neg_session_open', arguments: { project: FIXTURE, seed: 1 } })) as { sessionId: string; tick: number; hash: string }
    expect(open.tick).toBe(0)
    const sid = open.sessionId
    await client.callTool({ name: 'neg_session_input', arguments: { sessionId: sid, buttons: { b: true } } })
    const s1 = parse(await client.callTool({ name: 'neg_session_step', arguments: { sessionId: sid, ticks: 10 } })) as { tick: number; hash: string }
    expect(s1.tick).toBe(10)
    const snap = parse(await client.callTool({ name: 'neg_session_snapshot', arguments: { sessionId: sid } })) as { hash: string }
    const s2 = parse(await client.callTool({ name: 'neg_session_step', arguments: { sessionId: sid, ticks: 20 } })) as { tick: number; hash: string }
    expect(s2.tick).toBe(30)
    expect(s2.hash).not.toBe(snap.hash)
    const restored = parse(await client.callTool({ name: 'neg_session_restore', arguments: { sessionId: sid } })) as { tick: number; hash: string }
    expect(restored.tick).toBe(10)
    expect(restored.hash).toBe(snap.hash)
    const again = parse(await client.callTool({ name: 'neg_session_step', arguments: { sessionId: sid, ticks: 20 } })) as { tick: number; hash: string }
    expect(again.hash).toBe(s2.hash) // 分支后重走 20 tick 与原路径一致
    const insp = parse(await client.callTool({ name: 'neg_inspect', arguments: { sessionId: sid, query: 'Position & Tag' } })) as { rows: Array<{ Position: { x: number } }> }
    expect(insp.rows[0]?.Position.x).toBeCloseTo(60) // (60+60)/60 × 30
    const closed = parse(await client.callTool({ name: 'neg_session_close', arguments: { sessionId: sid } }))
    expect(closed).toEqual({ sessionId: sid, closed: true })
    const err = (await client.callTool({ name: 'neg_session_step', arguments: { sessionId: sid, ticks: 1 } })) as { isError?: boolean; content: Array<{ text?: string }> }
    expect(err.isError).toBe(true) // SDK 把工具错误作为 isError 内容返回，不是 reject
    expect(err.content[0]?.text).toContain('unknown session')
  })

  it('neg_coverage：结构 + 认领/豁免状态如实报告', async () => {
    const r = parse(await client.callTool({ name: 'neg_coverage', arguments: {} })) as { ok: boolean; summary: string; modules: Array<{ module: string; total: number; covered: number; owners: string[]; uncovered: string[] }> }
    const core = r.modules.find((m) => m.module === 'core')!
    expect(core.total).toBeGreaterThan(10)
    const platform = r.modules.find((m) => m.module === '@neg/platform')!
    expect(platform.owners).toEqual(['00-smoke', '14-audio']) // harness + WebAudio 桥
    expect(platform.uncovered).toEqual([]) // 认领的模块必须 100%
    expect(r.summary).toContain('API coverage')
    expect(r.ok).toBe(r.modules.every((m) => m.uncovered.length === 0 || m.owners.length === 0)) // 未认领模块靠豁免放行，认领的必须全覆盖
  })

  it('neg_replay：对象直接传入', async () => {
    const run = parse(await client.callTool({ name: 'neg_run', arguments: { project: FIXTURE, ticks: 30, seed: 1, bot: 'runner', record: true } })) as { record: unknown }
    const rep = parse(await client.callTool({ name: 'neg_replay', arguments: { project: FIXTURE, record: run.record } })) as { ok: boolean }
    expect(rep.ok).toBe(true)
  })

  it.skipIf(gate(hasDemos && !!findChromiumExecutable(), 'demos/ 与 Playwright Chromium'))('neg_screenshot：返回 PNG 图片与元数据', async () => {
    const r = (await client.callTool({ name: 'neg_screenshot', arguments: { demo: '00-smoke', tick: 60, seed: 1 } })) as Text
    const img = r.content.find((c) => c.type === 'image')
    expect(img?.data).toBeTruthy()
    expect((img?.data ?? '').length).toBeGreaterThan(1000)
    const meta = JSON.parse(r.content.find((c) => c.type === 'text')!.text!) as { width: number; height: number; hash: string }
    expect(meta.width).toBeGreaterThan(0)
    expect(meta.hash).toHaveLength(16)
  }, 120_000)
})
