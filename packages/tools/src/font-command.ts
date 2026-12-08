import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { Command, InvalidArgumentError } from 'commander'
import YAML from 'yaml'
import { importAsset, loadProject } from '@neg/core-api'
import { bmFontToFont, parseBmFont, type BitmapFont } from '@neg/engine'
import { launchChromium } from './screenshot'
import type { Emit } from './assets-command'

/**
 * `neg font <bake|import|list>`：位图字体的两种来源，都写进项目的 data/fonts.yaml（content.ts 的 schemas 里登记 `fonts` → 编译期校验 + 热重载）：
 *  - bake：用无头 Chromium 从系统字体把字符栅格化成像素字模（阈值化），中文 / 日文 / emoji 都行 —— 字模是提交的数据，运行时不依赖任何字体
 *  - import：BMFont（.fnt 文本格式）的度量 → 图集字体；页图片走资产管线（raw/ + forge.yaml 的 generator: file，必须 license → neg assets gen 落盘）
 *  - list：data/fonts.yaml 里有什么
 */

export interface FontCommandDeps {
  projectDir: () => string
  pretty: () => boolean
  emit: Emit
}

const int = (v: string): number => {
  const n = Number(v)
  if (!Number.isInteger(n)) throw new InvalidArgumentError(`expected an integer, got "${v}"`)
  return n
}

type FontFile = { version: 1; fonts: Record<string, Record<string, unknown>> }

function fontsPath(projectDir: string): string {
  return resolve(projectDir, 'data', 'fonts.yaml')
}

function readFontFile(file: string): FontFile {
  if (!existsSync(file)) return { version: 1, fonts: {} }
  const data = YAML.parse(readFileSync(file, 'utf8')) as Partial<FontFile> | null
  if (!data || typeof data !== 'object') throw new Error(`${file}: not a mapping`)
  return { version: 1, fonts: (data.fonts ?? {}) as FontFile['fonts'] }
}

function writeFontFile(file: string, ff: FontFile): void {
  writeFileSync(file, '# 位图字体（neg font bake / import 生成；运行时不依赖系统字体）。schema 在 content.ts 的 schemas.fonts\n' + YAML.stringify(ff, { lineWidth: 0 }) + '\n')
}

/**
 * 在无头 Chromium 里把字符栅格化成 size×size 的像素字模（alpha ≥ threshold 点亮）。
 * 没给 --x / --y 时自动适配：先在大画布上量全部字符的墨水包围盒（alphabetic 基线），再把它居中到格子里。
 * （曾直接用 textBaseline='top' 画在 (0,0)：CJK 字形的顶部在 'top' 线之上 2~4 px，Microsoft YaHei 40 px 烘出来的每个字天顶都被裁掉。）
 */
