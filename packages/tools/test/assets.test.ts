import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join as pjoin } from 'node:path'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'
import { gate } from './_gates'
import { checkAssets, generateAssets, importAsset, loadProject, writeAssetBrief, type Project } from '@neg/core-api'
import { createPixels, decodePng, encodePng, encodeWav, hashPixels, pixelsEqual, setPixel, type PixelBuffer } from '@neg/engine'

/**
 * 资产锻造的落盘层 + CLI：gen 写 PNG / WAV / manifest / 联系表；check 读回文件核对；延续门禁；有问题一个文件都不写。
 * PNG 互操作：pngjs（外部编解码器）↔ 引擎的零依赖编解码器 —— 证明落盘的 PNG 任何工具都能读、外部 PNG 我们也能读。
 */

const HERE = fileURLToPath(new URL('.', import.meta.url))
const ROOT = resolve(HERE, '..', '..', '..')
const CLI = join(HERE, '..', 'dist', 'cli.js')
const DEMO = join(ROOT, 'demos', '15-assets')
const FIXTURE = join(HERE, 'fixtures', 'forge-fixture')
const hasDist = existsSync(CLI)

/**
 * 跑 CLI。必须异步：spawnSync 会把 vitest worker 的事件循环卡住几十秒（CLI 冷启动 + forge），
 * 期间 worker 收不到主进程对 onTaskUpdate 的回执 → vitest 报 "Timeout calling onTaskUpdate"（用例全绿却退出码 1）。
 */
const runCli = (args: string[]): Promise<{ code: number; stdout: string; stderr: string }> =>
  new Promise((resolve) => {
    execFile(process.execPath, [CLI, '--root', ROOT, ...args], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code: unknown = err ? (err as { code?: unknown }).code : 0
      resolve({ code: typeof code === 'number' ? code : 1, stdout: stdout ?? '', stderr: stderr ?? '' }) // 被信号杀死 / 起不来都按失败算
    })
  })

const cli = async (args: string[]): Promise<{ code: number; json: unknown; stderr: string }> => {
  const r = await runCli(args)
  if (process.env['NEG_CLI_DEBUG']) console.error(r.stderr)
  const line = r.stdout.split('\n').find((l) => l.trim().startsWith('{'))
  return { code: r.code, json: line ? JSON.parse(line) : null, stderr: r.stderr }
}

const FIXTURES = join(HERE, 'fixtures')
const IMPORT_DEMO = `import { defineScene, runForge, type ForgeSpec } from '@neg/engine'
import type { SchemaMap } from '@neg/content'
import type { DemoDef } from '@neg/core-api'
export const schemas = { forge: { safeParse: (v: unknown) => ({ success: true, data: v }) } } as unknown as SchemaMap
export const scene = defineScene({ name: 'import-fixture', systems: [], setup(world) { world.blackboard.set('forgeOk', runForge(world.data.get<ForgeSpec>('forge')!).ok) } })
export const demo: DemoDef = { id: 'import-fixture', title: 'Import fixture', modules: ['assets'], scene }
`

/** 临时项目放在 fixtures/ 下（仓库内 → tsx 能解析 @neg/*）；用完删掉 */
function tempProject(): string {
  const dir = mkdtempSync(pjoin(FIXTURES, '.tmp-import-'))
  mkdirSync(pjoin(dir, 'data'))
  writeFileSync(pjoin(dir, 'package.json'), JSON.stringify({ name: 'import-fixture', type: 'module' }) + '\n')
  writeFileSync(pjoin(dir, 'demo.ts'), IMPORT_DEMO)
  writeFileSync(pjoin(dir, 'data', 'forge.yaml'), 'version: 1\nseed: 3\n# 注释要保留\nimages:\n  # 旧条目：生成器占位，导入后应被替换且 budget 保留\n  - { key: logo, file: logo.png, generator: frames, w: 4, h: 4, budget: { alphaMin: 0 } }\naudio: []\n')
  return dir
}

