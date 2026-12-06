import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import { parseYaml, validateData, type SchemaMap } from './yaml'

export interface NegContentOptions {
  /** 数据 key（或文件名）→ zod schema。与 schemasFor 二选一 */
  schemas?: SchemaMap
  /** 多项目（如 demos/）按文件路径选 schema */
  schemasFor?: (file: string) => SchemaMap | undefined
  /** 相对 vite root 的数据目录。省略时 key = 路径里最后一个 `data/` 之后的相对路径（多项目用） */
  dataDir?: string
}

/**
 * vite 插件：`import tuning from '../data/tuning.yaml'` → 编译期解析 + 校验，错误直接显示在 vite 浮层。
 * 热重载：yaml 变更 → 重新校验 → 发 `neg:content { key, value, project }`（不整页刷新）；失败发 `neg:content-error`，旧数据继续生效。
 * project = 文件所在的项目目录（相对 vite root 的第一段，如 demos/15-assets、games/lights-out）：多个页面共享一个 dev server 时，
 * 壳只应用自己项目的数据 —— 曾全广播且只有 key：别的游戏改 tuning.yaml 会把它的 tuning 灌进本页（三游戏适合度测试抓到）。
 */
export function negContent(opts: NegContentOptions): Plugin {
  let dataDirAbs = ''
  const keyOf = (id: string): string => {
    const norm = id.replace(/\\/g, '/')
    if (dataDirAbs) {
      const prefix = dataDirAbs.replace(/\/$/, '') + '/'
      if (norm.startsWith(prefix)) return norm.slice(prefix.length).replace(/\.(ya)?ml$/, '')
    }
    const i = norm.lastIndexOf('/data/')
    const rel = i >= 0 ? norm.slice(i + '/data/'.length) : norm.slice(norm.lastIndexOf('/') + 1)
    return rel.replace(/\.(ya)?ml$/, '')
  }
  const schemasFor = (id: string): SchemaMap => opts.schemasFor?.(id) ?? opts.schemas ?? {}
  let rootAbs = ''
  /** 文件所属的项目目录（相对 vite root 的第一段；单项目 root 下的 data/ 没有项目段 → ''） */
  const projectOf = (id: string): string => {
    const norm = id.replace(/\\/g, '/')
    const rel = rootAbs && norm.startsWith(rootAbs) ? norm.slice(rootAbs.length) : norm
    const seg = rel.replace(/^\/+/, '').split('/')[0] ?? ''
    return /\.ya?ml$/i.test(seg) || seg === 'data' ? '' : seg
  }
  return {
    name: 'neg-content',
    enforce: 'pre',
    configResolved(config) {
      rootAbs = resolve(config.root).replace(/\\/g, '/').replace(/\/$/, '') + '/'
      if (opts.dataDir) dataDirAbs = resolve(config.root, opts.dataDir).replace(/\\/g, '/')
    },
    transform(code, id) {
      if (!/\.ya?ml$/.test(id)) return null
      const key = keyOf(id)
      return { code: `export default ${JSON.stringify(validateData(key, parseYaml(code), schemasFor(id)))}`, map: null }
    },
    handleHotUpdate(ctx) {
      if (!/\.ya?ml$/.test(ctx.file)) return
      const key = keyOf(ctx.file)
      try {
        const value = validateData(key, parseYaml(readFileSync(ctx.file, 'utf8')), schemasFor(ctx.file))
        ctx.server.ws.send({ type: 'custom', event: 'neg:content', data: { key, value, project: projectOf(ctx.file) } })
      } catch (err) {
        ctx.server.ws.send({ type: 'custom', event: 'neg:content-error', data: { key, project: projectOf(ctx.file), message: err instanceof Error ? err.message : String(err) } })
      }
      return [] // 不整页刷新
    },
  }
}
