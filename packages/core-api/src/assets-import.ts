import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { isMap, isSeq, parseDocument, type YAMLMap } from 'yaml'
import { AUDIO_BUDGETS, decodePng, decodeWav, encodePng, runForge, type AudioAssetSpec, type ImageAssetSpec } from '@neg/engine'
import { fileLoaderOf, forgeSpecOf, provenanceIssues } from './assets'
import type { Project } from './project'

/**
 * 人做资源的入口（B10）：
 * - fileLoaderOf / provenanceIssues：外部文件资产（generator: file）读 raw/ 里的源文件；必须声明 license
 * - importAsset：源文件 → raw/<key>.<ext> + forge.yaml 条目（保留注释与顺序）—— 游戏代码只认 key，换人做资源零改动
 * - writeAssetBrief：给美术 / 音效师的交付合同（尺寸 / 帧序 / 预算 / 来源 / 参考图）
 */

const KEY_RE = /^[a-z0-9][a-z0-9_-]*$/

export interface ImportOptions {
  /** 源文件（绝对路径或相对进程 cwd） */
  src: string
  key: string
  /** 图像：单帧尺寸（不给 = 源图尺寸 / frames）与帧数 */
  w?: number
  h?: number
  frames?: number
  /** 图像加工：缩放到规格尺寸 / 减色 / 抠底色 / 裁留白 */
  scale?: boolean
  quantize?: number
  keyColor?: number
  trim?: boolean
  /** 音频：期望时长（不给 = 源文件时长）、是否循环（bgm 预算）、加工 */
  seconds?: number
  loop?: boolean
  trimDb?: number
  normalize?: number
  fade?: number
  author?: string
  license?: string
  labels?: string[]
}

export interface ImportResult {
  kind: 'image' | 'audio'
  /** 复制到的源文件（项目 raw/ 目录：人交付的东西放这里，gen 只读它） */
  rawFile: string
  specFile: string
  entry: ImageAssetSpec | AudioAssetSpec
  /** 替换了同 key 的条目（false = 新增） */
  replaced: boolean
  /** 写进 forge.yaml 的条目摘要（也是给人看的片段） */
  yaml: string
}

/**
 * 把外部源文件登记为 generator: file 的资产：复制到 raw/<key>.<ext>，在 data/forge.yaml 里新增 / 替换同 key 的条目
 * （保留文件里的注释与顺序；已有的 budget / keepFrames 保留）。不碰 assets/ —— 那是 gen 的产物，之后跑 neg assets gen 才落盘。
 */
