import { mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { readFileSync, writeFileSync } from 'node:fs'

/**
 * 截图回归：当前截图 vs reports/baseline/<name>.png，pixelmatch 差异像素比例 > maxRatio（默认 0.1%）→ 失败并输出差异图。
 * 同输入 → 像素级一致是确定性渲染的证明；差异图给人看。
 */

export interface DiffResult {
  baseline: string
  current: string
  diffImage: string
  diffPixels: number
  totalPixels: number
  ratio: number
  ok: boolean
  reason?: string
}

function readPng(file: string): PNG {
  return PNG.sync.read(readFileSync(file))
}

export function diffPng(baseline: string, current: string, diffImage: string, opts: { threshold?: number; maxRatio?: number } = {}): DiffResult {
  const a = readPng(baseline)
  const b = readPng(current)
  if (a.width !== b.width || a.height !== b.height) {
    return { baseline, current, diffImage, diffPixels: 0, totalPixels: 0, ratio: 1, ok: false, reason: `size mismatch ${a.width}x${a.height} vs ${b.width}x${b.height}` }
  }
  const diff = new PNG({ width: a.width, height: a.height })
  const diffPixels = pixelmatch(a.data, b.data, diff.data, a.width, a.height, { threshold: opts.threshold ?? 0.1 })
  mkdirSync(dirname(diffImage), { recursive: true })
  writeFileSync(diffImage, PNG.sync.write(diff))
  const totalPixels = a.width * a.height
  const ratio = diffPixels / totalPixels
  const maxRatio = opts.maxRatio ?? 0.001
  return { baseline, current, diffImage, diffPixels, totalPixels, ratio, ok: ratio <= maxRatio }
}

/** 基线路径：<reportsDir>/baseline/<name>.png（仓库内 = <root>/reports；仓库外项目 = <dir>/reports，见 project.ts）；dir = 另指定的基线目录（CI 按平台分：Linux 的字体 / 光栅化与开发机不同，基线不能混用） */
export function baselinePath(reportsDir: string, name: string, dir?: string): string {
  return dir ? join(resolve(dir), `${name}.png`) : `${reportsDir}/baseline/${name}.png`
}

export function diffPath(reportsDir: string, name: string): string {
  return `${reportsDir}/diff/${name}.png`
}

export function shotName(demo: string, tick: number, bot?: string | null, seed?: number): string {
  return `${demo}-${tick}${bot ? `-${bot}` : ''}-${seed ?? 0}`
}
