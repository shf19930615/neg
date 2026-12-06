import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { describe, expect, it } from 'vitest'
import { dataKey, formatZodError, loadDataDir, parseYaml, validateData, type SchemaMap } from '../src'
import { negContent } from '../src/vite'

const schemas: SchemaMap = {
  tuning: z.object({ speed: z.number().positive(), hp: z.number().int() }),
  'levels/level_01': z.object({ width: z.number() }),
}

describe('yaml', () => {
  it('parseYaml / dataKey', () => {
    expect(parseYaml('a: 1\nb: [x, y]\n')).toEqual({ a: 1, b: ['x', 'y'] })
    expect(dataKey('/g/data/levels/level_01.yaml', '/g/data')).toBe('levels/level_01')
    expect(dataKey('/g/data/tuning.yml', '/g/data')).toBe('tuning')
  })

  it('validateData：完整 key → 文件名 → 放行；错误带路径', () => {
    expect(validateData('tuning', { speed: 1, hp: 3 }, schemas)).toEqual({ speed: 1, hp: 3 })
    expect(validateData('levels/level_01', { width: 10 }, schemas)).toEqual({ width: 10 })
    expect(validateData('anything', { whatever: true }, schemas)).toEqual({ whatever: true })
    expect(() => validateData('tuning', { speed: -1, hp: 1.5 }, schemas)).toThrow(/tuning: speed —|tuning: hp —/)
    try {
      validateData('tuning', { speed: -1 }, schemas)
    } catch (err) {
      expect(err instanceof Error).toBe(true)
    }
    const msg = formatZodError('k', { issues: [{ path: ['a', 0], message: 'bad' }] })
    expect(msg).toBe('k: a.0 — bad')
    expect(formatZodError('k', 'boom')).toBe('k: boom')
  })

  it('loadDataDir 递归、排序、校验；缺目录 → {}', () => {
    const dir = mkdtempSync(join(tmpdir(), 'neg-content-'))
    mkdirSync(join(dir, 'levels'))
    writeFileSync(join(dir, 'tuning.yaml'), 'speed: 2\nhp: 10\n')
    writeFileSync(join(dir, 'levels', 'level_01.yaml'), 'width: 32\n')
    writeFileSync(join(dir, 'notes.yaml'), 'free: true\n')
    const data = loadDataDir(dir, schemas)
    expect(Object.keys(data)).toEqual(['levels/level_01', 'notes', 'tuning'])
    expect(data.tuning).toEqual({ speed: 2, hp: 10 })
    expect(data['levels/level_01']).toEqual({ width: 32 })
    expect(loadDataDir(join(dir, 'nope'), schemas)).toEqual({})
    writeFileSync(join(dir, 'tuning.yaml'), 'speed: -2\nhp: 1\n')
    expect(() => loadDataDir(dir, schemas)).toThrow(/speed/)
  })
})

