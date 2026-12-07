import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { buildValidationGate, formatSimulateMarkdown, formatValidationMarkdown, type Project, type SimulateResult, type ValidationResult, type ValidationResultLike, type ValidationGate } from '@neg/core-api'

/**
 * 报告落盘：reports/<demo>-<stamp>.simulate.{json,md} 与 .validate.md。
 * 测试必须传临时目录作为 root，不污染真实 reports/（教训：测试产物让 validate 读到错误的"最新报告"）。
 * 例外：design/validate.json 是**要提交**的裁决（闸门），见 writeValidationGate。
 */

export function reportsDir(root: string): string {
  return join(root, 'reports')
}

export function stamp(d = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

export interface WrittenReport {
  json: string
  md: string
}

export function writeSimulateReport(root: string, result: SimulateResult, prefix = result.scene): WrittenReport {
  const dir = reportsDir(root)
  mkdirSync(dir, { recursive: true })
  const base = join(dir, `${prefix}-${stamp()}.simulate`)
  const json = `${base}.json`
  const md = `${base}.md`
  writeFileSync(json, JSON.stringify(result, null, 2) + '\n')
  writeFileSync(md, formatSimulateMarkdown(result, `# Simulate ${result.scene}`) + '\n')
  return { json, md }
}

export function writeValidationReport(root: string, result: ValidationResultLike, prefix = result.scene): string {
  const dir = reportsDir(root)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${prefix}-${stamp()}.validate.md`)
  writeFileSync(file, formatValidationMarkdown(result) + '\n')
  return file
}

/** 可提交的裁决文件：<project>/design/validate.json（与 constraints.ts 放在一起；测试对着它断言，见 core-api checkValidationGate） */
export function validationGatePath(projectDir: string): string {
  return join(projectDir, 'design', 'validate.json')
}

/** 读回一份已提交的裁决（没有 / 坏 JSON → null） */
export function readValidationGate(projectDir: string): ValidationGate | null {
  const file = validationGatePath(projectDir)
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as ValidationGate
  } catch {
    return null
  }
}

/** `neg validate --write-gate`：把这次裁决连同指纹与对账用的哈希写成可提交的文件 */
export function writeValidationGate(project: Pick<Project, 'dir' | 'name' | 'constraints' | 'content'>, v: ValidationResult, result: SimulateResult, report: string): string {
  if (!project.constraints) throw new Error(`${project.name}: 没有 design/constraints.ts，没有可提交的裁决`)
  const gate = buildValidationGate(v, result, { constraints: project.constraints, content: project.content, report: basename(report) })
  const file = validationGatePath(project.dir)
  mkdirSync(join(project.dir, 'design'), { recursive: true })
  writeFileSync(file, JSON.stringify(gate, null, 1) + '\n')
  return file
}

/** 某场景（前缀）最新一份 simulate 报告；没有 → null */
export function latestReport(root: string, prefix?: string): string | null {
  const dir = reportsDir(root)
  if (!existsSync(dir)) return null
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.simulate.json') && (!prefix || f.startsWith(`${prefix}-`)))
    .sort()
  return files.length > 0 ? join(dir, files[files.length - 1]!) : null
}

export function readReport(file: string): SimulateResult {
  return JSON.parse(readFileSync(file, 'utf8')) as SimulateResult
}

export function writeJson(file: string, value: unknown): void {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n')
}
