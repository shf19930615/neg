import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { build, preview, type PreviewServer } from 'vite'
import { defaultSceneKey, getScene, loadProject, runHeadless } from '@neg/core-api'
import { launchChromium } from './screenshot'
import { repoProjectRoot, type ProjectKind, type ProjectRef } from './project'

/**
 * 发布门禁（T5）：生产构建（vite build）→ 每个入口的首屏字节预算 → 真实 Chromium 加载构建产物（0 JS 错误 / 0 加载失败）
 * → 打印真机清单（触屏 / 音频解锁 / 存档 / 横竖屏 / 60 fps：这些只能在真机上由人确认，诚实地说工具证不了）。
 */

/** 用 ProjectKind（含仓库外项目 'external'） */
export type ShipProject = ProjectKind

export interface ShipEntry {
  id: string
  /** 首屏字节 = html + 入口脚本及其静态 import 的 chunk + css（KB） */
  firstScreenKb: number
  htmlKb: number
  jsKb: number
  cssKb: number
  files: number
}

export interface ShipSmoke {
  id: string
  ok: boolean
  errors: string[]
  /** stepTo(30) 后的哈希 */
  hash: string
  /** 同 seed / tick 的无头哈希（Node）与 matchesHeadless：跨运行时哈希不保证（Math.sin 1 ulp），一致是加分项、不一致不算失败 */
  headlessHash: string | null
  matchesHeadless: boolean | null
}

export interface ShipOptions {
  root: string
  /** 哪个多页项目（默认 demos）。给了 ref 时忽略 */
  project?: ProjectKind
  /** 项目坐标（仓库外的项目 / 任意目录）；不给 = 仓库内 <root>/<project>（整个多页项目） */
  ref?: ProjectRef
  /** 只报告 / 冒烟这些入口（构建仍是整个项目） */
  only?: string[]
  outDir?: string
  /** 每个入口的首屏预算（KB） */
  maxKb?: number
  skipBuild?: boolean
  skipSmoke?: boolean
}

export interface ShipResult {
  ok: boolean
  project: ProjectKind
  outDir: string
  totalMb: number
  entries: ShipEntry[]
  smoke: ShipSmoke[]
  problems: string[]
  /** 真机清单：工具证不了、必须由人在目标设备上确认 */
  checklist: string[]
}

export const REAL_DEVICE_CHECKLIST = [
  '目标手机浏览器（iOS Safari + Android Chrome）打开：画面铺满、无黑边 / 拉伸（screen 四模式）',
  '触屏：点击 / 拖动 / 多指手势与鼠标等价（03-input 的手势徽章）',
  '首次触摸后出声（音频解锁）；静音开关有效；BGM 循环无咔哒',
  '刷新页面存档仍在（localStorage）；清缓存后回到默认',
  '横屏 ↔ 竖屏切换不丢状态（或按设计重排）',
  '连续玩 10 分钟：帧率稳定、不发热异常、内存不涨（neg stress 的真机版）',
  '弱网 / 慢设备：首屏加载 < 3 s（看本报告的首屏 KB）；加载中有反馈',
  '无控制台错误 / 警告（真机远程调试）',
]

const kb = (n: number): number => Math.round(n / 102.4) / 10
const sizeOf = (file: string): number => (existsSync(file) ? statSync(file).size : 0)

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

