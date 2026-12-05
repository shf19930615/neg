import { runProbeTwice, type ComponentDefBase, type Probe, type ProbeTwiceResult } from '@neg/engine'
import type { DemoDef } from '@neg/core-api'

/**
 * 页面验收指南：看页面的人要知道（1）应该看到什么（2）怎么试（3）功能是否正常。
 * - 应看到 / 试一试 来自 demo.guide（纯文本，人对照）
 * - 功能验收 = demo.probes 在浏览器里原样跑（runProbeTwice 是 L0，与 neg probe 同一份代码）：每个 probe 两次哈希一致 + 逐条断言
 */

export interface GuideDef {
  /** 画面上应该看到什么（人对照） */
  shouldSee: string[]
  /** 手动测试步骤：做什么 → 应发生什么 */
  try: Array<{ do: string; expect: string }>
  notes?: string
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export function renderGuide(host: HTMLElement | null, demo: DemoDef, opts: { data: Record<string, unknown>; components: readonly ComponentDefBase[] }): HTMLElement | null {
  const guide = demo.guide
  const probes = demo.probes ?? []
  if (!guide && probes.length === 0) return null
  let el = host
  if (!el) {
    el = document.createElement('div')
    el.id = 'guide'
    el.className = 'guide'
    const aside = document.querySelector('aside')
    const hud = document.getElementById('hud')
    if (aside && hud) aside.insertBefore(el, hud)
    else aside?.appendChild(el)
  }
  const checked = readChecked(demo.id)
  el.innerHTML = `
    ${guide ? renderGuideText(demo.id, guide, checked) : ''}
    ${probes.length > 0 ? renderProbeRunner(probes) : ''}
  `
  if (guide) {
    el.querySelectorAll<HTMLInputElement>('input[data-see]').forEach((cb) =>
      cb.addEventListener('change', () => {
        const set = new Set(readChecked(demo.id))
        if (cb.checked) set.add(cb.dataset['see']!)
        else set.delete(cb.dataset['see']!)
        writeChecked(demo.id, [...set])
      }),
    )
  }
  if (probes.length > 0) {
    const button = el.querySelector<HTMLButtonElement>('button.guide-run')!
    button.addEventListener('click', () => void runAll(el!, demo, probes as Probe<unknown>[], opts, button))
  }
  return el
}

function renderGuideText(id: string, guide: GuideDef, checked: Set<string>): string {
  return `
    <div class="guide-title">验收指南 <span class="guide-id">${esc(id)}</span></div>
    <div class="guide-sub">应看到</div>
    <ul class="guide-see">
      ${guide.shouldSee.map((s, i) => `<li class="${checked.has(String(i)) ? 'done' : ''}"><label><input type="checkbox" data-see="${i}" ${checked.has(String(i)) ? 'checked' : ''}/><span>${esc(s)}</span></label></li>`).join('')}
    </ul>
    <div class="guide-sub">试一试</div>
    <ol class="guide-try">
      ${guide.try.map((t) => `<li><b>${esc(t.do)}</b><span class="arrow">→</span>${esc(t.expect)}</li>`).join('')}
    </ol>
    ${guide.notes ? `<div class="guide-notes">${esc(guide.notes)}</div>` : ''}
  `
}

function renderProbeRunner(probes: Probe<unknown>[]): string {
  return `
    <div class="guide-sub">功能验收 <span class="guide-hint">（与 neg probe 同一份代码，在页面里跑；每个跑两遍比对哈希）</span></div>
    <button class="guide-run" type="button">▶ 运行 ${probes.length} 个 probe</button>
    <span class="guide-summary">尚未运行</span>
    <div class="guide-probes">
      ${probes.map((p) => `<div class="probe-row pending" data-probe="${esc(p.id)}"><span class="mark">○</span><code>${esc(p.id)}</code><span class="meta">${p.ticks} tick</span>${p.description ? `<div class="probe-desc">${esc(p.description)}</div>` : ''}<div class="probe-detail"></div></div>`).join('')}
    </div>
  `
}

async function runAll(el: HTMLElement, demo: DemoDef, probes: Probe<unknown>[], opts: { data: Record<string, unknown>; components: readonly ComponentDefBase[] }, button: HTMLButtonElement): Promise<void> {
  button.disabled = true
  const summary = el.querySelector<HTMLElement>('.guide-summary')!
  let pass = 0
  const failures: string[] = []
  for (const p of probes) {
    const row = el.querySelector<HTMLElement>(`[data-probe="${cssEscape(p.id)}"]`)
    const mark = row?.querySelector<HTMLElement>('.mark')
    const detail = row?.querySelector<HTMLElement>('.probe-detail')
    if (row) row.className = 'probe-row running'
    if (mark) mark.textContent = '…'
    await new Promise((r) => setTimeout(r, 0)) // 让 UI 先画出"运行中"
    let text = ''
    let ok = false
    try {
      const r = runProbeTwice(p, { scene: demo.scene, data: opts.data, components: opts.components, viewSize: demo.viewSize })
      ok = r.a.ok && r.b.ok && r.deterministic
      text = renderResult(r)
    } catch (e) {
      text = `<div class="probe-assert fail">✗ 异常：${esc(e instanceof Error ? e.message : String(e))}</div>`
    }
    if (ok) pass++
    else failures.push(p.id)
    if (row) row.className = `probe-row ${ok ? 'ok' : 'fail'}`
    if (mark) mark.textContent = ok ? '✓' : '✗'
    if (detail) detail.innerHTML = text
    summary.textContent = `${pass}/${probes.length} 通过`
    summary.className = `guide-summary ${failures.length === 0 ? 'ok' : 'fail'}`
  }
  summary.textContent = `${pass}/${probes.length} 通过${failures.length ? `（失败：${failures.join(', ')}）` : ''}`
  button.disabled = false
}

function renderResult(r: ProbeTwiceResult): string {
  const a = r.a
  const lines: string[] = []
  if (!r.deterministic) lines.push(`<div class="probe-assert fail">✗ 两次运行哈希不一致（a ${a.hash} / b ${r.b.hash}）</div>`)
  for (const e of a.errors) lines.push(`<div class="probe-assert fail">✗ error: ${esc(e)}</div>`)
  const bad = a.assertions.filter((x) => !x.ok)
  for (const x of bad) lines.push(`<div class="probe-assert fail">✗ ${esc(x.label)}${x.detail ? ` — ${esc(x.detail)}` : ''}</div>`)
  lines.push(`<div class="probe-assert info">${a.assertions.length} 条断言，${a.assertions.length - bad.length} 通过 · hash ${a.hash}${a.stoppedEarly ? ' · 提前停止' : ''}</div>`)
  return lines.join('')
}

function cssEscape(s: string): string {
  return (window as unknown as { CSS?: { escape(v: string): string } }).CSS?.escape(s) ?? s.replace(/[^a-zA-Z0-9_-]/g, '\\$&')
}

function readChecked(id: string): Set<string> {
  try {
    const raw = localStorage.getItem(`neg:guide:${id}`)
    return new Set(raw ? (JSON.parse(raw) as string[]) : [])
  } catch {
    return new Set()
  }
}

function writeChecked(id: string, indices: string[]): void {
  try {
    localStorage.setItem(`neg:guide:${id}`, JSON.stringify(indices))
  } catch {
    /* 隐私模式：忽略 */
  }
}