export async function bakeGlyphs(opts: { font: string; chars: string; size: number; threshold?: number; x?: number; y?: number }): Promise<Record<string, string[]>> {
  const browser = await launchChromium()
  try {
    const page = await browser.newPage()
    return await page.evaluate(
      ({ font, chars, size, threshold, x, y }) => {
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) throw new Error('no 2d context')
        let baseline: CanvasTextBaseline = 'top'
        let ox = x ?? 0
        let oy = y ?? 0
        if (x === undefined && y === undefined) {
          // 自适应：全部字符画在 3 倍大的画布上（笔位置 (size, 2·size)），取墨水并集的包围盒，居中到格子
          const big = size * 3
          const m = document.createElement('canvas')
          m.width = big
          m.height = big
          const mctx = m.getContext('2d', { willReadFrequently: true })
          if (mctx) {
            mctx.font = font
            mctx.textBaseline = 'alphabetic'
            mctx.fillStyle = '#000'
            for (const ch of chars) if (ch !== '\n' && ch !== ' ') mctx.fillText(ch, size, size * 2)
            const md = mctx.getImageData(0, 0, big, big).data
            let top = -1
            let bottom = -1
            let left = -1
            let right = -1
            for (let r = 0; r < big; r++) {
              for (let c = 0; c < big; c++) {
                if (md[(r * big + c) * 4 + 3]! < threshold) continue
                if (top < 0) top = r
                bottom = r
                if (left < 0 || c < left) left = c
                if (c > right) right = c
              }
            }
            if (top >= 0) {
              const w = right - left + 1
              const h = bottom - top + 1
              baseline = 'alphabetic'
              ox = Math.round((size - w) / 2) - (left - size)
              oy = Math.round((size - h) / 2) - (top - size * 2)
            }
          }
        }
        const out: Record<string, string[]> = {}
        for (const ch of chars) {
          if (ch === '\n' || ch === ' ') continue
          ctx.clearRect(0, 0, size, size)
          ctx.font = font
          ctx.textBaseline = baseline
          ctx.fillStyle = '#000'
          ctx.fillText(ch, ox, oy)
          const d = ctx.getImageData(0, 0, size, size).data
          const rows: string[] = []
          for (let py = 0; py < size; py++) {
            let s = ''
            for (let px = 0; px < size; px++) s += d[(py * size + px) * 4 + 3]! >= threshold ? '#' : '.'
            rows.push(s)
          }
          out[ch] = rows
        }
        return out
      },
      { font: opts.font, chars: opts.chars, size: opts.size, threshold: opts.threshold ?? 128, x: opts.x, y: opts.y },
    )
  } finally {
    await browser.close()
  }
}

