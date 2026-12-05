import { resolve } from 'node:path'
import { Command, InvalidArgumentError } from 'commander'
import { checkAssets, generateAssets, importAsset, loadProject, writeAssetBrief, type Project } from '@neg/core-api'

/**
 * `neg assets <gen|check|import|brief>`：资产锻造的命令行（与 MCP 共用 core-api）。
 *  - gen / check：规格 → 文件 ↔ 清单 ↔ 生成器
 *  - import：人 / 生图模型交付的源文件 → raw/ + forge.yaml 条目（之后 gen 落盘；游戏代码只认 key）
 *  - brief：给美术 / 音效师的交付合同（尺寸 / 帧序 / 预算 / 参考图）
 */
export type Emit = (value: unknown) => void
export interface AssetsCommandDeps {
  /** 延迟读取：全局选项在 parse 之后才有值 */
  root: () => string
  pretty: () => boolean
  projectDir: () => string
  emit: Emit
}

const round3 = (v: number): number => Math.round(v * 1000) / 1000
const int = (v: string): number => {
  const n = Number(v)
  if (!Number.isInteger(n)) throw new InvalidArgumentError(`expected an integer, got "${v}"`)
  return n
}
const num = (v: string): number => {
  const n = Number(v)
  if (!Number.isFinite(n)) throw new InvalidArgumentError(`expected a number, got "${v}"`)
  return n
}
const hex = (v: string): number => {
  const n = Number.parseInt(v.startsWith('#') ? v.slice(1) : v, 16)
  if (!Number.isInteger(n) || n < 0 || n > 0xffffff) throw new InvalidArgumentError(`expected a color like 0xff00ff, got "${v}"`)
  return n
}

export function registerAssetsCommand(program: Command, deps: AssetsCommandDeps): void {
  program
    .command('assets')
    .description(
      'Asset forge. gen: data/forge.yaml → assets/*.png|wav + manifest.json (+ review images under reports/assets/<id>); check: files ↔ manifest ↔ generator; ' +
        'import: deliver a handmade/AI-generated source file as an asset (raw/ + forge.yaml entry; game code only knows the key); brief: handoff contract for artists. Exit 1 on any issue',
    )
    .argument('<action>', 'gen | check | import | brief', (v) => {
      if (!['gen', 'check', 'import', 'brief'].includes(v)) throw new InvalidArgumentError('action must be gen | check | import | brief')
      return v
    })
    .argument('[src]', 'import: source file (.png / .wav) — absolute or relative to cwd')
    .option('--as <key>', 'import: asset key (lowercase / digits / _ / -)')
    .option('--w <px>', 'import: frame width', int)
    .option('--h <px>', 'import: frame height', int)
    .option('--frames <n>', 'import: frames in a horizontal sheet', int)
    .option('--labels <a,b,…>', 'import: frame semantics, e.g. idle,idle,walk', (v) => v.split(',').map((s) => s.trim()).filter(Boolean))
    .option('--no-scale', 'import: never scale (default: scale only when the source is not the spec size)')
    .option('--quantize <n>', 'import: median-cut to n colors', int)
    .option('--key <color>', 'import: chroma-key this background color (0xRRGGBB)', hex)
    .option('--trim', 'import: crop to the opaque bounding box (before scaling)')
    .option('--seconds <s>', 'import: expected duration', num)
    .option('--loop', 'import: looping BGM (bgm budget)')
    .option('--trim-db <db>', 'import: trim leading/trailing silence below this dB', num)
    .option('--normalize <peak>', 'import: normalize to this peak', num)
    .option('--fade <s>', 'import: fade in/out seconds', num)
    .option('--author <name>', 'import: author / source')
    .option('--license <text>', 'import: license (required for external files)')
    .option('--out <dir>', 'gen / check: output directory (default <project>/assets); brief: directory (default reports/assets/<id>/brief)')
    .option('--review-dir <dir>', 'gen: contact sheets / waveforms directory (default reports/assets/<id>)')
    .option('--no-review', 'gen: do not write review images')
    .option('--force', 'gen: write even when the continuity gate (keepFrames) fails — a human decision')
    .action(
      async (
        action: 'gen' | 'check' | 'import' | 'brief',
        src: string | undefined,
        local: {
          as?: string
          w?: number
          h?: number
          frames?: number
          labels?: string[]
          scale?: boolean
          quantize?: number
          key?: number
          trim?: boolean
          seconds?: number
          loop?: boolean
          trimDb?: number
          normalize?: number
          fade?: number
          author?: string
          license?: string
          out?: string
          reviewDir?: string
          review: boolean
          force?: boolean
        },
      ) => {
        const pretty = deps.pretty()
        const { projectDir, emit } = deps
        const root = deps.root()
        const p = await loadProject(projectDir())
        const name = p.demo?.id ?? p.name
        const outDir = local.out ? resolve(local.out) : undefined
        if (action === 'import') {
          if (!src) throw new Error('import needs a source file: neg assets import <file.png|wav> --as <key>')
          if (!local.as) throw new Error('import needs --as <key>')
          const r = importAsset(p, { src, key: local.as, w: local.w, h: local.h, frames: local.frames, labels: local.labels, scale: local.scale === false ? false : undefined, quantize: local.quantize, keyColor: local.key, trim: local.trim, seconds: local.seconds, loop: local.loop, trimDb: local.trimDb, normalize: local.normalize, fade: local.fade, author: local.author, license: local.license })
          if (pretty) {
            console.log(`${r.replaced ? '↻ 替换' : '+ 新增'} ${r.kind === 'image' ? '图像' : '音频'} ${local.as}：${r.rawFile} → ${r.specFile}`)
            console.log(`下一步：neg assets gen（落盘 + 探针 / 预算）→ neg assets check`)
          }
          emit({ ok: true, ...r, next: 'neg assets gen' })
          return
        }
        if (action === 'brief') {
          const b = writeAssetBrief(p, { outDir: outDir ?? resolve(root, 'reports', 'assets', name, 'brief') })
          if (pretty) {
            for (const f of b.files) console.log(`→ ${f}`)
            for (const x of b.issues) console.log(`✗ ${x}`)
            console.log(`${b.issues.length ? '✗' : '✓'} ${b.files.length} 个文件（合同照样写出；问题要在 gen 前解决）`)
          }
          emit({ ok: b.issues.length === 0, ...b })
          if (b.issues.length) process.exitCode = 1
          return
        }
        if (action === 'check') return check(p, outDir, pretty, emit)
        const r = generateAssets(p, { outDir, reviewDir: local.review ? (local.reviewDir ? resolve(local.reviewDir) : resolve(root, 'reports', 'assets', name)) : null, force: local.force })
        const assets = summarize(r)
        if (pretty) {
          for (const x of r.issues) console.log(`✗ ${x}`)
          for (const a of assets) console.log(`${a.issues.length ? '✗' : '✓'} ${a.key} ${a.file} ${a.bytes} B${a.source === 'file' ? `（外部文件 ${a.src}）` : ''}${a.issues.length ? '  ' + a.issues.join('；') : ''}`)
          if (r.written.length) console.log(`→ 写出 ${r.written.length} 个文件到 ${r.outDir}`)
          if (r.review.length) console.log(`→ 目检（Read）：${r.review.join(' ')}`)
        }
        emit({ ok: r.ok, outDir: r.outDir, written: r.written, review: r.review, issues: r.issues, diff: r.diff, assets })
        if (!r.ok) process.exitCode = 1
      },
    )
}

