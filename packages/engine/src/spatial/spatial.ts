import type { EntityId } from '../world/types'
import type { Rect } from '../core/math'

/**
 * 空间哈希：每 tick 重建（动态体）；静态体用 StaticGrid 常驻。
 * 两者都是纯数据结构，确定性：cell 内按插入顺序，查询结果去重后按首次出现顺序。
 */

export class SpatialHash {
  private readonly cells = new Map<number, EntityId[]>()
  private readonly cellSize: number

  constructor(cellSize = 64) {
    this.cellSize = cellSize
  }

  get size(): number {
    return this.cellSize
  }

  clear(): void {
    this.cells.clear()
  }

  private key(cx: number, cy: number): number {
    return (cx & 0xffff) * 65536 + (cy & 0xffff)
  }

  private cellsOf(minX: number, minY: number, maxX: number, maxY: number): Array<[number, number]> {
    const cs = this.cellSize
    const out: Array<[number, number]> = []
    const x0 = Math.max(0, Math.min(65535, Math.floor(minX / cs)))
    const y0 = Math.max(0, Math.min(65535, Math.floor(minY / cs)))
    const x1 = Math.max(0, Math.min(65535, Math.floor(maxX / cs)))
    const y1 = Math.max(0, Math.min(65535, Math.floor(maxY / cs)))
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) out.push([cx, cy])
    return out
  }

  insert(id: EntityId, minX: number, minY: number, maxX: number, maxY: number): void {
    for (const [cx, cy] of this.cellsOf(minX, minY, maxX, maxY)) {
      const k = this.key(cx, cy)
      let list = this.cells.get(k)
      if (!list) this.cells.set(k, (list = []))
      list.push(id)
    }
  }

  /** 查询去重用的暂存 Set（每次 query 清空；不重入：调用方在遍历结果时再 query 是安全的，扫描已结束） */
  private readonly seen = new Set<EntityId>()

  /** 与矩形相交的 cell 里的全部实体（去重，首次出现顺序）。不分配：几百实体的邻居查询每 tick 上千次，
   * 曾每次 new Set + cellsOf 的元组数组 → GC 压力（T3 swarm-arena 会话：p99 帧时间 50 ms，靠降频绕过） */
  query(minX: number, minY: number, maxX: number, maxY: number, out: EntityId[] = []): EntityId[] {
    out.length = 0
    const seen = this.seen
    seen.clear()
    const cs = this.cellSize
    const x0 = Math.max(0, Math.min(65535, Math.floor(minX / cs)))
    const y0 = Math.max(0, Math.min(65535, Math.floor(minY / cs)))
    const x1 = Math.max(0, Math.min(65535, Math.floor(maxX / cs)))
    const y1 = Math.max(0, Math.min(65535, Math.floor(maxY / cs)))
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const list = this.cells.get(this.key(cx, cy))
        if (!list) continue
        for (let i = 0; i < list.length; i++) {
          const id = list[i]!
          if (!seen.has(id)) {
            seen.add(id)
            out.push(id)
          }
        }
      }
    }
    return out
  }

  queryCircle(x: number, y: number, r: number, out: EntityId[] = []): EntityId[] {
    return this.query(x - r, y - r, x + r, y + r, out)
  }

  get cellCount(): number {
    return this.cells.size
  }
}

/** 静态体常驻索引：add / remove / query（不每 tick 重建） */
export class StaticGrid {
  private readonly hash: SpatialHash
  private readonly entries = new Map<EntityId, [number, number, number, number]>()

  constructor(cellSize = 64) {
    this.hash = new SpatialHash(cellSize)
  }

  /** cell 尺寸 */
  get size(): number {
    return this.hash.size
  }

  add(id: EntityId, bounds: Rect): void {
    this.remove(id)
    this.entries.set(id, [bounds.x, bounds.y, bounds.x + bounds.w, bounds.y + bounds.h])
    this.hash.insert(id, bounds.x, bounds.y, bounds.x + bounds.w, bounds.y + bounds.h)
  }

  remove(id: EntityId): void {
    const b = this.entries.get(id)
    if (!b) return
    this.entries.delete(id)
    this.rebuild()
  }

  has(id: EntityId): boolean {
    return this.entries.has(id)
  }

  get count(): number {
    return this.entries.size
  }

  /** 清空（快照恢复后重建用） */
  clear(): void {
    this.entries.clear()
    this.hash.clear()
  }

  query(rect: Rect, out: EntityId[] = []): EntityId[] {
    return this.hash.query(rect.x, rect.y, rect.x + rect.w, rect.y + rect.h, out)
  }

  /** 从 entries 重建（删除后调用；静态体数量小，代价可接受） */
  rebuild(): void {
    this.hash.clear()
    for (const [id, b] of this.entries) this.hash.insert(id, b[0], b[1], b[2], b[3])
  }
}
