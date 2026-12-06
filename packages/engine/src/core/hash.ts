/**
 * @neg/engine/core/hash —— 状态哈希与稳定序列化。
 * 确定性验证的基础：同 seed + 同输入 → world.hash() 逐 tick 一致。
 * 注意：跨运行时（Node ↔ Chromium）Math.sin/cos 可能差 1 ulp，哈希不保证互换。
 */

/**
 * 键排序、NaN/Infinity 保留、函数 → 'fn' 的确定性序列化。
 * -0 当作 0：哈希的域是"JSON 可往返的纯数据"（快照 / 存档都走 JSON，-0 过不去 → restore 后哈希会变）。
 * 曾区分 -0：`Math.round(-0.4)` 写进组件 → snapshot → restore → 哈希对不上，游戏只能到处写 `+ 0`（T3 climb-peak）。
 */
export function stableStringify(value: unknown): string {
  if (value === null) return 'null'
  const t = typeof value
  if (t === 'number') {
    const n = value as number
    if (Number.isNaN(n)) return 'NaN'
    if (n === Infinity) return 'Infinity'
    if (n === -Infinity) return '-Infinity'
    return n === 0 ? '0' : String(n) // -0 === 0
  }
  if (t === 'string') return JSON.stringify(value)
  if (t === 'boolean') return value ? 'true' : 'false'
  if (t === 'undefined') return 'undefined'
  if (t === 'function') return 'fn'
  if (typeof value === 'bigint') return `${value.toString()}n`
  if (Array.isArray(value)) {
    const arr = value as unknown[]
    return `[${arr.map((v) => stableStringify(v)).join(',')}]`
  }
  if (t === 'object') {
    const o = value as Record<string, unknown>
    const keys = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(',')}}`
  }
  return '?'
}

const _buf = new ArrayBuffer(8)
const _view = new DataView(_buf)
const _bytes = new Uint8Array(_buf)

function fnv1aBytes(h: number, bytes: Uint8Array): number {
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i] as number
    h = Math.imul(h, 0x01000193)
  }
  return h | 0
}

function utf8(s: string): Uint8Array {
  // 手写 UTF-8 编码：TextEncoder 在 lib.es2022 里不存在（它属于 DOM/Node 类型）
  const out: number[] = []
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i)
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const lo = s.charCodeAt(i + 1)
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (lo - 0xdc00)
        i++
      }
    }
    if (c < 0x80) out.push(c)
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63))
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
  }
  return Uint8Array.from(out)
}

/** 两个不同种子的 FNV-1a 拼成 16 位十六进制。 */
export function hashString64(s: string): string {
  const bytes = utf8(s)
  const a = (fnv1aBytes(0x811c9dc5 | 0, bytes) >>> 0).toString(16).padStart(8, '0')
  const b = (fnv1aBytes(0x9e3779b9 | 0, bytes) >>> 0).toString(16).padStart(8, '0')
  return a + b
}

/** 增量哈希器：数字按 IEEE754 字节喂入（eg 的 HashState 设计），字符串按 UTF-8。 */
export class HashState {
  private h1 = 0x811c9dc5 | 0
  private h2 = 0x9e3779b9 | 0

  /** 用一个分隔标记区分相邻字段，避免 "12"+"3" 与 "1"+"23" 碰撞。 */
  private sep(): void {
    this.h1 = Math.imul(this.h1 ^ 0x1f, 0x01000193)
    this.h2 = Math.imul(this.h2 ^ 0x2e, 0x01000193)
  }

  update(n: number): this {
    _view.setFloat64(0, n)
    this.h1 = fnv1aBytes(this.h1, _bytes)
    this.h2 = fnv1aBytes(this.h2, _bytes)
    this.sep()
    return this
  }

  updateString(s: string): this {
    const bytes = utf8(s)
    this.update(bytes.length)
    this.h1 = fnv1aBytes(this.h1, bytes)
    this.h2 = fnv1aBytes(this.h2, bytes)
    this.sep()
    return this
  }

  digest(): string {
    return (this.h1 >>> 0).toString(16).padStart(8, '0') + (this.h2 >>> 0).toString(16).padStart(8, '0')
  }
}