function check(p: Project, outDir: string | undefined, pretty: boolean, emit: Emit): void {
  const c = checkAssets(p, { outDir })
  if (pretty) {
    for (const x of c.issues) console.log(`✗ ${x}`)
    console.log(`${c.ok ? '✓' : '✗'} ${c.files.length} 个文件 ↔ 清单${c.ok ? ' 一致' : ''}`)
  }
  emit({ ok: c.ok, outDir: c.outDir, files: c.files, issues: c.issues, diff: c.diff })
  if (!c.ok) process.exitCode = 1
}

/** gen 输出的资产摘要（CLI --pretty 与 MCP 共用） */
export interface AssetSummary extends Record<string, unknown> {
  key: string
  file: string
  source: 'generated' | 'file'
  src?: string
  license?: string
  bytes: number
  issues: string[]
}

export function summarize(r: ReturnType<typeof generateAssets>): AssetSummary[] {
  return [
    ...r.result.images.map((i) => ({ key: i.key, file: i.file, source: i.source, src: i.src, license: i.license, w: i.w, h: i.h, frames: i.frames, hash: i.hash, bytes: i.png.length, alphaRatio: round3(i.probe.alphaRatio), paletteSize: i.probe.paletteSize, frameDiffs: i.probe.frameDiffs.map(round3), issues: i.issues })),
    ...r.result.audio.map((a) => ({ key: a.key, file: a.file, source: a.source, src: a.src, license: a.license, seconds: Math.round(a.seconds * 1000) / 1000, loop: a.loop, hash: a.hash, bytes: a.wav.length, peak: round3(a.probe.peak), rmsDb: Math.round(a.probe.rmsDb * 10) / 10, silenceRatio: round3(a.probe.silenceRatio), loopSeamJump: round3(a.probe.loopSeamJump), issues: a.issues })),
  ]
}