export function importAsset(project: Project, opts: ImportOptions): ImportResult {
  if (!KEY_RE.test(opts.key)) throw new Error(`key 非法：${opts.key}（小写字母 / 数字 / _ / -）`)
  const src = resolve(opts.src)
  if (!existsSync(src)) throw new Error(`源文件不存在：${src}`)
  const ext = extname(src).toLowerCase()
  if (ext !== '.png' && ext !== '.wav') throw new Error(`不支持的源文件类型 "${ext}"：只认 .png / .wav（PNG 需 8 位 RGBA / RGB 非隔行；WAV 需 16 位 PCM）`)
  if (!opts.license || !opts.license.trim()) throw new Error('外部文件资产必须给 --license（作者 / 来源 / 许可）—— 来源追踪是发布门禁')
  const kind: ImportResult['kind'] = ext === '.png' ? 'image' : 'audio'
  const rawDir = join(project.dir, 'raw')
  mkdirSync(rawDir, { recursive: true })
  const rawFile = join(rawDir, `${opts.key}${ext}`)
  if (resolve(rawFile) !== src) copyFileSync(src, rawFile)
  const srcRel = `raw/${opts.key}${ext}`
  const bytes = new Uint8Array(readFileSync(rawFile))
  let entry: ImageAssetSpec | AudioAssetSpec
  if (kind === 'image') {
    const dims = decodePng(bytes)
    const frames = opts.frames ?? 1
    if (!Number.isInteger(frames) || frames < 1) throw new Error('frames 必须 ≥ 1')
    const w = opts.w ?? dims.w / frames
    const h = opts.h ?? dims.h
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) throw new Error(`源图 ${dims.w}x${dims.h} 不能按 ${frames} 帧切成整数尺寸：请给 --w / --h，或开 --scale`)
    const params: Record<string, unknown> = { src: srcRel }
    if (opts.scale || (opts.scale === undefined && (dims.w !== w * frames || dims.h !== h))) params.scale = true
    if (opts.quantize !== undefined) params.quantize = opts.quantize
    if (opts.keyColor !== undefined) params.key = opts.keyColor
    if (opts.trim) params.trim = true
    entry = { key: opts.key, file: `${opts.key}.png`, generator: 'file', w, h, ...(frames > 1 ? { frames } : {}), params, author: opts.author, license: opts.license, ...(opts.labels ? { labels: opts.labels } : {}) }
  } else {
    const info = decodeWav(bytes).info
    const seconds = opts.seconds ?? Math.round((info.dataBytes / 2 / info.sampleRate / (info.channels || 1)) * 1000) / 1000
    const params: Record<string, unknown> = { src: srcRel }
    if (opts.trimDb !== undefined) params.trimDb = opts.trimDb
    if (opts.normalize !== undefined) params.normalize = opts.normalize
    if (opts.fade !== undefined) params.fade = opts.fade
    entry = { key: opts.key, file: `${opts.key}.wav`, generator: 'file', seconds, ...(opts.loop ? { loop: true, role: 'bgm' as const } : {}), params, author: opts.author, license: opts.license }
  }
  const specFile = join(project.dir, project.config.dataDir, 'forge.yaml')
  const text = existsSync(specFile) ? readFileSync(specFile, 'utf8') : 'version: 1\nseed: 1\nimages: []\naudio: []\n'
  const doc = parseDocument(text)
  const listKey = kind === 'image' ? 'images' : 'audio'
  let seq = doc.getIn([listKey], true)
  if (seq === undefined) {
    doc.set(listKey, [])
    seq = doc.getIn([listKey], true)
  }
  if (!isSeq(seq)) throw new Error(`forge.yaml 的 ${listKey} 不是数组`)
  seq.flow = false // 空的 `images: []` 是流式写法；加条目后改成块式，注释才有地方放
  const comment = ' 外部文件（人 / 生图模型交付）：源文件在 raw/，gen 只读它；改了 raw 要重新 gen'
  let replaced = false
  for (let i = 0; i < seq.items.length; i++) {
    const item = seq.items[i]
    if (!isMap(item) || item.get('key') !== opts.key) continue
    const node = doc.createNode(entry) as unknown as YAMLMap
    for (const k of ['budget', 'keepFrames']) if (item.has(k)) node.set(k, item.get(k, true))
    const previous = item.commentBefore ?? item.comment // 条目上方的旧注释保留（历史）；行尾注释也挪到上方
    node.commentBefore = (previous ? previous.replace(/\n/g, ' ').trimEnd() + '\n' : '') + comment
    seq.set(i, node)
    replaced = true
  }
  if (!replaced) {
    const node = doc.createNode(entry) as unknown as YAMLMap
    node.commentBefore = comment
    seq.add(node)
  }
  const out = String(doc)
  writeFileSync(specFile, out.endsWith('\n') ? out : out + '\n')
  return { kind, rawFile, specFile, entry, replaced, yaml: `${listKey}:\n  - key: ${opts.key}\n    generator: file\n    src: ${srcRel}\n    license: ${opts.license}` }
}

// ---------- 交付合同（brief）：给美术 / 音效师 ----------

export interface BriefOptions {
  /** 写出目录 */
  outDir: string
}

export interface BriefResult {
  outDir: string
  /** 每个资产一份 <key>.md + <key>.reference.png，另加 README.md 索引 */
  files: string[]
  /** 生成时的问题（预算 / 缺源文件 / 缺 license）—— 合同照样写出 */
  issues: string[]
}

const bullet = (lines: Array<string | false | undefined>): string => lines.filter(Boolean).map((x) => `- ${x}`).join('\n')

