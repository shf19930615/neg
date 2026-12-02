/** "API 覆盖"面板：数据来自 neg coverage --write 生成的 api.json —— 与 CLI / vitest 闸门是同一份数据。 */
export interface ApiExport {
  module: string
  name: string
  kind: string
  coveredIn: string[]
  ignored: boolean
}

export interface ApiInfo {
  demo: string
  modules: string[]
  total: number
  covered: number
  exports: ApiExport[]
}

export function renderApiPanel(el: HTMLElement | null, api: ApiInfo): void {
  if (!el) return
  const byModule = new Map<string, ApiExport[]>()
  for (const e of api.exports) byModule.set(e.module, [...(byModule.get(e.module) ?? []), e])
  const pct = api.total === 0 ? 100 : Math.round((api.covered / api.total) * 100)
  el.innerHTML = `
    <details class="api-panel">
      <summary>API 覆盖 ${api.covered}/${api.total}（${pct}%）</summary>
      <div class="api-meta">${api.demo} → ${api.modules.join(', ')}</div>
      ${[...byModule.entries()]
        .map(
          ([m, list]) => `<div class="api-module"><div class="api-module-name">${m}</div>${list
            .map((e) => `<div class="api-row ${e.coveredIn.length > 0 ? 'ok' : e.ignored ? 'ignored' : 'miss'}"><span>${e.coveredIn.length > 0 ? '✓' : e.ignored ? '~' : '✗'}</span><code>${e.name}</code><span class="api-kind">${e.kind}</span><span class="api-files">${e.coveredIn.map((f) => f.split('/').pop()).join(', ')}</span></div>`)
            .join('')}</div>`,
        )
        .join('')}
    </details>`
}
