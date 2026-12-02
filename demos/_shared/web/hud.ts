export type HudRow = [label: string, value: string | number | boolean | null]

const cache = new Map<string, string>()

/** HUD：只更新变化的字段（避免每帧重排）。 */
export function renderHud(el: HTMLElement, rows: HudRow[]): void {
  for (let i = 0; i < rows.length; i++) {
    const [label, value] = rows[i]!
    const id = `hud-${i}`
    let row = document.getElementById(id)
    if (!row) {
      row = document.createElement('div')
      row.className = 'hud-row'
      row.id = id
      row.innerHTML = `<span class="hud-label"></span><span class="hud-value"></span>`
      el.appendChild(row)
    }
    const text = typeof value === 'number' ? String(Math.round(value * 1000) / 1000) : value === null ? '-' : String(value)
    if (cache.get(id) !== text) {
      cache.set(id, text)
      ;(row.querySelector('.hud-label') as HTMLElement).textContent = label
      ;(row.querySelector('.hud-value') as HTMLElement).textContent = text
    }
  }
  while (el.children.length > rows.length) el.removeChild(el.lastElementChild!)
}
