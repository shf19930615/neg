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
})
