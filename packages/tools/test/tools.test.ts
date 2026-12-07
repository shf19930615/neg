import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { afterAll, describe, expect, it } from 'vitest'
import { gate } from './_gates'
import { diffPng, latestReport, readReport, shotName, writeSimulateReport, writeValidationReport } from '../src'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const ROOT = resolve(HERE, '..', '..', '..')
const CLI = join(HERE, '..', 'dist', 'cli.js')
const FIXTURE = join(ROOT, 'packages', 'core-api', 'test', 'fixtures', 'demo-fixture')
const hasDist = existsSync(CLI)
// --project 指向仓库内的 fixture（tsx 要能解析 @neg/*）：T8 之后外部项目的报告落在 <project>/reports —— 测试产物不能留在仓库里（硬规则 14）
afterAll(() => {
  rmSync(join(FIXTURE, 'reports'), { recursive: true, force: true })
})

function png(path: string, w: number, h: number, fill: (x: number, y: number) => [number, number, number, number]): void {
  const img = new PNG({ width: w, height: h })
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b, a] = fill(x, y)
    const i = (y * w + x) * 4
    img.data[i] = r!
    img.data[i + 1] = g!
    img.data[i + 2] = b!
    img.data[i + 3] = a!
  }
  writeFileSync(path, PNG.sync.write(img))
}

describe('visual-diff', () => {
  it('相同图片差异 0；一个像素不同 → 比例 1/16；超限失败；尺寸不同失败', () => {
    const dir = mkdtempSync(join(tmpdir(), 'neg-diff-'))
    const a = join(dir, 'a.png')
    const b = join(dir, 'b.png')
    const c = join(dir, 'c.png')
    png(a, 4, 4, () => [255, 0, 0, 255])
    png(b, 4, 4, () => [255, 0, 0, 255])
    png(c, 4, 4, (x, y) => (x === 0 && y === 0 ? [0, 0, 0, 255] : [255, 0, 0, 255]))
    const same = diffPng(a, b, join(dir, 'd1.png'))
    expect(same.diffPixels).toBe(0)
    expect(same.ok).toBe(true)
    expect(existsSync(same.diffImage)).toBe(true)
    const one = diffPng(a, c, join(dir, 'd2.png'))
    expect(one.diffPixels).toBe(1)
    expect(one.ratio).toBeCloseTo(1 / 16)
    expect(one.ok).toBe(false) // 0.1% 上限
    expect(diffPng(a, c, join(dir, 'd3.png'), { maxRatio: 0.5 }).ok).toBe(true)
    const small = join(dir, 'small.png')
    png(small, 2, 2, () => [255, 0, 0, 255])
    expect(diffPng(a, small, join(dir, 'd4.png'))).toMatchObject({ ok: false, reason: expect.stringContaining('size mismatch') })
    expect(shotName('01-x', 300, 'bot', 7)).toBe('01-x-300-bot-7')
    expect(shotName('01-x', 300, null, undefined)).toBe('01-x-300-0')
  })
})

describe('reports', () => {
  it('simulate / validate 写盘；latestReport 按前缀取最新；readReport 往返', () => {
    const root = mkdtempSync(join(tmpdir(), 'neg-reports-'))
    const sim = { project: 'p', scene: 's', runsPerBot: 2, maxTicks: 100, metrics: ['ticks'], bots: [{ bot: 'a', skill: 0.5, runs: [], stats: { ticks_p50: 50 } }] }
    const w1 = writeSimulateReport(root, sim, 'demo-a')
    expect(existsSync(w1.json)).toBe(true)
    expect(readFileSync(w1.md, 'utf8')).toContain('| a |')
    const w2 = writeSimulateReport(root, sim, 'demo-b')
    expect(latestReport(root, 'demo-a')).toBe(w1.json)
    expect(latestReport(root, 'demo-b')).toBe(w2.json)
    expect(latestReport(root, 'demo-c')).toBeNull()
    expect(readReport(w1.json).scene).toBe('s')
    const v = writeValidationReport(root, { pass: true, name: 'n', scene: 's', results: [] }, 'demo-a')
    expect(existsSync(v)).toBe(true)
    expect(readFileSync(v, 'utf8')).toContain('✅')
  })
})

