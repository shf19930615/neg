import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  checkForgeManifest, decodePng, decodeWav, diffManifests, encodePng, hashBytes, hashPixels, runForge, sheetDiff,
  type ForgeManifest, type ForgeResult, type ManifestDiff,
} from '@neg/engine'
import type { Project } from './project'

/** 项目里的源文件读取（generator: file）：路径相对项目目录；不存在 → 抛错（runForge 会变成带 key 的问题） */
export function fileLoaderOf(project: Project): (src: string) => Uint8Array {
  return (src) => {
    const file = resolve(project.dir, src)
    if (!existsSync(file)) throw new Error(`源文件不存在：${src}`)
    return new Uint8Array(readFileSync(file))
  }
}

/** 来源政策：外部文件资产（人 / 生图模型交付）必须声明 license，否则 gen 不落盘、check 红 */
export function provenanceIssues(spec: Parameters<typeof runForge>[0]): string[] {
  const out: string[] = []
  for (const s of [...spec.images, ...spec.audio]) {
    if (s.generator === 'file' && !s.license?.trim()) out.push(`${s.key}: 外部文件资产必须声明 license（作者 / 来源 / 许可）—— gen 拒绝落盘`)
  }
  return out
}

/**
 * 资产锻造的落盘层（CLI 与 MCP 共用）：generateAssets = runForge → 延续门禁 → 写 PNG / WAV / manifest.json / 联系表与波形图；
 * checkAssets = 读文件解码 → 对清单哈希 → 重跑生成器对文件 → 预算。全部问题一次性列出，ok = 没有任何问题。
 * 纪律：有问题（规格 / 预算 / 延续 / 来源）默认一个文件都不写；联系表 / 波形图照写（它们就是给 AI 看问题用的）。
 * 外部文件资产（generator: file：人 / 生图模型交付）与生成资产走同一条探针 / 预算 / 清单 / 目检管线，另外必须声明 license
 * （importAsset / writeAssetBrief 在 assets-import.ts）。
 */

export interface GenOptions {
  /** 输出目录（默认 <project>/assets） */
  outDir?: string
  /** 联系表 / 波形图目录（null = 不写） */
  reviewDir?: string | null
  /** 有问题也写文件（延续门禁失败时，人确认后用） */
  force?: boolean
}

export interface GenResult {
  ok: boolean
  outDir: string
  /** 写出的文件（相对 outDir） */
  written: string[]
  /** 联系表 / 波形图（绝对路径）—— Read 它们做目检 */
  review: string[]
  /** 规格 / 预算 / 延续 / 来源 问题 */
  issues: string[]
  /** 相对上一版清单：新增 / 变更 / 删除 */
  diff: ManifestDiff | null
  result: ForgeResult
}

export function assetsDirOf(project: Project, opts: { outDir?: string } = {}): string {
  return resolve(opts.outDir ?? join(project.dir, 'assets'))
}

export function forgeSpecOf(project: Project): Parameters<typeof runForge>[0] | null {
  const spec = project.content['forge']
  return spec === undefined ? null : (spec as Parameters<typeof runForge>[0])
}

function readManifest(outDir: string): ForgeManifest | null {
  const file = join(outDir, 'manifest.json')
  if (!existsSync(file)) return null
  const m = JSON.parse(readFileSync(file, 'utf8')) as Partial<ForgeManifest>
  if (m.version !== 1 || !Array.isArray(m.images) || !Array.isArray(m.audio)) return null
  return m as ForgeManifest
}

/** 延续门禁：spec.keepFrames 声明的前 n 帧必须与磁盘上的上一版逐像素相同（给角色追加动作时不许动旧帧） */
function continuityIssues(spec: Parameters<typeof runForge>[0], result: ForgeResult, previous: ForgeManifest | null, outDir: string): string[] {
  if (!previous) return []
  const issues: string[] = []
  for (const s of spec.images) {
    if (!s.keepFrames || (s.frames ?? 1) <= 1) continue
    const prev = previous.images.find((e) => e.key === s.key)
    const file = join(outDir, prev?.file ?? s.file)
    if (!prev || !existsSync(file)) continue
    const next = result.images.find((i) => i.key === s.key)
    if (!next) continue
    try {
      const d = sheetDiff(decodePng(new Uint8Array(readFileSync(file))), next.buf, { frameW: s.w, frames: s.keepFrames })
      if (!d.allIdentical) issues.push(`${s.key}: 前 ${s.keepFrames} 帧与上一版不同（keepFrames）—— 改旧帧是人的决策，确认后用 --force`)
    } catch (err) {
      issues.push(`${s.key}: 上一版文件无法解码（${err instanceof Error ? err.message : String(err)}）`)
    }
  }
  return issues
}