/** 入口脚本的静态 import 闭包（vite 多页构建把共享代码拆成 chunk：首屏必须把它算进去） */
function staticImports(file: string, seen = new Set<string>()): string[] {
  if (seen.has(file)) return []
  seen.add(file)
  const out = [file]
  const src = readFileSync(file, 'utf8')
  // 压缩产物：import{a as b}from"./chunk.js"（from 前没有空格）与 import"./x.js" 都要认
  for (const m of src.matchAll(/import\s*(?:[^'";]*?from\s*)?["']([^"']+)["']/g)) {
    const spec = m[1]!
    if (!spec.startsWith('.')) continue
    out.push(...staticImports(resolve(file, '..', spec), seen))
  }
  return out
}

/** 首屏字节：html + 入口脚本及其静态 import 链 + modulepreload（共享 chunk 在这里）+ 样式表 */
export function firstScreenSizes(htmlFile: string): { htmlKb: number; jsKb: number; cssKb: number; files: number } {
  const html = readFileSync(htmlFile, 'utf8')
  const dir = resolve(htmlFile, '..')
  let js = 0
  let css = 0
  let files = 1
  const seen = new Set<string>()
  const addJs = (rel: string): void => {
    for (const f of staticImports(resolve(dir, rel), seen)) {
      js += sizeOf(f)
      files++
    }
  }
  for (const m of html.matchAll(/<script[^>]*src=["']([^"']+)["']/g)) addJs(m[1]!)
  // vite 的 modulepreload 是首屏必载：Pixi 等共享 chunk 在这里，不在入口脚本的 import 里（曾漏算 → 每个 demo 只有 8 KB）
  for (const m of html.matchAll(/<link[^>]*rel=["']modulepreload["'][^>]*href=["']([^"']+)["']/g)) addJs(m[1]!)
  for (const m of html.matchAll(/<link[^>]*href=["']([^"']+\.css)["']/g)) {
    css += sizeOf(resolve(dir, m[1]!))
    files++
  }
  return { htmlKb: kb(statSync(htmlFile).size), jsKb: kb(js), cssKb: kb(css), files }
}

export async function runShip(opts: ShipOptions): Promise<ShipResult> {
  const kind = opts.project === 'games' ? 'games' : 'demos'
  const ref = opts.ref ?? repoProjectRoot(opts.root, kind)
  const project = ref.kind
  const projectDir = ref.viteRoot
  const configFile = join(projectDir, 'vite.config.ts')
  if (!existsSync(configFile)) throw new Error(`vite config not found: ${configFile}`)
  // 多页项目 = 一个 root 下很多入口（outDir/<id>/index.html）；仓库外项目 = 一个入口（outDir/index.html）
  const multi = ref.kind !== 'external'
  const outDir = resolve(opts.outDir ?? join(ref.reportsDir, 'ship', multi ? project : ref.id))
  const maxKb = opts.maxKb ?? 1500
  if (!opts.skipBuild) {
    await build({ configFile, root: projectDir, logLevel: 'silent', build: { outDir, emptyOutDir: true } })
  }
  const all = walk(outDir)
  const totalMb = Math.round((all.reduce((s, f) => s + statSync(f).size, 0) / (1024 * 1024)) * 100) / 100
  // 入口 = outDir/<id>/index.html（多页项目的 hub index.html 不算；仓库外项目只有 outDir/index.html）；relative 在 Windows 下是反斜杠
  const entryIds = (f: string): string[] => relative(outDir, f).split(/[\\/]/)
  const entries: ShipEntry[] = all
    .filter((f) => {
      const parts = entryIds(f)
      return multi ? parts.length === 2 && parts[1] === 'index.html' : parts.length === 1 && parts[0] === 'index.html'
    })
    .map((f) => {
      const id = multi ? relative(outDir, f).split(/[\\/]/)[0]! : ref.id
      const s = firstScreenSizes(f)
      return { id, firstScreenKb: Math.round((s.htmlKb + s.jsKb + s.cssKb) * 10) / 10, ...s }
    })
    .filter((e) => !opts.only || opts.only.includes(e.id))
    .sort((a, b) => a.id.localeCompare(b.id))
  const problems: string[] = []
  for (const e of entries) if (e.firstScreenKb > maxKb) problems.push(`${e.id}: 首屏 ${e.firstScreenKb} KB > ${maxKb} KB`)
  if (opts.only) for (const id of opts.only) if (!entries.some((e) => e.id === id)) problems.push(`${id}: 构建产物里没有这个入口`)
  const smoke: ShipSmoke[] = []
  if (!opts.skipSmoke && entries.length) {
    let server: PreviewServer | null = null
    let browser: Awaited<ReturnType<typeof launchChromium>> | null = null
    try {
      server = await preview({ configFile, root: projectDir, logLevel: 'silent', build: { outDir }, preview: { host: '127.0.0.1', port: 4173, strictPort: false } })
      const base = server.resolvedUrls?.local?.[0] ?? 'http://127.0.0.1:4173/'
      browser = await launchChromium()
      for (const e of entries) {
        const page = await browser.newPage({ viewport: { width: 800, height: 600 } })
        const errors: string[] = []
        page.on('pageerror', (err) => errors.push(`pageerror ${err.message}`))
        page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('Failed to load resource')) errors.push(`console ${m.text()}`) })
        page.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('favicon')) errors.push(`${r.status()} ${r.url()}`) })
        let hash = ''
        try {
          await page.goto(`${base}${multi ? `${e.id}/` : ''}index.html?deterministic=1&seed=0`, { waitUntil: 'load', timeout: 30_000 })
          await page.waitForFunction(() => (window as unknown as { __neg?: { isReady: boolean } }).__neg?.isReady === true, null, { timeout: 30_000 })
          hash = await page.evaluate(() => (window as unknown as { __neg: { stepTo(t: number): { hash: string } } }).__neg.stepTo(30).hash)
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err))
        }
        await page.close()
        const ok = errors.length === 0 && hash.length > 0
        if (!ok) problems.push(`${e.id}: 构建产物冒烟失败（${errors.join('；') || 'no hash'}）`)
        let headlessHash: string | null = null
        if (multi ? project === 'demos' : true) {
          try {
            // 多页项目按入口 id 找目录；仓库外项目就是项目目录本身
            const p = await loadProject(multi ? join(ref.viteRoot, e.id) : ref.dir)
            const key = defaultSceneKey(p)
            // 与壳一致：deterministic 模式下页面跑的是 demo.screenshot.bot
            const botKey = p.demo?.screenshot?.bot ?? null
            const bot = botKey ? (p.demo?.bots?.[botKey] ?? p.bots[botKey] ?? null) : null
            headlessHash = runHeadless({ scene: getScene(p, key), sceneKey: key, projectName: p.name, data: p.content, components: p.components, seed: 0, ticks: 30, bot, hashEvery: 0, eventTail: 0 }).hash
          } catch {
            headlessHash = null
          }
        }
        smoke.push({ id: e.id, ok, errors, hash, headlessHash, matchesHeadless: headlessHash === null ? null : headlessHash === hash })
      }
    } finally {
      await browser?.close()
      await server?.close()
    }
  }
  return { ok: problems.length === 0, project, outDir, totalMb, entries, smoke, problems, checklist: REAL_DEVICE_CHECKLIST }
}

export function formatShip(r: ShipResult): string {
  const lines = [`${r.ok ? '✓' : '✗'} ${r.project} 生产构建：${r.entries.length} 个入口 · 产物 ${r.totalMb} MB · ${r.outDir}`]
  for (const e of r.entries) lines.push(`  ${e.firstScreenKb} KB  ${e.id}（html ${e.htmlKb} · js ${e.jsKb} · css ${e.cssKb} · ${e.files} 文件）${r.smoke.find((s) => s.id === e.id)?.ok === false ? '  ✗ 冒烟失败' : ''}`)
  for (const p of r.problems) lines.push(`  ✗ ${p}`)
  lines.push('真机清单（工具证不了，必须人在目标设备上确认）：')
  for (const c of r.checklist) lines.push(`  ☐ ${c}`)
  return lines.join('\n')
}