describe.skipIf(gate(hasDist, 'dist（先 corepack pnpm build）'))('neg CLI (dist)', () => {
  /** 异步跑 CLI：execFileSync / spawnSync 会卡住 vitest worker 的事件循环几十秒 → onTaskUpdate RPC 超时（用例全绿却退出码 1） */
  const exec = (args: string[]): Promise<{ code: number; stdout: string; stderr: string }> =>
    new Promise((resolve) => {
      execFile(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
        const code: unknown = err ? (err as { code?: unknown }).code : 0
        resolve({ code: typeof code === 'number' ? code : 1, stdout: stdout ?? '', stderr: stderr ?? '' })
      })
    })
  const run = async (args: string[], root: string): Promise<unknown> => JSON.parse((await exec(['--root', root, '--project', FIXTURE, ...args])).stdout)

  it('list / run / inspect / probe / simulate / validate', async () => {
    const root = mkdtempSync(join(tmpdir(), 'neg-cli-'))
    const scenes = (await run(['list', 'scenes'], root)) as Array<{ key: string }>
    expect(scenes[0]?.key).toBe('fixture')
    const bots = (await run(['list', 'bots'], root)) as Array<{ name: string }>
    expect(bots.map((b) => b.name)).toEqual(['runner', 'lazy'])
    const r = (await run(['run', '--ticks', '30', '--seed', '1', '--bot', 'runner'], root)) as { ticks: number; hash: string; bot: string }
    expect(r.ticks).toBe(30)
    expect(r.bot).toBe('runner')
    expect(r.hash).toHaveLength(16)
    const insp = (await run(['inspect', '--tick', '10', '--query', 'Position & Tag', '--limit', '2'], root)) as { rows: unknown[]; tick: number }
    expect(insp.tick).toBe(10)
    expect(insp.rows).toHaveLength(1)
    const pr = (await run(['probe'], root)) as { ok: boolean; demos: Array<{ ok: boolean }> }
    expect(pr.ok).toBe(true)
    const sm = (await run(['simulate', '--bots', 'runner', '--runs', '2', '--ticks', '300'], root)) as { bots: Array<{ stats: Record<string, number> }>; report: string }
    expect(sm.bots[0]?.stats.ticks_p50).toBe(101)
    expect(existsSync(sm.report)).toBe(true)
    const v = (await run(['validate'], root)) as { pass: boolean; unfalsifiable: string[] }
    expect(v.pass).toBe(true)
    expect(v.unfalsifiable).toHaveLength(1)
  })

  it('出错：stderr JSON + 退出码 1', async () => {
    const root = mkdtempSync(join(tmpdir(), 'neg-cli-'))
    const r = await exec(['--root', root, '--project', FIXTURE, 'run', '--bot', 'nope'])
    expect(r.code).toBe(1)
    expect(JSON.parse(r.stderr.trim().split('\n').pop()!)).toEqual({ error: expect.stringContaining('unknown bot') })
  })

  it('coverage --root 指向仓库：结构正确（未达标时退出码 1 但仍输出 JSON）', async () => {
    const r = await exec(['--root', ROOT, 'coverage'])
    const cov = JSON.parse(r.stdout) as { modules: Array<{ module: string; total: number }>; ok: boolean }
    expect(cov.modules.map((m) => m.module)).toEqual(expect.arrayContaining(['core', 'input', 'world', 'probe', '@neg/platform', '@neg/render-pixi', '@neg/content']))
    expect(cov.modules.find((m) => m.module === 'core')!.total).toBeGreaterThan(10)
    expect(r.code).toBe(cov.ok ? 0 : 1)
  })
})

describe('截图健康检查（无浏览器部分）', () => {
  it('imageStats：色数与墨水比（背景 = 出现最多的颜色）', async () => {
    const { PNG } = await import('pngjs')
    const { imageStats, checkHealth } = await import('../src/screenshot')
    const png = new PNG({ width: 4, height: 2 })
    // 一半背景 (10,20,30)，一半两种前景
    for (let i = 0; i < 8; i++) {
      const [r, g, b] = i < 4 ? [10, 20, 30] : i < 6 ? [200, 0, 0] : [0, 200, 0]
      png.data[i * 4] = r
      png.data[i * 4 + 1] = g
      png.data[i * 4 + 2] = b
      png.data[i * 4 + 3] = 255
    }
    const s = imageStats(PNG.sync.write(png))
    expect([s.colors, s.inkRatio]).toEqual([3, 0.5])
    const blank = imageStats(PNG.sync.write(new PNG({ width: 3, height: 3 })))
    expect([blank.colors, blank.inkRatio]).toEqual([1, 0])
    // 健康规则
    const okStats = { views: 10, visible: 10, batches: 2, culled: 0, texts: 0 }
    expect(checkHealth({ jsErrors: [], image: s, stats: okStats, budget: { maxBatches: 4, minVisible: 5, minColors: 2 } })).toEqual([])
    const problems = checkHealth({ jsErrors: ['pageerror: boom'], image: blank, stats: { ...okStats, batches: 9, visible: 2 }, budget: { maxBatches: 4, minVisible: 5 } })
    expect(problems).toEqual(['pageerror: boom', '画面色数 1 < 8（疑似空白）', '墨水比 0.00% < 0.5%（疑似空白）', 'batches 9 > 4', 'visible 2 < 5'])
    expect(checkHealth({ jsErrors: [], image: s, stats: null, budget: { maxBatches: 1, minColors: 2 } })).toEqual(['有绘制预算但页面没有暴露 window.__neg.stats()'])
  })
})
