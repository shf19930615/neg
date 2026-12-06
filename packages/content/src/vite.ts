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
 * data 目录下的 JSON 同样处理，但只接管在 schemas 里有 schema 的（Tiled 地图 `levels/peak01.json`）：没有 schema 的 JSON（api.json 等）交给 vite 自己。
 * 曾只认 yaml：关卡 JSON 在浏览器侧既没有校验也没有热重载，页面得手动 safeParse（T3 climb-peak）。
 */
export function negContent(opts: NegContentOptions): Plugin {
  let dataDirAbs = ''
  const keyOf = (id: string): string => {
    const norm = id.replace(/\\/g, '/')
    if (dataDirAbs) {
      const prefix = dataDirAbs.replace(/\/$/, '') + '/'
      if (norm.startsWith(prefix)) return norm.slice(prefix.length).replace(/\.(ya?ml|json)$/, '')
    }
    const i = norm.lastIndexOf('/data/')
    const rel = i >= 0 ? norm.slice(i + '/data/'.length) : norm.slice(norm.lastIndexOf('/') + 1)
    return rel.replace(/\.(ya?ml|json)$/, '')
  }
  const schemasFor = (id: string): SchemaMap => opts.schemasFor?.(id) ?? opts.schemas ?? {}
  /** JSON 只接管有 schema 的（其余 JSON 保留 vite 的默认处理：命名导出等） */
  const isManagedJson = (id: string): boolean => {
    if (!/\.json$/.test(id) || id.startsWith('\0')) return false
    const schemas = schemasFor(id)
    const key = keyOf(id)
    return !!(schemas[key] ?? schemas[key.split('/').pop() ?? key])
  }
  let rootAbs = ''
  /** 有 schema 的 JSON 的虚拟模块 id 前缀；路径里的 .json 换成 .neg-content（vite:json 按 `.json$` / `.json?` 匹配模块 id，连 ?import 的也会二次处理） */
  const VIRTUAL_JSON = '\0neg-content-json:'
  const virtualIdOf = (file: string): string => VIRTUAL_JSON + file.replace(/\\/g, '/').replace(/\.json$/, '.neg-content')
  const fileOfVirtual = (id: string): string => id.slice(VIRTUAL_JSON.length).replace(/\.neg-content$/, '.json')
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
    /**
     * 有 schema 的 JSON 改写成虚拟模块：vite 内置的 vite:json 插件会把 .json 模块的代码再 JSON.parse 一遍
     * （在这里的 transform 里直接返回 `export default …` 会被它当成坏 JSON 报错），换个不以 .json 结尾的 id 它就不碰
     */
    async resolveId(source, importer) {
      if (!/\.json$/.test(source)) return null
      const resolved = await this.resolve(source, importer, { skipSelf: true })
      if (!resolved || !isManagedJson(resolved.id)) return null
      return virtualIdOf(resolved.id)
    },
    load(id) {
      if (!id.startsWith(VIRTUAL_JSON)) return null
      const file = fileOfVirtual(id)
      const key = keyOf(file)
      this.addWatchFile(file)
      return { code: `export default ${JSON.stringify(validateData(key, JSON.parse(readFileSync(file, 'utf8')), schemasFor(file)))}`, map: null }
    },
    transform(code, id) {
      if (!/\.ya?ml$/.test(id)) return null
      const key = keyOf(id)
      return { code: `export default ${JSON.stringify(validateData(key, parseYaml(code), schemasFor(id)))}`, map: null }
    },
    handleHotUpdate(ctx) {
      if (!/\.ya?ml$/.test(ctx.file) && !isManagedJson(ctx.file)) return
      const key = keyOf(ctx.file)
      try {
        const text = readFileSync(ctx.file, 'utf8')
        const value = validateData(key, /\.json$/.test(ctx.file) ? JSON.parse(text) : parseYaml(text), schemasFor(ctx.file))
        ctx.server.ws.send({ type: 'custom', event: 'neg:content', data: { key, value, project: projectOf(ctx.file) } })
      } catch (err) {
        ctx.server.ws.send({ type: 'custom', event: 'neg:content-error', data: { key, project: projectOf(ctx.file), message: err instanceof Error ? err.message : String(err) } })
      }
      // 虚拟模块缓存作废：下次整页加载读到的是新文件（不整页刷新，壳按 ws 消息 reloadKey）
      if (/\.json$/.test(ctx.file)) {
        const mod = ctx.server.moduleGraph?.getModuleById?.(virtualIdOf(ctx.file))
        if (mod) ctx.server.moduleGraph.invalidateModule(mod)
      }
      return [] // 不整页刷新
    },
  }
}
