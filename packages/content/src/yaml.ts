import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { parse as parseYamlText } from 'yaml'
import type { ZodType } from 'zod'

/**
 * YAML → zod 校验 → 纯数据。两套编译路径、同一套 schema：
 * Node 侧 loadDataDir（CLI / MCP / 测试）；浏览器侧 negContent vite 插件把 `import x from '*.yaml'` 编译为已校验的 JSON。
 */

export type SchemaMap = Record<string, ZodType>

export function parseYaml(text: string): unknown {
  return parseYamlText(text)
}

/** 文件路径 → 数据 key：相对 dataDir、'/' 分隔、去扩展名。例 levels/level_01.yaml → 'levels/level_01' */
export function dataKey(filePath: string, dataDir: string): string {
  const rel = relative(dataDir, filePath).split(sep).join('/')
  return rel.replace(/\.[^.]+$/, '')
}

export function formatZodError(key: string, err: unknown): string {
  const issues =
    err && typeof err === 'object' && 'issues' in err
      ? (err as { issues: Array<{ path: PropertyKey[]; message: string }> }).issues
      : []
  if (issues.length === 0) return `${key}: ${String(err)}`
  return issues.map((i) => `${key}: ${i.path.map(String).join('.') || '(root)'} — ${i.message}`).join('\n')
}

/** 先按完整 key 找 schema，再按文件名找；没有 schema 的文件原样放行。校验失败抛带字段路径的错误。 */
export function validateData(key: string, value: unknown, schemas: SchemaMap): unknown {
  const base = key.split('/').pop() ?? key
  const schema = schemas[key] ?? schemas[base]
  if (!schema) return value
  const r = schema.safeParse(value)
  if (r.success) return r.data
  throw new Error(formatZodError(key, r.error))
}

/** 加载单个数据文件：.json 直接解析，其余按 YAML */
export function loadDataFile(filePath: string, dataDir: string, schemas: SchemaMap = {}): unknown {
  const text = readFileSync(filePath, 'utf8')
  const value = /\.json$/.test(filePath) ? (JSON.parse(text) as unknown) : parseYaml(text)
  return validateData(dataKey(filePath, dataDir), value, schemas)
}

export function loadYamlFile(filePath: string, dataDir: string, schemas: SchemaMap = {}): unknown {
  const text = readFileSync(filePath, 'utf8')
  return validateData(dataKey(filePath, dataDir), parseYaml(text), schemas)
}

function walk(dir: string, out: string[]): void {
  if (!statSync(dir).isDirectory()) return
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ya?ml|json)$/.test(name)) out.push(p)
  }
}

/** 递归读取 dataDir 下全部 yaml（按路径排序，保证稳定），返回 { key: data }。目录不存在 → {} */
export function loadDataDir(dataDir: string, schemas: SchemaMap = {}): Record<string, unknown> {
  const files: string[] = []
  try {
    if (!statSync(dataDir).isDirectory()) return {}
    walk(dataDir, files)
  } catch {
    return {}
  }
  const out: Record<string, unknown> = {}
  for (const f of files) out[dataKey(f, dataDir)] = loadDataFile(f, dataDir, schemas)
  return out
}
