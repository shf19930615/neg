import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'
import { afterAll, describe, expect, it } from 'vitest'
import { createPixels, encodePng, setPixel, parseBmFont, bmFontToFont, fontAtlasRects, fontTextSize } from '@neg/engine'
import { gate } from './_gates'
import { findChromiumExecutable } from '../src'

/**
 * neg font：位图字体的两种来源都落进 data/fonts.yaml ——
 *  - import：BMFont .fnt 的度量 → 图集字体；页图片走资产管线（raw/ + forge.yaml → neg assets gen 落盘）
 *  - bake：无头 Chromium 从系统字体烘焙像素字模
 * 临时项目放在 fixtures/ 下（仓库内 → tsx 能解析 @neg/*）；用完删掉。
 */
const HERE = fileURLToPath(new URL('.', import.meta.url))
const ROOT = resolve(HERE, '..', '..', '..')
const CLI = join(HERE, '..', 'dist', 'cli.js')
const FIXTURES = join(HERE, 'fixtures')
const hasDist = existsSync(CLI)
const hasChromium = !!findChromiumExecutable()

const runCli = (args: string[]): Promise<{ code: number; stdout: string; stderr: string }> =>
  new Promise((resolvePromise) => {
    execFile(process.execPath, [CLI, '--root', ROOT, ...args], { encoding: 'utf8', cwd: ROOT, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code: unknown = err ? (err as { code?: unknown }).code : 0
      resolvePromise({ code: typeof code === 'number' ? code : 1, stdout: stdout ?? '', stderr: stderr ?? '' })
    })
  })
const cli = async (args: string[]): Promise<{ code: number; json: Record<string, unknown>; stderr: string }> => {
  const r = await runCli(args)
  const line = r.stdout.split('\n').find((l) => l.trim().startsWith('{'))
  return { code: r.code, json: line ? (JSON.parse(line) as Record<string, unknown>) : {}, stderr: r.stderr }
}

const DEMO = `import { defineScene } from '@neg/engine'
import type { SchemaMap } from '@neg/content'
import type { DemoDef } from '@neg/core-api'
export const schemas = { forge: { safeParse: (v: unknown) => ({ success: true, data: v }) } } as unknown as SchemaMap
export const scene = defineScene({ name: 'font-fixture', systems: [], setup: (w) => w.blackboard.set('ok', true) })
export const demo: DemoDef = { id: 'font-fixture', title: 'Font fixture', modules: ['assets'], scene }
`

/** 24×12 的示例图集：左 12×12 = 'A'（三角），右 12×12 = '中'（口 + 竖） */
function sampleAtlas(): Uint8Array {
  const buf = createPixels(24, 12)
  for (let y = 2; y < 10; y++) {
    for (let x = 0; x < 12; x++) {
      const onA = (x === 5 - Math.floor((9 - y) / 2) || x === 6 + Math.floor((9 - y) / 2) || (y >= 6 && x >= 3 && x <= 8 && x <= 5 && x >= 3))
      if (onA) setPixel(buf, x, y, 0xffffff)
    }
    for (let x = 12; x < 24; x++) {
      const lx = x - 12
      const onZh = (y === 2 || y === 9 ? lx >= 1 && lx <= 10 : lx === 1 || lx === 10 || lx === 5 || (y === 5 && lx >= 1 && lx <= 10))
      if (onZh) setPixel(buf, x, y, 0xffffff)
    }
  }
  return encodePng(buf)
}

const FNT = `info face="tiny" size=12 bold=0 italic=0 charset="" unicode=1 stretchH=100 smooth=1 aa=1 padding=0,0,0,0 spacing=1,1 outline=0
common lineHeight=14 base=12 scaleW=24 scaleH=12 pages=1 packed=0
page id=0 file="tiny.png"
chars count=2
char id=65 x=0 y=0 width=12 height=12 xoffset=0 yoffset=0 xadvance=12 page=0 chnl=0
char id=20013 x=12 y=0 width=12 height=12 xoffset=0 yoffset=0 xadvance=12 page=0 chnl=0
`