function imageBudgetText(s: ImageAssetSpec): string {
  const b = s.budget ?? {}
  const alphaMin = b.alphaMin ?? 0.1
  const alphaMax = b.alphaMax ?? 0.9
  const q = s.params?.quantize
  return bullet([
    alphaMin === 0 ? '铺满型：整张不透明（瓦片 / 背景）' : `透明底：透明像素占 ${Math.round(alphaMin * 100)}%–${Math.round(alphaMax * 100)}%（角色四周留白、不要白底）`,
    `颜色数 ≤ ${b.paletteMax ?? 32}${q !== undefined ? `（导入时会自动减到 ${q} 色）` : ''}`,
    (s.frames ?? 1) > 1 ? '相邻帧必须有差异（不要复制帧）' : undefined,
    s.keepFrames ? `前 ${s.keepFrames} 帧已锁定（keepFrames）：不许改动` : undefined,
    b.maxBytes ? `PNG ≤ ${b.maxBytes} B` : undefined,
  ])
}

function audioBudgetText(s: AudioAssetSpec, sampleRate: number): string {
  const b = { ...AUDIO_BUDGETS[s.role ?? (s.loop ? 'bgm' : 'sfx')], ...s.budget }
  const p = s.params as { trimDb?: number } | undefined
  return bullet([
    `时长 ${s.seconds} s（容差 ±${Math.round((b.secondsTol ?? 0.2) * 100)}%）；16 位单声道 WAV（规格采样率 ${sampleRate}，其它采样率导入时会重采样）`,
    `峰值 < ${b.peakMax}（不削波）；响度 rmsDb ${b.rmsDbMin} ~ ${b.rmsDbMax}`,
    `静音占比 < ${b.silenceMax}${p?.trimDb !== undefined ? `（导入时会掐掉 ${p.trimDb} dB 以下的静音）` : ''}`,
    b.loopSeamMax !== undefined ? `必须无缝循环：首尾样本跳变 < ${b.loopSeamMax}` : undefined,
    b.maxBytes ? `WAV ≤ ${b.maxBytes} B` : undefined,
  ])
}

