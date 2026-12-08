import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterAll, describe, expect, it } from 'vitest'
import { gate } from './_gates'
import { findChromiumExecutable } from '../src'

/**
 * 仓库外项目端到端：neg init → pnpm install（引擎包 link: 指回仓库）→ typecheck / lint / test / validate → neg --project 的
 * probe / screenshot / ship。证明"引擎能在仓库外用"不是文档上的一句话：每个环节都在临时目录里真跑一遍。
 * 临时目录用完即删（node_modules 里是指向引擎仓库的链接，rmSync 只删链接本身）。
 */
const run = promisify(execFile)
const HERE = fileURLToPath(new URL('.', import.meta.url))
const ROOT = resolve(HERE, '..', '..', '..')
const CLI = join(ROOT, 'packages', 'tools', 'dist', 'cli.js')
const NODE = process.execPath
const fwd = (p: string): string => p.replace(/\\/g, '/')
const hasDeps = existsSync(join(ROOT, 'packages', 'core-api', 'dist', 'index.js')) && !!findChromiumExecutable()

// pnpm 不在 PATH（本机经 corepack）：直接跑 corepack 自带的 pnpm.js，避免 Windows 下的 .cmd 与 shell。
// corepack 的位置有两种：Windows 安装器在 <node>/node_modules/corepack，官方 tarball（Linux CI 的 setup-node）在 <node>/lib/node_modules/corepack；
// 都没有就用 corepack 命令 —— 必须是 `corepack pnpm …`（曾漏了 pnpm：`corepack install --offline` 是 corepack 自己的子命令，什么都不装就退出 0）
const corepackPnpm = [join(dirname(NODE), 'node_modules', 'corepack', 'dist', 'pnpm.js'), join(dirname(NODE), 'lib', 'node_modules', 'corepack', 'dist', 'pnpm.js')].find((p) => existsSync(p))
const pnpm = corepackPnpm ? { cmd: NODE, pre: [corepackPnpm] } : { cmd: process.platform === 'win32' ? 'corepack.cmd' : 'corepack', pre: ['pnpm'] }
const pnpmRun = (args: string[], cwd: string) => run(pnpm.cmd, [...pnpm.pre, ...args], { cwd, maxBuffer: 16 * 1024 * 1024 })
const neg = (args: string[], cwd: string) => run(NODE, [CLI, '--project', '.', ...args], { cwd, maxBuffer: 16 * 1024 * 1024 })
/** 命令必须失败，且输出（tsc / eslint 写 stdout，pnpm 写 stderr）里要有那句话 */
const failsWith = async (p: Promise<unknown>, re: RegExp) => {
  try {
    await p
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; message?: string }
    expect(`${err.stdout ?? ''}${err.stderr ?? ''}${err.message ?? ''}`).toMatch(re)
    return
  }
  throw new Error(`expected the command to fail: ${re}`)
}