describe.skipIf(gate(hasDist, 'dist（先 corepack pnpm build）'))('neg font', () => {
  const dirs: string[] = []
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true })
  })
  const tempProject = (): string => {
    const dir = mkdtempSync(join(FIXTURES, '.tmp-font-'))
    dirs.push(dir)
    mkdirSync(join(dir, 'data'))
    mkdirSync(join(dir, 'raw', 'fonts'), { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'font-fixture', type: 'module' }) + '\n')
    writeFileSync(join(dir, 'demo.ts'), DEMO)
    writeFileSync(join(dir, 'data', 'forge.yaml'), 'version: 1\nseed: 3\nimages: []\naudio: []\n')
    writeFileSync(join(dir, 'raw', 'fonts', 'tiny.png'), sampleAtlas())
    writeFileSync(join(dir, 'raw', 'fonts', 'tiny.fnt'), FNT)
    return dir
  }
  const fontsYaml = (dir: string): { fonts: Record<string, Record<string, unknown>> } => YAML.parse(readFileSync(join(dir, 'data', 'fonts.yaml'), 'utf8')) as { fonts: Record<string, Record<string, unknown>> }

  it('parseBmFont / bmFontToFont / fontAtlasRects（L0）：.fnt 文本 → 度量 → 子矩形键', () => {
    const bm = parseBmFont(FNT)
    expect([bm.size, bm.lineHeight, bm.base, bm.pages]).toEqual([12, 14, 12, ['tiny.png']])
    expect(bm.glyphs['A']).toEqual({ x: 0, y: 0, w: 12, h: 12, xoff: 0, yoff: 0, xadv: 12 })
    expect(bm.glyphs['中']).toEqual({ x: 12, y: 0, w: 12, h: 12, xoff: 0, yoff: 0, xadv: 12 })
    const font = bmFontToFont('tiny', bm, 'tiny')
    expect(fontAtlasRects(font)).toEqual([
      { key: 'tiny/A', x: 0, y: 0, w: 12, h: 12 },
      { key: 'tiny/中', x: 12, y: 0, w: 12, h: 12 },
    ])
    expect(fontTextSize(font, 'A中')).toEqual({ w: 24, h: 14, lines: 1 })
    expect(() => parseBmFont('info face="x" size=8\n')).toThrow(/no page/)
  })

  it('import：.fnt → data/fonts.yaml 的图集字体 + 页图片进 raw/ 与 forge.yaml（必须 license）→ neg assets gen 落盘', async () => {
    const dir = tempProject()
    const noLicense = await cli(['font', 'import', join(dir, 'raw', 'fonts', 'tiny.fnt'), '--project', dir, '--as', 'tiny'])
    expect([noLicense.code, noLicense.stderr]).toEqual([1, expect.stringContaining('license')])
    const r = await cli(['font', 'import', join(dir, 'raw', 'fonts', 'tiny.fnt'), '--project', dir, '--as', 'tiny', '--license', 'CC0', '--author', 'neg 示例'])
    expect(r.code).toBe(0)
    expect(r.json).toMatchObject({ ok: true, font: 'tiny', glyphs: 2, next: 'neg assets gen' })
    const ff = fontsYaml(dir)
    const tiny = ff.fonts['tiny'] as { w: number; h: number; atlas: { texture: string; lineHeight: number; glyphs: Record<string, { x: number; w: number; xadv: number }> } }
    expect([ff.fonts['tiny'] !== undefined, tiny.w, tiny.h, tiny.atlas.texture, tiny.atlas.lineHeight, Object.keys(tiny.atlas.glyphs).sort()]).toEqual([true, 12, 12, 'tiny', 14, ['A', '中']])
    expect(tiny.atlas.glyphs['中']).toMatchObject({ x: 12, w: 12, xadv: 12 })
    expect(existsSync(join(dir, 'raw', 'tiny.png'))).toBe(true)
    const forge = YAML.parse(readFileSync(join(dir, 'data', 'forge.yaml'), 'utf8')) as { images: Array<{ key: string; generator: string; license?: string; params?: { scale?: boolean } }> }
    const entry = forge.images.find((i) => i.key === 'tiny')!
    expect([entry.generator, entry.license, entry.params?.scale ?? false], 'generator: file + license；不缩放（scale 不写 = 不缩）').toEqual(['file', 'CC0', false])
    const list = await cli(['font', 'list', '--project', dir])
    expect(list.json).toMatchObject({ ok: true, fonts: ['tiny'] })
    const gen = await cli(['assets', 'gen', '--project', dir, '--no-review'])
    expect([gen.code, gen.json['ok']]).toEqual([0, true])
    expect(existsSync(join(dir, 'assets', 'tiny.png'))).toBe(true)
  }, 120_000)

  it.skipIf(gate(hasChromium, 'Playwright Chromium'))('bake：系统字体 → 像素字模（data/fonts.yaml 的 rows）；空字形会被指出', async () => {
    const dir = tempProject()
    const r = await cli(['font', 'bake', '--project', dir, '--font', 'monospace', '--size', '8', '--chars', 'AB 7', '--as', 'mono8'])
    expect(r.code).toBe(0)
    expect(r.json).toMatchObject({ ok: true, font: 'mono8', glyphs: 3 })
    const mono = fontsYaml(dir).fonts['mono8'] as { w: number; h: number; rows: Record<string, string[]> }
    expect([mono.w, mono.h, Object.keys(mono.rows).sort()]).toEqual([8, 8, ['7', 'A', 'B']])
    for (const rows of Object.values(mono.rows)) {
      expect(rows).toHaveLength(8)
      expect(rows.every((row) => row.length === 8 && /^[#.]+$/.test(row))).toBe(true)
      expect(rows.some((row) => row.includes('#'))).toBe(true)
    }
    // 空字形（这里用阈值 256 造出来：没有像素能达标；系统里缺字体时也是这条路）→ 退出 1 并指出是哪些字符
    const bad = await cli(['font', 'bake', '--project', dir, '--font', 'monospace', '--size', '8', '--chars', 'A', '--threshold', '256', '--as', 'nope8'])
    expect([bad.code, bad.json['ok'], bad.json['empty']]).toEqual([1, false, ['A']])
  }, 120_000)

  it.skipIf(gate(hasChromium, 'Playwright Chromium'))('bake 自动适配：全部字符的墨水包围盒居中进格子（带_descender / 重音的字也不裁顶）', async () => {
    const dir = tempProject()
    const r = await cli(['font', 'bake', '--project', dir, '--font', 'monospace', '--size', '16', '--chars', 'Ágjp', '--as', 'fit16'])
    expect(r.code).toBe(0)
    const f = fontsYaml(dir).fonts['fit16'] as { w: number; h: number; rows: Record<string, string[]> }
    const ink = (rows: string[], py: number): boolean => rows[py]!.includes('#')
    // 并集的上下边距：居中（相差 ≤ 1）；包围盒比格子高时两边都贴边（对称裁，而不是只裁天顶）
    let top = -1
    let bottom = -1
    for (let py = 0; py < f.h; py++) {
      if (!Object.values(f.rows).some((rows) => ink(rows, py))) continue
      if (top < 0) top = py
      bottom = py
    }
    const head = top
    const tail = f.h - 1 - bottom
    expect(Math.abs(head - tail), `上边距 ${head} / 下边距 ${tail}`).toBeLessThanOrEqual(1)
    expect(top, '有墨水').toBeGreaterThanOrEqual(0)
  }, 120_000)
})