describe('negContent vite plugin', () => {
  it('handleHotUpdate：广播带 project（文件所属的项目目录）—— 多页面共享 dev server 时壳才能只收自己的', () => {
    const root = mkdtempSync(join(tmpdir(), 'neg-content-'))
    for (const g of ['lights-out', 'swarm-arena']) {
      mkdirSync(join(root, g, 'data'), { recursive: true })
      writeFileSync(join(root, g, 'data', 'tuning.yaml'), 'speed: 3\nhp: 1\n')
    }
    const plugin = negContent({ schemas })
    const hooks = plugin as unknown as { configResolved(c: unknown): void; handleHotUpdate(ctx: unknown): unknown }
    hooks.configResolved({ root })
    const sent: Array<{ event: string; data: Record<string, unknown> }> = []
    const server = { ws: { send: (m: { event: string; data: Record<string, unknown> }) => sent.push(m) } }
    expect(hooks.handleHotUpdate({ file: join(root, 'lights-out', 'data', 'tuning.yaml'), server })).toEqual([])
    expect(sent).toEqual([{ type: 'custom', event: 'neg:content', data: { key: 'tuning', value: { speed: 3, hp: 1 }, project: 'lights-out' } }])
    writeFileSync(join(root, 'swarm-arena', 'data', 'tuning.yaml'), 'speed: 0\nhp: 1\n')
    hooks.handleHotUpdate({ file: join(root, 'swarm-arena', 'data', 'tuning.yaml'), server })
    expect(sent[1]).toMatchObject({ event: 'neg:content-error', data: { key: 'tuning', project: 'swarm-arena' } }) // speed 必须 > 0
    expect(hooks.handleHotUpdate({ file: join(root, 'x.ts'), server })).toBeUndefined()
  })

  it('transform 把 yaml 编译为已校验的 JSON；校验失败抛错；非 yaml 原样放行', async () => {
    const plugin = negContent({ schemas, dataDir: 'data' })
    const config: Record<string, unknown> = { root: '/game/demo' }
    const hooks = plugin as unknown as {
      configResolved(c: unknown): void
      transform(code: string, id: string): { code: string } | null
    }
    hooks.configResolved(config)
    const r = hooks.transform('speed: 3\nhp: 9\n', '/game/demo/data/tuning.yaml')
    expect(r?.code).toBe('export default {"speed":3,"hp":9}')
    expect(hooks.transform('width: 8\n', '/game/demo/data/levels/level_01.yaml')?.code).toBe('export default {"width":8}')
    expect(() => hooks.transform('speed: 0\nhp: 1\n', '/game/demo/data/tuning.yaml')).toThrow()
    expect(hooks.transform('export const x = 1', '/game/demo/src/x.ts')).toBeNull()
  })

  it('data 下的 JSON：有 schema 才接管（虚拟模块，编译期校验 + 热重载带 project）；没有 schema 的 JSON 交给 vite（曾只认 yaml：关卡 JSON 没校验没热重载）', async () => {
    const root = mkdtempSync(join(tmpdir(), 'neg-json-'))
    mkdirSync(join(root, 'climb', 'data', 'levels'), { recursive: true })
    writeFileSync(join(root, 'climb', 'data', 'levels', 'peak01.json'), '{"width": 12}\n')
    const plugin = negContent({ schemas: { ...schemas, 'levels/peak01': z.object({ width: z.number().positive() }) } })
    const hooks = plugin as unknown as {
      configResolved(c: unknown): void
      resolveId(this: unknown, source: string, importer: string): Promise<string | null>
      load(this: unknown, id: string): { code: string } | null
      transform(code: string, id: string): { code: string } | null
      handleHotUpdate(ctx: unknown): unknown
    }
    hooks.configResolved({ root })
    const json = join(root, 'climb', 'data', 'levels', 'peak01.json').replace(/\\/g, '/')
    // 有 schema 的 JSON → 虚拟模块（不以 .json 结尾：vite:json 不会再 JSON.parse 一遍），load 时校验
    const self = { resolve: (s: string) => ({ id: join(root, 'climb', 'data', s).replace(/\\/g, '/') }) }
    const vid = await hooks.resolveId.call(self, 'levels/peak01.json', join(root, 'climb', 'web', 'main.ts'))
    expect(vid).toBe(`\0neg-content-json:${json.replace(/\.json$/, '.neg-content')}`) // id 不以 .json 结尾：vite:json 不再二次处理
    const watched: string[] = []
    expect(hooks.load.call({ addWatchFile: (f: string) => watched.push(f) }, vid!)?.code).toBe('export default {"width":12}')
    expect(watched).toEqual([json])
    writeFileSync(json, '{"width": 0}\n')
    expect(() => hooks.load.call({ addWatchFile() {} }, vid!)).toThrow(/width/)
    writeFileSync(json, '{"width": 12}\n')
    // 没有 schema 的 JSON 不接管：vite 自己处理（命名导出等）
    expect(await hooks.resolveId.call(self, 'other.json', join(root, 'climb', 'web', 'main.ts'))).toBeNull()
    expect(await hooks.resolveId.call(self, '../api.json', join(root, 'climb', 'web', 'main.ts'))).toBeNull()
    expect(hooks.transform('{"width": 12}', json)).toBeNull()
    const sent: Array<{ event: string; data: Record<string, unknown> }> = []
    const server = { ws: { send: (m: { event: string; data: Record<string, unknown> }) => sent.push(m) } }
    expect(hooks.handleHotUpdate({ file: join(root, 'climb', 'data', 'levels', 'peak01.json'), server })).toEqual([]) // 不整页刷新
    expect(sent).toEqual([{ type: 'custom', event: 'neg:content', data: { key: 'levels/peak01', value: { width: 12 }, project: 'climb' } }])
    writeFileSync(join(root, 'climb', 'data', 'levels', 'peak01.json'), '{"width": 0}\n')
    hooks.handleHotUpdate({ file: join(root, 'climb', 'data', 'levels', 'peak01.json'), server })
    expect(sent[1]).toMatchObject({ event: 'neg:content-error', data: { key: 'levels/peak01', project: 'climb' } }) // 坏数据：旧数据继续生效
    expect(hooks.handleHotUpdate({ file: join(root, 'climb', 'data', 'other.json'), server })).toBeUndefined()
  })
})
