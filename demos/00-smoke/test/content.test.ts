import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { dataKey, formatZodError, loadDataDir, loadYamlFile, parseYaml, validateData, type SchemaMap } from '@neg/content'
import { negContent, type NegContentOptions } from '@neg/content/vite'
import { schemas } from '../content'

const DEMO_DIR = fileURLToPath(new URL('..', import.meta.url))
const DATA_DIR = `${DEMO_DIR}data`

/** 内容层 Node 侧 API 的真实使用：00-smoke 的 tuning/entities 就是这样被 CLI / MCP / 测试加载的。 */
describe('00-smoke content', () => {
  it('loadDataDir 递归加载并按 schema 校验；key 稳定排序', () => {
    const data = loadDataDir(DATA_DIR, schemas as SchemaMap)
    expect(Object.keys(data)).toEqual(['entities', 'fonts', 'tuning'])
    expect(data.tuning).toMatchObject({ view: { w: 400, h: 300 }, rect: { speed: 120, spin: 2, size: 32 } })
    expect(data.entities).toHaveProperty('rect.components.Visual.key', 'rect')
    expect(data.fonts).toMatchObject({ version: 1, fonts: { mini: { w: 4, h: 5, rows: { o: ['-##-', '#..#', '#..#', '#..#', '-##-'] } } } }) // 位图字体经同一条校验
  })

  it('loadYamlFile / parseYaml / dataKey', () => {
    const file = `${DATA_DIR}/tuning.yaml`
    const v = loadYamlFile(file, DATA_DIR, schemas as SchemaMap)
    expect(v).toMatchObject({ circle: { r: 40 } })
    expect(parseYaml('a: [1, 2]\n')).toEqual({ a: [1, 2] })
    expect(dataKey(file, DATA_DIR)).toBe('tuning')
  })

  it('validateData 失败 → formatZodError 带字段路径', () => {
    expect(() => validateData('tuning', { view: { w: -1, h: 0 }, rect: {}, circle: {} }, schemas)).toThrow(/tuning: rect\.speed/)
    try {
      validateData('tuning', { view: { w: 400, h: 300 }, rect: { speed: 'fast', spin: 1, size: 8 }, circle: { x: 0, y: 0, r: 1 } }, schemas)
    } catch (err) {
      expect(err instanceof Error).toBe(true)
      expect(formatZodError('tuning', { issues: [{ path: ['rect', 'speed'], message: 'Expected number' }] })).toBe('tuning: rect.speed — Expected number')
    }
  })

  it('negContent 插件：按 demo 选取 schema，transform 产出已校验 JSON', async () => {
    const options: NegContentOptions = { schemasFor: (file) => (file.replace(/\\/g, '/').includes('/00-smoke/') ? schemas : undefined) }
    const plugin = negContent(options) as unknown as { configResolved(c: { root: string }): void; transform(code: string, id: string): { code: string } | null }
    plugin.configResolved({ root: DEMO_DIR.replace(/\\/g, '/') })
    const r = plugin.transform('view:\n  w: 400\n  h: 300\nrect:\n  speed: 120\n  spin: 2\n  size: 32\ncircle:\n  x: 200\n  y: 150\n  r: 40\n', '/x/demos/00-smoke/data/tuning.yaml')
    expect(r?.code).toContain('"speed":120')
    expect(r?.code).toContain('"w":400')
    expect(() => plugin.transform('view:\n  w: -1\n  h: 300\n', '/x/demos/00-smoke/data/tuning.yaml')).toThrow()
    expect(plugin.transform('export const x = 1', '/x/demos/00-smoke/web/main.ts')).toBeNull()
    expect(plugin.transform('free: 1\n', '/x/demos/other/data/notes.yaml')?.code).toBe('export default {"free":1}')
  })
})
