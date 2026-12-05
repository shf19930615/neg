import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'
import { checkAssets, generateAssets, loadProject, type Project } from '@neg/core-api'
import { decodePng, encodePng, hashPixels, pixelsEqual, type PixelBuffer } from '@neg/engine'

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

const cli = (args: string[]): { code: number; json: unknown } => {
  const r = spawnSync(process.execPath, [CLI, '--root', ROOT, ...args], { encoding: 'utf8', cwd: ROOT })
  const line = (r.stdout ?? '').split('\n').find((l) => l.trim().startsWith('{'))
  return { code: r.status ?? -1, json: line ? JSON.parse(line) : null }
}

describe.skipIf(!hasDist)('neg assets', () => {
  it('gen：写出 7 个资产 + manifest + 7 张目检图；确定性（两次字节一致）；check 读回全一致', async () => {
    const p = await loadProject(DEMO)
    const out = mkdtempSync(join(tmpdir(), 'neg-assets-'))
    const outDir = join(out, 'assets')
    const reviewDir = join(out, 'review')
    const r = generateAssets(p, { outDir, reviewDir })
    expect(r.issues).toEqual([])
    expect(r.ok).toBe(true)
    expect(r.written.map((f) => f).sort()).toEqual(['bg.png', 'hero.png', 'jump.wav', 'manifest.json', 'pickup.wav', 'explosion.wav', 'theme.wav', 'tiles.png'].sort())
    expect(readdirSync(reviewDir).sort()).toEqual(['bg.contact.png', 'explosion.wave.png', 'hero.contact.png', 'jump.wave.png', 'pickup.wave.png', 'theme.wave.png', 'tiles.contact.png'])
    expect(r.diff?.added).toHaveLength(7) // 首版：全部 added
    const manifest = JSON.parse(readFileSync(join(outDir, 'manifest.json'), 'utf8')) as { images: Array<{ key: string; hash: string }>; audio: Array<{ key: string; hash: string }> }
    expect(manifest.images.map((e) => e.key)).toEqual(['hero', 'tiles', 'bg'])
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
    expect(c.files.map((f) => f.key)).toEqual(['hero', 'tiles', 'bg', 'jump', 'pickup', 'explosion', 'theme'])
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
    expect([forced.ok, forced.written.length, forced.diff?.changed]).toEqual([false, 8, ['image:hero']])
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
    const gen = cli(['assets', 'gen', '--demo', '15-assets', '--out', outDir, '--review-dir', reviewDir])
    expect(gen.code).toBe(0)
    const g = gen.json as { ok: boolean; written: string[]; review: string[]; assets: Array<{ key: string; issues: string[]; hash: string }> }
    expect([g.ok, g.written.length, g.review.length]).toEqual([true, 8, 7])
    expect(g.assets.map((a) => a.key)).toEqual(['hero', 'tiles', 'bg', 'jump', 'pickup', 'explosion', 'theme'])
    expect(g.assets.every((a) => a.issues.length === 0)).toBe(true)
    const check = cli(['assets', 'check', '--demo', '15-assets', '--out', outDir])
    expect([check.code, (check.json as { ok: boolean }).ok]).toEqual([0, true])
    // 篡改 → 退出码 1 + 问题
    const theme = readFileSync(join(outDir, 'theme.wav'))
    theme[100] = (theme[100]! + 1) & 0xff
    writeFileSync(join(outDir, 'theme.wav'), theme)
    const bad = cli(['assets', 'check', '--demo', '15-assets', '--out', outDir])
    expect(bad.code).toBe(1)
    expect((bad.json as { issues: string[] }).issues.some((x) => x.startsWith('theme:'))).toBe(true)
    // 预算失败（夹具的 forge.yaml 故意不过）：gen 退出码 1、一个文件都不写；check 没清单也红
    const fail = cli(['assets', 'gen', '--project', FIXTURE, '--out', join(out, 'never'), '--no-review'])
    expect([fail.code, (fail.json as { written: unknown[] }).written]).toEqual([1, []])
    expect((fail.json as { issues: string[] }).issues).toEqual(['bad: paletteSize 4 > 2'])
    const noManifest = cli(['assets', 'check', '--project', FIXTURE, '--out', join(out, 'never')])
    expect([noManifest.code, (noManifest.json as { issues: string[] }).issues[0]]).toEqual([1, expect.stringContaining('先跑 neg assets gen')])
    expect(existsSync(join(out, 'never'))).toBe(false)
    // --pretty 人类可读；非法 action
    const pretty = spawnSync(process.execPath, [CLI, '--root', ROOT, 'assets', 'check', '--demo', '15-assets', '--pretty'], { encoding: 'utf8', cwd: ROOT })
    expect(pretty.stdout).toContain('7 个文件 ↔ 清单 一致')
    expect(cli(['assets', 'nope', '--demo', '15-assets']).code).not.toBe(0)
    expect(existsSync(join(reviewDir, 'hero.contact.png'))).toBe(true)
  })
})