export function registerFontCommand(program: Command, deps: FontCommandDeps): void {
  program
    .command('font')
    .description('Bitmap fonts for canvas text (bitmapText views). bake: rasterize a system font into pixel glyphs (headless Chromium) → data/fonts.yaml; import: BMFont .fnt metrics → atlas font (+ page image through the asset pipeline); list: what is in data/fonts.yaml')
    .argument('<action>', 'bake | import | list', (v) => {
      if (!['bake', 'import', 'list'].includes(v)) throw new InvalidArgumentError('action must be bake | import | list')
      return v
    })
    .argument('[src]', 'import: the .fnt file (text format); its page image is looked up next to it unless --page is given')
    .option('--as <name>', 'font name (the key under fonts: and VisualSpec.bitmapText.font)')
    .option('--font <css>', 'bake: CSS font shorthand without size, e.g. "SimSun", "Microsoft YaHei", "monospace"')
    .option('--size <px>', 'bake / import: cell size in px', int)
    .option('--chars <text>', 'bake: characters to bake (anything not in here draws as the missing-glyph box)')
    .option('--chars-file <file>', 'bake: read the characters from a UTF-8 text file')
    .option('--threshold <alpha>', 'bake: alpha ≥ this counts as lit (0–255)', int)
    .option('--x <px>', 'bake: draw offset inside the cell (x); 给了 --x/--y 就关掉自动适配（textBaseline=top 画在 (x, y)）', int)
    .option('--y <px>', 'bake: draw offset inside the cell (y)', int)
    .option('--page <png>', 'import: page image (default: the .fnt page file next to it)')
    .option('--license <text>', 'import: license of the font / page image (required)')
    .option('--author <name>', 'import: author / source')
    .option('--out <file>', 'fonts.yaml to write (default <project>/data/fonts.yaml)')
    .action(
      async (
        action: 'bake' | 'import' | 'list',
        src: string | undefined,
        local: { as?: string; font?: string; size?: number; chars?: string; charsFile?: string; threshold?: number; x?: number; y?: number; page?: string; license?: string; author?: string; out?: string },
      ) => {
        const projectDir = deps.projectDir()
        const p = await loadProject(projectDir)
        const file = local.out ? resolve(local.out) : fontsPath(projectDir)
        const ff = readFontFile(file)
        if (action === 'list') {
          const fonts = Object.keys(ff.fonts)
          if (deps.pretty()) for (const f of fonts) console.log(`• ${f} ${ff.fonts[f]!.atlas ? '(atlas)' : `(${ff.fonts[f]!.w}×${ff.fonts[f]!.h}, ${Object.keys((ff.fonts[f]!.rows as Record<string, unknown>) ?? {}).length} 字形)`}`)
          deps.emit({ ok: true, file, fonts })
          return
        }
        if (!local.as || !/^[a-z0-9][a-z0-9_-]*$/.test(local.as)) throw new Error('--as <name> is required (lowercase / digits / _ / -)')
        if (action === 'bake') {
          if (!local.font) throw new Error('bake needs --font "<css family>"')
          if (!local.size) throw new Error('bake needs --size <px>')
          const chars = local.charsFile ? readFileSync(resolve(local.charsFile), 'utf8') : local.chars
          if (!chars) throw new Error('bake needs --chars "<text>" or --chars-file <file>')
          const unique = [...new Set([...chars.replace(/\s+/g, '')])]
          const rows = await bakeGlyphs({ font: `${local.size}px ${local.font}`, chars: unique.join(''), size: local.size, threshold: local.threshold, x: local.x, y: local.y })
          const empty = unique.filter((ch) => rows[ch]?.every((r) => !r.includes('#')))
          ff.fonts[local.as] = { w: local.size, h: local.size, gap: 1, lineGap: 2, rows }
          writeFontFile(file, ff)
          if (deps.pretty()) {
            console.log(`${empty.length ? '✗' : '✓'} ${local.as}：${unique.length} 个字形 ${local.size}×${local.size} → ${file}${empty.length ? `\n  ✗ 空字形（系统里没有这个字体 / 字符）：${empty.join(' ')}` : ''}`)
            console.log('下一步：content.ts 的 schemas 登记 fonts（@neg/content 的 FontFile）→ web/main.ts 把 parseFontFile(fontsJson) 交给 mountDemo({ fonts }) → VisualSpec { type: "bitmapText", font: "' + local.as + '" }')
          }
          deps.emit({ ok: empty.length === 0, file, font: local.as, glyphs: unique.length, empty, next: 'schemas.fonts + mountDemo({ fonts })' })
          if (empty.length) process.exitCode = 1
          return
        }
        // import：BMFont .fnt → 图集字体 + 页图片走资产管线
        if (!src) throw new Error('import needs a .fnt file: neg font import <file.fnt> --as <name> --license <text>')
        if (!local.license) throw new Error('import needs --license <text>（外部字体 / 图片必须登记许可）')
        const bm = parseBmFont(readFileSync(resolve(src), 'utf8'))
        const page = local.page ?? resolve(resolve(src), '..', bm.pages[0]!)
        if (!existsSync(page)) throw new Error(`page image not found: ${page}`)
        const font: BitmapFont = bmFontToFont(local.as, bm, local.as)
        const glyphs = Object.fromEntries(Object.entries(font.atlas!.glyphs).map(([ch, g]) => [ch, { x: g.x, y: g.y, w: g.w, h: g.h, xoff: g.xoff, yoff: g.yoff, xadv: g.xadv }]))
        ff.fonts[local.as] = { w: bm.size, h: bm.size, atlas: { texture: local.as, lineHeight: bm.lineHeight, base: bm.base, glyphs } }
        writeFontFile(file, ff)
        // 页图片：raw/ + forge.yaml（generator: file，不缩放不裁切，图集矩形才对得上）
        const r = importAsset(p, { src: page, key: local.as, w: undefined, h: undefined, scale: false, author: local.author ?? basename(src), license: local.license })
        if (deps.pretty()) {
          console.log(`+ 字体 ${local.as}：${Object.keys(glyphs).length} 个字形（${bm.size}px，行高 ${bm.lineHeight}）→ ${file}`)
          console.log(`${r.replaced ? '↻ 替换' : '+ 新增'} 图集 ${local.as}：${r.rawFile} → ${r.specFile}`)
          console.log('下一步：neg assets gen（图集落盘到 assets/）→ 页面 fetch assets/<name>.png → textures.fromAtlas(name, buf, fontAtlasRects(font))')
        }
        deps.emit({ ok: true, file, font: local.as, glyphs: Object.keys(glyphs).length, page: r.rawFile, specFile: r.specFile, next: 'neg assets gen' })
      },
    )
}