export function generateAssets(project: Project, opts: GenOptions = {}): GenResult {
  const spec = forgeSpecOf(project)
  if (!spec) throw new Error(`no forge spec: add ${join(project.config.dataDir, 'forge.yaml')} (schema "forge" in content.ts)`)
  const outDir = assetsDirOf(project, opts)
  const previous = readManifest(outDir)
  const result = runForge(spec, { imageGens: project.forge?.images, audioGens: project.forge?.audio, loadFile: fileLoaderOf(project) })
  const issues = [...provenanceIssues(spec), ...result.issues, ...continuityIssues(spec, result, previous, outDir)]
  const review: string[] = []
  if (opts.reviewDir !== null && opts.reviewDir !== undefined) {
    mkdirSync(opts.reviewDir, { recursive: true })
    for (const i of result.images) {
      if (!i.review) continue
      const file = join(opts.reviewDir, `${i.key}.contact.png`)
      writeFileSync(file, encodePng(i.review))
      review.push(file)
    }
    for (const a of result.audio) {
      if (!a.review) continue
      const file = join(opts.reviewDir, `${a.key}.wave.png`)
      writeFileSync(file, encodePng(a.review))
      review.push(file)
    }
  }
  const diff = diffManifests(previous, result.manifest)
  const written: string[] = []
  if (issues.length === 0 || opts.force) {
    mkdirSync(outDir, { recursive: true })
    for (const i of result.images) {
      writeFileSync(join(outDir, i.file), i.png)
      written.push(i.file)
    }
    for (const a of result.audio) {
      writeFileSync(join(outDir, a.file), a.wav)
      written.push(a.file)
    }
    writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(result.manifest, null, 2) + '\n')
    written.push('manifest.json')
  }
  return { ok: issues.length === 0, outDir, written, review, issues, diff, result }
}

export interface CheckResult {
  ok: boolean
  outDir: string
  manifest: ForgeManifest | null
  files: Array<{ key: string; file: string; hash: string; bytes: number }>
  issues: string[]
  /** 清单 ↔ 生成器：哪些资产的当前生成结果和清单不同（没重新 gen） */
  diff: ManifestDiff | null
}

export function checkAssets(project: Project, opts: { outDir?: string } = {}): CheckResult {
  const outDir = assetsDirOf(project, opts)
  const manifest = readManifest(outDir)
  const files: CheckResult['files'] = []
  let issues: string[] = []
  if (!manifest) {
    issues.push(`${join(outDir, 'manifest.json')} 不存在或非法 —— 先跑 neg assets gen`)
    return { ok: false, outDir, manifest, files, issues, diff: null }
  }
  for (const e of [...manifest.images, ...manifest.audio]) {
    const file = join(outDir, e.file)
    if (!existsSync(file)) continue // 缺失由 checkForgeManifest 报
    const bytes = new Uint8Array(readFileSync(file))
    try {
      const hash = manifest.images.includes(e) ? hashPixels(decodePng(bytes)) : hashBytes(decodeWav(bytes).data)
      files.push({ key: e.key, file: e.file, hash, bytes: bytes.length })
    } catch (err) {
      issues.push(`${e.key}: 解码失败（${err instanceof Error ? err.message : String(err)}）`)
    }
  }
  issues = [...issues, ...checkStale(outDir, manifest)]
  const spec = forgeSpecOf(project)
  let diff: ManifestDiff | null = null
  if (spec) {
    const result = runForge(spec, { imageGens: project.forge?.images, audioGens: project.forge?.audio, review: false, loadFile: fileLoaderOf(project) })
    for (const x of [...provenanceIssues(spec), ...result.issues]) issues.push(`${x}（重新 gen 前就会被拒绝）`)
    diff = diffManifests(manifest, result.manifest)
    const fileKeys = new Set([...result.manifest.images, ...result.manifest.audio].filter((e) => e.source === 'file').map((e) => e.key))
    for (const k of diff.changed) {
      const key = k.slice(k.indexOf(':') + 1)
      issues.push(fileKeys.has(key) ? `${key}: raw 源文件变了但没重新 gen` : `${key}: 生成器当前输出 ≠ 清单（改了生成器 / seed / 参数但没重新 gen）`)
    }
    for (const k of diff.added) issues.push(`${k.slice(k.indexOf(':') + 1)}: 规格里有但清单里没有（先跑 neg assets gen --demo <id>，游戏用 --game <id>）`)
  } else issues.push('项目没有 forge 规格（data/forge.yaml）：只能核对文件 ↔ 清单，不能验证生成器')
  issues = [...issues, ...checkForgeManifest(manifest, files)]
  return { ok: issues.length === 0, outDir, manifest, files, issues, diff }
}

function checkStale(outDir: string, manifest: ForgeManifest): string[] {
  if (!existsSync(outDir)) return []
  const known = new Set([...manifest.images, ...manifest.audio].map((e) => e.file))
  return readdirSync(outDir)
    .filter((f) => f !== 'manifest.json' && /\.(png|wav)$/i.test(f) && !known.has(f))
    .map((f) => `${f}: 文件存在但清单里没有（重新 gen 或删掉）`)
}
