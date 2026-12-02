/**
 * @neg/engine/core/layers —— 碰撞层掩码。层是位：layer(0)=1, layer(1)=2 …
 * 两个实体能碰撞 ⇔ (a.mask & b.layer) !== 0 且 (b.mask & a.layer) !== 0。
 */

export interface Layered {
  layer: number
  mask: number
}

export const ALL_LAYERS = 0xffffffff

export function layer(n: number): number {
  if (n < 0 || n > 31) throw new Error(`layer(): ${n} out of 0..31`)
  return 1 << n
}

export function masksMatch(a: Layered, b: Layered): boolean {
  return (a.mask & b.layer) !== 0 && (b.mask & a.layer) !== 0
}