/** 写出每个资产的交付合同：尺寸 / 帧序 / 预算 / 来源 / 参考图（当前版本放大），给美术 / 音效师照着做 */
export function writeAssetBrief(project: Project, opts: BriefOptions): BriefResult {
  const spec = forgeSpecOf(project)
  if (!spec) throw new Error(`no forge spec: add ${join(project.config.dataDir, 'forge.yaml')} (schema "forge" in content.ts)`)
  mkdirSync(opts.outDir, { recursive: true })
  const result = runForge(spec, { imageGens: project.forge?.images, audioGens: project.forge?.audio, loadFile: fileLoaderOf(project) })
  const files: string[] = []
  const rows: string[] = []
  const sourceText = (s: ImageAssetSpec | AudioAssetSpec, what: string): string =>
    s.generator === 'file' ? `外部文件 \`${s.params?.src}\`（${s.author ?? '作者未填'} · ${s.license ?? 'license 未填'}）` : `${what} \`${s.generator}\`（原型期的程序化占位）—— 人工交付后改为 file 来源`
  for (const s of spec.images) {
    const g = result.images.find((i) => i.key === s.key)
    const frames = s.frames ?? 1
    const file = join(opts.outDir, `${s.key}.md`)
    const ref = g?.review ? join(opts.outDir, `${s.key}.reference.png`) : null
    if (g?.review && ref) {
      writeFileSync(ref, encodePng(g.review))
      files.push(ref)
    }
    const labels = s.labels ?? []
    writeFileSync(
      file,
      [
        `# ${s.key} —— 交付合同（key \`${s.key}\`）`,
        '',
        `- 类型：图像${frames > 1 ? ` · 精灵表 ${frames} 帧横排（整图 ${s.w * frames}×${s.h}，单帧 ${s.w}×${s.h}）` : ` · ${s.w}×${s.h}`}`,
        `- 交付到：\`raw/${s.key}.png\`（登记：\`neg assets import raw/${s.key}.png --as ${s.key} --license "<作者 / 来源 / 许可>"\`）`,
        frames > 1 ? `- 帧序：${labels.length ? labels.map((l, i) => `${i} ${l}`).join(' · ') : `${frames} 帧从左到右（用 --labels idle,walk,… 标注）`}` : undefined,
        '- 要求：',
        imageBudgetText(s),
        `- 当前来源：${sourceText(s, '生成器')}`,
        ref ? `- 参考：\`${basename(ref)}\`（当前版本放大、带帧序号）—— 比例 / 锚点 / 帧序以它为准；风格可以整体替换` : '- 参考：暂无（源文件缺失或预算不过）',
        (g?.issues.length || result.issues.some((x) => x.startsWith(s.key + ': '))) ? `- ⚠ 当前版本的问题：${[...(g?.issues ?? []), ...result.issues.filter((x) => x.startsWith(s.key + ': '))].join('；')}` : undefined,
        '',
      ]
        .filter((x) => x !== undefined)
        .join('\n'),
    )
    files.push(file)
    rows.push(`| ${s.key} | 图像${frames > 1 ? ` ${frames} 帧` : ''} | ${s.w}×${s.h}${frames > 1 ? ` × ${frames}` : ''} | ${s.generator === 'file' ? '外部文件' : `生成器 ${s.generator}`} | ${s.license ?? '—'} | ${s.key}.md |`)
  }
  for (const s of spec.audio) {
    const g = result.audio.find((a) => a.key === s.key)
    const role = s.role ?? (s.loop ? 'bgm' : 'sfx')
    const file = join(opts.outDir, `${s.key}.md`)
    const ref = g?.review ? join(opts.outDir, `${s.key}.wave.png`) : null
    if (g?.review && ref) {
      writeFileSync(ref, encodePng(g.review))
      files.push(ref)
    }
    writeFileSync(
      file,
      [
        `# ${s.key} —— 交付合同（key \`${s.key}\`）`,
        '',
        `- 类型：音频 · ${role === 'bgm' ? 'BGM（循环）' : '音效'}`,
        `- 交付到：\`raw/${s.key}.wav\`（登记：\`neg assets import raw/${s.key}.wav --as ${s.key} --license "<作者 / 来源 / 许可>"\`）`,
        '- 要求：',
        audioBudgetText(s, spec.sampleRate ?? 22050),
        `- 当前来源：${sourceText(s, '配方')}`,
        ref ? `- 参考：\`${basename(ref)}\`（当前版本的波形 + 频谱）` : '- 参考：暂无',
        (g?.issues.length || result.issues.some((x) => x.startsWith(s.key + ': '))) ? `- ⚠ 当前版本的问题：${[...(g?.issues ?? []), ...result.issues.filter((x) => x.startsWith(s.key + ': '))].join('；')}` : undefined,
        '',
      ]
        .filter((x) => x !== undefined)
        .join('\n'),
    )
    files.push(file)
    rows.push(`| ${s.key} | 音频 | ${s.seconds} s | ${s.generator === 'file' ? '外部文件' : `配方 ${s.generator}`} | ${s.license ?? '—'} | ${s.key}.md |`)
  }
  const index = join(opts.outDir, 'README.md')
  writeFileSync(
    index,
    [
      `# ${project.demo?.id ?? project.name} —— 资产交付合同`,
      '',
      '游戏代码只认 key：把文件交付到 `raw/<key>.png|wav`，登记（`neg assets import`）后 `neg assets gen` 落盘到 `assets/`，代码零改动。',
      '每个 key 的尺寸 / 帧序 / 预算见各自的 md；参考图是当前版本（原型期的程序化占位）—— 比例 / 锚点 / 帧序以它为准，风格可以整体替换。',
      '外部文件资产必须声明 license（`--license`）；交付物同样要过探针 / 预算（`neg assets check` 会告诉你哪条不满足）。',
      '',
      '| key | 类型 | 尺寸 / 时长 | 来源 | license | 合同 |',
      '|---|---|---|---|---|---|',
      ...rows,
      '',
    ].join('\n'),
  )
  files.push(index)
  return { outDir: opts.outDir, files, issues: [...provenanceIssues(spec), ...result.issues] }
}