/** 8×8 源图：洋红底 + 中间 4×4 绿块 */
function logoSource(): PixelBuffer {
  const buf = createPixels(8, 8)
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) setPixel(buf, x, y, x >= 2 && x <= 5 && y >= 2 && y <= 5 ? 0x22c55e : 0xff00ff)
  return buf
}

describe.skipIf(gate(hasDist, 'dist（先 corepack pnpm build）'))('neg assets', () => {
  it('gen：写出 8 个资产 + manifest + 8 张目检图；确定性（两次字节一致）；check 读回全一致', async () => {
    const p = await loadProject(DEMO)
    const out = mkdtempSync(join(tmpdir(), 'neg-assets-'))
    const outDir = join(out, 'assets')
    const reviewDir = join(out, 'review')
    const r = generateAssets(p, { outDir, reviewDir })
    expect(r.issues).toEqual([])
    expect(r.ok).toBe(true)
    expect(r.written.map((f) => f).sort()).toEqual(['bg.png', 'hero.png', 'jump.wav', 'manifest.json', 'pickup.wav', 'explosion.wav', 'theme.wav', 'tiles.png', 'tiny12.png'].sort())
    expect(readdirSync(reviewDir).sort()).toEqual(['bg.contact.png', 'explosion.wave.png', 'hero.contact.png', 'jump.wave.png', 'pickup.wave.png', 'theme.wave.png', 'tiles.contact.png', 'tiny12.contact.png'])
    expect(r.diff?.added).toHaveLength(8) // 首版：全部 added
    const manifest = JSON.parse(readFileSync(join(outDir, 'manifest.json'), 'utf8')) as { images: Array<{ key: string; hash: string }>; audio: Array<{ key: string; hash: string }> }
    expect(manifest.images.map((e) => e.key)).toEqual(['hero', 'tiles', 'bg', 'tiny12']) // tiny12 = BMFont 页图片（neg font import 登记的 file 资产）
    expect(manifest.audio.map((e) => e.key)).toEqual(['jump', 'pickup', 'explosion', 'theme'])
    // 再跑一次：字节级一致、diff 全部 unchanged
    const before = readFileSync(join(outDir, 'hero.png'))
    const again = generateAssets(p, { outDir, reviewDir: null })
    expect(again.diff).toMatchObject({ added: [], changed: [], removed: [], unchanged: expect.arrayContaining(['image:hero', 'audio:theme']) })
    expect(readFileSync(join(outDir, 'hero.png')).equals(before)).toBe(true)
    // check：读回文件 → 解码 → 哈希 ↔ 清单 ↔ 生成器
    const c = checkAssets(p, { outDir })
    expect(c.issues).toEqual([])
    expect(c.ok).toBe(true)
    expect(c.files.map((f) => f.key)).toEqual(['hero', 'tiles', 'bg', 'tiny12', 'jump', 'pickup', 'explosion', 'theme'])
    expect(c.files.every((f) => f.hash === manifest.images.find((e) => e.key === f.key)?.hash || f.hash === manifest.audio.find((e) => e.key === f.key)?.hash)).toBe(true)
    // 篡改 hero.png 的一个字节 → CRC 校验失败 → check 红且说明原因
    const hero = readFileSync(join(outDir, 'hero.png'))
    hero[hero.length - 20] = (hero[hero.length - 20]! + 1) & 0xff
    writeFileSync(join(outDir, 'hero.png'), hero)
    const tampered = checkAssets(p, { outDir })
    expect(tampered.ok).toBe(false)
    expect(tampered.issues).toContainEqual(expect.stringMatching(/^hero: 解码失败（decodePng: bad CRC/))
    expect(tampered.issues).toContain('hero: 文件缺失或未读取（hero.png）')
    // 多余文件 → 列出；删掉清单 → 提示先 gen
    writeFileSync(join(outDir, 'stale.png'), readFileSync(join(outDir, 'bg.png')))
    expect(checkAssets(p, { outDir }).issues).toContain('stale.png: 文件存在但清单里没有（重新 gen 或删掉）')
    mkdirSync(join(out, 'empty'))
    const empty = checkAssets(p, { outDir: join(out, 'empty') })
    expect([empty.ok, empty.issues[0]]).toEqual([false, expect.stringContaining('先跑 neg assets gen')])
    // 与仓库里提交的产物一致（提交的就是这份规格的输出）
    const committed = checkAssets(p)
    expect(committed.issues).toEqual([])
  })

  it('延续门禁：改了 keepFrames 锁定的前 2 帧 → 拒绝且不写；--force 才写', async () => {
    const p = await loadProject(DEMO)
    const out = mkdtempSync(join(tmpdir(), 'neg-assets-cont-'))
    const outDir = join(out, 'assets')
    expect(generateAssets(p, { outDir, reviewDir: null }).ok).toBe(true)
    const first = readFileSync(join(outDir, 'hero.png'))
    // 改斗篷颜色：前 2 帧（idle）变了
    const changed: Project = { ...p, content: { ...p.content, forge: { ...(p.content['forge'] as object), images: (p.content['forge'] as { images: unknown[] }).images.map((s) => (s as { key: string }).key === 'hero' ? { ...(s as object), params: { ...(s as { params?: object }).params, cloak: 0xef4444 } } : s) } } }
    const refused = generateAssets(changed, { outDir, reviewDir: null })
    expect([refused.ok, refused.written, refused.issues]).toEqual([false, [], ['hero: 前 2 帧与上一版不同（keepFrames）—— 改旧帧是人的决策，确认后用 --force']])
    expect(readFileSync(join(outDir, 'hero.png')).equals(first)).toBe(true) // 旧文件原封不动
    const forced = generateAssets(changed, { outDir, reviewDir: null, force: true })
    expect([forced.ok, forced.written.length, forced.diff?.changed]).toEqual([false, 9, ['image:hero']])
    expect(readFileSync(join(outDir, 'hero.png')).equals(first)).toBe(false)
    // 现在旧版就是红的：下一版（再换个披风色）依旧被门禁挡住，直到人再 --force
    const again = generateAssets(p, { outDir, reviewDir: null })
    expect(again.issues[0]).toContain('keepFrames')
    // 预算失败：规格改坏 → 不写
    const bad: Project = { ...p, content: { ...p.content, forge: { ...(p.content['forge'] as object), images: (p.content['forge'] as { images: unknown[] }).images.map((s) => ((s as { key: string }).key === 'tiles' ? { ...(s as object), budget: { alphaMin: 0.5 } } : s)) } } }
    const budget = generateAssets(bad, { outDir: join(out, 'budget'), reviewDir: null })
    expect([budget.ok, budget.written, budget.issues]).toEqual([false, [], ['tiles: alphaRatio 0.000 < 0.5（几乎铺满：瓦片 / 背景请声明 budget.alphaMin: 0）']])
    // 未知生成器 / 没有规格
    const unknown: Project = { ...p, content: { ...p.content, forge: { version: 1, seed: 1, images: [{ key: 'x', file: 'x.png', generator: 'nope', w: 4, h: 4 }], audio: [] } } }
    expect(generateAssets(unknown, { outDir: join(out, 'u'), reviewDir: null }).issues).toEqual(['x: unknown image generator "nope"'])
    const noSpec: Project = { ...p, content: { ...p.content, forge: undefined } }
    expect(() => generateAssets(noSpec, { outDir: join(out, 'n'), reviewDir: null })).toThrow(/no forge spec/)
    expect(checkAssets(noSpec, { outDir }).issues.at(-1)).toContain('没有 forge 规格')
  })

  it('import：源文件 → raw/ + forge.yaml 条目（保留注释与旧 budget）；缺 license 拒绝；gen 从 raw 加工；改 raw → check 红；brief 写出合同', async () => {
    const dir = tempProject()
    try {
      const src = pjoin(dir, ' delivered-logo.png')
      writeFileSync(src, encodePng(logoSource()))
      const p = await loadProject(dir)
      expect(() => importAsset(p, { src, key: 'logo', w: 4, h: 4 })).toThrow(/license/)
      expect(() => importAsset(p, { src, key: 'Bad Key', w: 4, h: 4, license: 'CC0' })).toThrow(/key 非法/)
      const r = importAsset(p, { src, key: 'logo', w: 4, h: 4, keyColor: 0xff00ff, trim: true, quantize: 2, scale: true, author: '某美术', license: 'CC0' })
      expect([r.kind, r.replaced, existsSync(pjoin(dir, 'raw', 'logo.png')), existsSync(pjoin(dir, 'assets'))]).toEqual(['image', true, true, false]) // import 不碰 assets/
      const yaml = readFileSync(pjoin(dir, 'data', 'forge.yaml'), 'utf8')
      expect([yaml.includes('# 注释要保留'), yaml.includes('# 旧条目：生成器占位'), yaml.includes('外部文件'), yaml.includes('license: CC0'), yaml.includes('budget:'), yaml.includes('alphaMin: 0'), yaml.includes('key: 16711935'), yaml.includes('src: raw/logo.png')]).toEqual([true, true, true, true, true, true, true, true])
      const p2 = await loadProject(dir)
      const spec = p2.content['forge'] as { images: Array<Record<string, unknown>> }
      expect(spec.images).toHaveLength(1)
      expect(spec.images[0]).toMatchObject({ key: 'logo', generator: 'file', w: 4, h: 4, license: 'CC0', author: '某美术', budget: { alphaMin: 0 }, params: { src: 'raw/logo.png', key: 0xff00ff, trim: true, quantize: 2, scale: true } })
      // gen：从 raw 加工（抠底 → 裁 4×4 → 缩放同尺寸 → 减色）→ 落盘；check 绿
      const outDir = pjoin(dir, 'assets')
      const g = generateAssets(p2, { outDir, reviewDir: null })
      expect([g.ok, g.issues, g.written, g.result.images[0]!.probe.alphaRatio, g.result.images[0]!.probe.paletteSize]).toEqual([true, [], ['logo.png', 'manifest.json'], 0, 1])
      expect(g.result.manifest.images[0]).toMatchObject({ source: 'file', src: 'raw/logo.png', author: '某美术', license: 'CC0' })
      expect(checkAssets(p2, { outDir }).issues).toEqual([])
      // 美术重新交付（改 raw）但没 gen → check 红并说明
      const edited = logoSource()
      setPixel(edited, 3, 3, 0xffffff)
      writeFileSync(pjoin(dir, 'raw', 'logo.png'), encodePng(edited))
      expect(checkAssets(p2, { outDir }).issues).toContain('logo: raw 源文件变了但没重新 gen')
      // 缺 license：gen 拒绝且不写；check 也红（发布门禁）
      const noLicense: Project = { ...p2, content: { ...p2.content, forge: { ...(p2.content['forge'] as object), images: spec.images.map((x) => ({ ...x, license: undefined })) } } }
      const refused = generateAssets(noLicense, { outDir: pjoin(dir, 'never'), reviewDir: null })
      expect([refused.ok, refused.written, refused.issues[0]]).toEqual([false, [], 'logo: 外部文件资产必须声明 license（作者 / 来源 / 许可）—— gen 拒绝落盘'])
      expect(checkAssets(noLicense, { outDir }).issues.some((x) => x.startsWith('logo: 外部文件资产必须声明 license'))).toBe(true)
      // 缺源文件 → 带 key 的问题
      rmSync(pjoin(dir, 'raw', 'logo.png'))
      expect(generateAssets(p2, { outDir: pjoin(dir, 'never2'), reviewDir: null }).issues[0]).toBe('logo: 生成器抛错（源文件不存在：raw/logo.png）')
      // brief：合同 + 参考图 + 索引（照样写出，问题单列）
      const b = writeAssetBrief(p2, { outDir: pjoin(dir, 'brief') })
      expect(b.files.map((f) => basename(f)).sort()).toEqual(['README.md', 'logo.md']) // 源文件已删：没有参考图
      expect(b.issues[0]).toContain('源文件不存在')
      const md = readFileSync(pjoin(dir, 'brief', 'logo.md'), 'utf8')
      expect([md.includes('交付到：`raw/logo.png`'), md.includes('外部文件 `raw/logo.png`（某美术 · CC0）'), md.includes('颜色数 ≤ 32（导入时会自动减到 2 色）'), md.includes('铺满型'), md.includes('⚠ 当前版本的问题')]).toEqual([true, true, true, true, true])
      expect(readFileSync(pjoin(dir, 'brief', 'README.md'), 'utf8')).toContain('| logo | 图像 | 4×4 | 外部文件 | CC0 | logo.md |')
      // 音频导入：WAV → raw/ + 条目（时长取源文件、loop → bgm 预算）
      const wav = pjoin(dir, 'delivered-theme.wav')
      const samples = new Float32Array(4410)
      for (let i = 0; i < 4410; i++) samples[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / 22050)
      writeFileSync(wav, encodeWav(samples, 22050))
      const a = importAsset(p2, { src: wav, key: 'theme', loop: true, fade: 0.01, license: 'CC-BY', author: '音效师' })
      expect([a.kind, a.replaced, a.entry]).toMatchObject([ 'audio', false, { key: 'theme', generator: 'file', seconds: 0.2, loop: true, role: 'bgm', license: 'CC-BY', params: { src: 'raw/theme.wav', fade: 0.01 } } ])
      // 不支持的类型
      writeFileSync(pjoin(dir, 'x.mp3'), 'nope')
      expect(() => importAsset(p2, { src: pjoin(dir, 'x.mp3'), key: 'x', license: 'CC0' })).toThrow(/不支持的源文件类型/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('CLI import / brief：登记外部文件（复制到 raw/、改 forge.yaml）、写合同；缺 license / 缺 --as 报错', async () => {
    const dir = tempProject()
    try {
      const src = pjoin(dir, 'art.png')
      writeFileSync(src, encodePng(logoSource()))
      const bad = await cli(['assets', 'import', src, '--project', dir])
      expect([bad.code, bad.json]).toEqual([1, null])
      const noLicense = await cli(['assets', 'import', src, '--project', dir, '--as', 'art'])
      expect(noLicense.code).toBe(1)
      const ok = await cli(['assets', 'import', src, '--project', dir, '--as', 'art', '--w', '4', '--h', '4', '--quantize', '4', '--key', '0xff00ff', '--trim', '--license', 'CC0', '--author', '某人'])
      expect([ok.code, (ok.json as { replaced: boolean; kind: string }).replaced, (ok.json as { kind: string }).kind]).toEqual([0, false, 'image'])
      expect(existsSync(pjoin(dir, 'raw', 'art.png'))).toBe(true)
      expect(readFileSync(pjoin(dir, 'data', 'forge.yaml'), 'utf8')).toContain('外部文件')
      // art 没声明 budget：抠完底色后 alphaRatio 0 < 默认 0.1 → 合同照样写出但退出码 1（问题要在 gen 前解决）
      const brief = await cli(['assets', 'brief', '--project', dir, '--out', pjoin(dir, 'brief')])
      expect([brief.code, (brief.json as { issues: string[] }).issues]).toEqual([1, ['art: alphaRatio 0.000 < 0.1（几乎铺满：瓦片 / 背景请声明 budget.alphaMin: 0）']])
      expect(readdirSync(pjoin(dir, 'brief')).sort()).toEqual(['README.md', 'art.md', 'art.reference.png', 'logo.md', 'logo.reference.png'])
      const pretty = await runCli(['assets', 'brief', '--project', dir, '--out', pjoin(dir, 'brief2'), '--pretty'])
      expect(pretty.stdout).toContain('→ ')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('PNG 互操作：pngjs 写的 PNG 引擎能读（dynamic / fixed 块都行）；引擎写的 pngjs 能读', () => {
    // 偏斜分布 + 大图：zlib 会选 dynamic Huffman 块（引擎自己只写 fixed 块，这条路只有外部文件才走）
    const w = 160
    const h = 120
    const img = new PNG({ width: w, height: h })
    let seed = 7
    const rnd = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4
        const edge = x === 0 || y === 0 || x === w - 1 || y === h - 1
        img.data[i] = edge ? 255 : rnd() < 0.8 ? 10 : Math.floor(rnd() * 256)
        img.data[i + 1] = edge ? 0 : (x >> 2) * 7
        img.data[i + 2] = edge ? 255 : (y >> 2) * 7
        img.data[i + 3] = rnd() < 0.1 ? 0 : 255
      }
    }
    const file = join(mkdtempSync(join(tmpdir(), 'neg-png-')), 'ext.png')
    writeFileSync(file, PNG.sync.write(img))
    const back = decodePng(new Uint8Array(readFileSync(file)))
    expect([back.w, back.h]).toEqual([w, h])
    expect([...back.data]).toEqual([...img.data])
    const buf: PixelBuffer = { w, h, data: new Uint8ClampedArray(img.data) }
    expect(pixelsEqual(decodePng(encodePng(buf)), buf)).toBe(true)
    const ours = PNG.sync.read(readFileSync(join(DEMO, 'assets', 'hero.png')))
    expect([ours.width, ours.height]).toEqual([96, 16])
    expect(hashPixels({ w: ours.width, h: ours.height, data: new Uint8ClampedArray(ours.data) })).toBe(hashPixels(decodePng(new Uint8Array(readFileSync(join(DEMO, 'assets', 'hero.png'))))))
  })

  it('CLI：gen / check 的 JSON 与退出码；--pretty；--no-review', async () => {
    const out = mkdtempSync(join(tmpdir(), 'neg-assets-cli-'))
    const outDir = join(out, 'a')
    const reviewDir = join(out, 'r')
    const gen = await cli(['assets', 'gen', '--demo', '15-assets', '--out', outDir, '--review-dir', reviewDir])
    expect(gen.code).toBe(0)
    const g = gen.json as { ok: boolean; written: string[]; review: string[]; assets: Array<{ key: string; issues: string[]; hash: string }> }
    expect([g.ok, g.written.length, g.review.length]).toEqual([true, 9, 8])
    expect(g.assets.map((a) => a.key)).toEqual(['hero', 'tiles', 'bg', 'tiny12', 'jump', 'pickup', 'explosion', 'theme'])
    expect(g.assets.every((a) => a.issues.length === 0)).toBe(true)
    const check = await cli(['assets', 'check', '--demo', '15-assets', '--out', outDir])
    expect([check.code, (check.json as { ok: boolean }).ok]).toEqual([0, true])
    // 篡改 → 退出码 1 + 问题
    const theme = readFileSync(join(outDir, 'theme.wav'))
    theme[100] = (theme[100]! + 1) & 0xff
    writeFileSync(join(outDir, 'theme.wav'), theme)
    const bad = await cli(['assets', 'check', '--demo', '15-assets', '--out', outDir])
    expect(bad.code).toBe(1)
    expect((bad.json as { issues: string[] }).issues.some((x) => x.startsWith('theme:'))).toBe(true)
    // 预算失败（夹具的 forge.yaml 故意不过）：gen 退出码 1、一个文件都不写；check 没清单也红
    const fail = await cli(['assets', 'gen', '--project', FIXTURE, '--out', join(out, 'never'), '--no-review'])
    expect([fail.code, (fail.json as { written: unknown[] }).written]).toEqual([1, []])
    expect((fail.json as { issues: string[] }).issues).toEqual(['bad: paletteSize 4 > 2'])
    const noManifest = await cli(['assets', 'check', '--project', FIXTURE, '--out', join(out, 'never')])
    expect([noManifest.code, (noManifest.json as { issues: string[] }).issues[0]]).toEqual([1, expect.stringContaining('先跑 neg assets gen')])
    expect(existsSync(join(out, 'never'))).toBe(false)
    // --pretty 人类可读；非法 action
    const pretty = await runCli(['assets', 'check', '--demo', '15-assets', '--pretty'])
    expect(pretty.stdout).toContain('8 个文件 ↔ 清单 一致')
    expect((await cli(['assets', 'nope', '--demo', '15-assets'])).code).not.toBe(0)
    expect(existsSync(join(reviewDir, 'hero.contact.png'))).toBe(true)
  })
})
