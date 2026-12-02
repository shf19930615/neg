/**
 * 只读内容数据表（tuning / entities / levels …）。key = data/ 下相对路径去扩展名。
 * 热重载整体替换（replace），系统每 tick 用 get 读，不要缓存跨 tick。
 */
export class DataStore {
  private map: Record<string, unknown>

  constructor(init: Record<string, unknown> = {}) {
    this.map = { ...init }
  }

  has(key: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.map, key)
  }

  keys(): string[] {
    return Object.keys(this.map).sort()
  }

  get<T = unknown>(key: string): T {
    if (!this.has(key)) throw new Error(`data "${key}" is not loaded; loaded: ${this.keys().join(', ') || '(none)'}`)
    return this.map[key] as T
  }

  replace(all: Record<string, unknown>): void {
    this.map = { ...all }
  }

  toJSON(): Record<string, unknown> {
    return { ...this.map }
  }
}