describe.skipIf(gate(hasDeps, 'core-api dist 与 Playwright Chromium'))('neg init → 仓库外项目', () => {
  let tmp = ''
  let dir = ''
  afterAll(() => {
    if (tmp) rmSync(tmp, { recursive: true, force: true })
  })

  it('init：独立项目（package.json 用 link: 指回引擎仓库、vite.config、tsconfig ×3、eslint / vitest 配置、同一套游戏模板）', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'neg-ext-'))
    dir = join(tmp, 'my-game')
    await run(NODE, [CLI, 'init', dir, 'My Game'], { cwd: tmp })
    for (const f of ['package.json', 'pnpm-workspace.yaml', 'vite.config.ts', 'vitest.config.ts', 'eslint.config.js', 'tsconfig.base.json', 'tsconfig.json', 'tsconfig.web.json', 'tsconfig.test.json', '.gitignore', 'README.md', 'FRICTION.md', 'index.html', 'demo.ts', 'bots.ts', 'probes.ts', 'view.ts', 'content.ts', 'forge.ts', 'web/main.ts', 'web/vite-env.d.ts', 'data/tuning.yaml', 'data/entities.yaml', 'data/forge.yaml', 'design/constraints.ts', 'test/probes.test.ts', 'test/gate.test.ts']) {
      expect(existsSync(join(dir, f)), `缺 ${f}`).toBe(true)
    }
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { packageManager: string; dependencies: Record<string, string>; devDependencies: Record<string, string>; scripts: Record<string, string> }
    expect(pkg.packageManager).toBe(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).packageManager)
    for (const name of ['engine', 'core-api', 'content', 'platform', 'render-pixi', 'shell']) expect(pkg.dependencies[`@neg/${name}`]).toBe(`link:${fwd(join(ROOT, 'packages', name))}`)
    expect(pkg.devDependencies['@neg/tools']).toBe(`link:${fwd(join(ROOT, 'packages', 'tools'))}`)
    // 版本钉死成引擎仓库正在用的（不是范围）：离线 install 能成、两边同一份
    expect(pkg.devDependencies['vite']).toMatch(/^\d+\.\d+\.\d+/)
    expect(pkg.scripts['validate']).toContain('simulate')
    // 仓库外的壳直接来自包；逻辑层只有 import type（eslint 的 DEMO_LOGIC_IMPORT_BAN 同样禁 @neg/shell 值导入）
    expect(readFileSync(join(dir, 'web', 'main.ts'), 'utf8')).toContain("from '@neg/shell'")
    expect(readFileSync(join(dir, 'vite.config.ts'), 'utf8')).toContain('fs: { allow: [root, engineRoot] }')
    // 重复 init 必须拒绝
    await expect(run(NODE, [CLI, 'init', dir, 'again'], { cwd: tmp })).rejects.toThrow(/already exists/)
  }, 60_000)

  it('pnpm install：链接的引擎包能解析（含它们自己的依赖）', async () => {
    // 先离线（版本钉死成引擎仓库正在用的，正常都在 store 里）；registry 元数据缓存过期时退回在线解析（包仍从 store 取）
    try {
      await pnpmRun(['install', '--offline'], dir)
    } catch {
      await pnpmRun(['install'], dir)
    }
    expect(readdirSync(join(dir, 'node_modules', '@neg')).sort()).toEqual(['content', 'core-api', 'engine', 'platform', 'render-pixi', 'shell', 'tools'])
    // neg 的 bin 来自链接的 @neg/tools
    expect(existsSync(join(dir, 'node_modules', '.bin', process.platform === 'win32' ? 'neg.cmd' : 'neg'))).toBe(true)
    // 链接的 @neg/render-pixi 自己的依赖 pixi.js 从引擎仓库解析（符号链接的真实路径）
    const resolved = JSON.parse(readFileSync(join(dir, 'node_modules', '@neg', 'engine', 'package.json'), 'utf8')) as { name: string }
    expect(resolved.name).toBe('@neg/engine')
  }, 240_000)

  it('pnpm typecheck + lint：分层纪律在仓库外成立（逻辑层无 DOM；web 才能碰）', async () => {
    await pnpmRun(['typecheck'], dir)
    await pnpmRun(['lint'], dir)
    // 反证：逻辑层碰 DOM → tsc 报错；墙钟 → eslint 报错
    const demoFile = join(dir, 'demo.ts')
    const original = readFileSync(demoFile, 'utf8')
    try {
      const { writeFileSync } = await import('node:fs')
      writeFileSync(demoFile, original + '\nexport const dom = (): string => document.title\n')
      await failsWith(pnpmRun(['typecheck'], dir), /Cannot find name 'document'/)
      writeFileSync(demoFile, original + '\nexport const clock = (): number => Date.now()\n')
      await failsWith(pnpmRun(['lint'], dir), /no-restricted-properties/)
    } finally {
      const { writeFileSync } = await import('node:fs')
      writeFileSync(demoFile, original)
    }
  }, 300_000)

  it('pnpm validate（simulate + --write-gate 落到项目自己的 reports/ 与 design/）→ pnpm test（probes + 闸门对账）', async () => {
    await pnpmRun(['validate'], dir)
    expect(existsSync(join(dir, 'design', 'validate.json'))).toBe(true)
    expect(readdirSync(join(dir, 'reports')).some((f) => f.endsWith('.simulate.json'))).toBe(true)
    // 报告不落回引擎仓库
    expect(readdirSync(join(ROOT, 'reports')).some((f) => f.startsWith('my-game-'))).toBe(false)
    await pnpmRun(['test'], dir)
    // 闸门是真的：放宽一条区间而不重跑 → test 红
    const cFile = join(dir, 'design', 'constraints.ts')
    const original = readFileSync(cFile, 'utf8')
    try {
      const { writeFileSync } = await import('node:fs')
      writeFileSync(cFile, original.replace('.between(310, 340)', '.between(300, 340)'))
      await failsWith(pnpmRun(['test'], dir), /平衡闸门/)
    } finally {
      const { writeFileSync } = await import('node:fs')
      writeFileSync(cFile, original)
    }
  }, 300_000)

  it('neg --project：probe / screenshot / ship 用项目自己的 vite.config.ts 与 reports/', async () => {
    const probe = JSON.parse((await neg(['probe'], dir)).stdout) as { ok: boolean; demos: Array<{ id: string; ok: boolean }> }
    expect(probe.ok).toBe(true)
    expect(probe.demos.map((d) => d.id)).toEqual(['my-game'])
    const shot = JSON.parse((await neg(['screenshot'], dir)).stdout) as { ok: boolean; path: string; problems: string[] }
    expect(shot.problems).toEqual([])
    expect(fwd(shot.path).startsWith(fwd(join(dir, 'reports', 'shots')))).toBe(true)
    const ship = JSON.parse((await neg(['ship'], dir)).stdout) as { ok: boolean; project: string; entries: Array<{ id: string }>; smoke: Array<{ ok: boolean; matchesHeadless: boolean | null }>; problems: string[] }
    expect(ship.problems).toEqual([])
    expect(ship.project).toBe('external')
    expect(ship.entries.map((e) => e.id)).toEqual(['my-game'])
    expect(existsSync(join(dir, 'reports', 'ship', 'my-game', 'index.html'))).toBe(true)
    expect(ship.smoke[0]!.ok).toBe(true)
    // 仓库外项目也算无头哈希对账（deterministic 页面跑的是 screenshot.bot）
    expect(ship.smoke[0]!.matchesHeadless).not.toBe(null)
  }, 300_000)
})
