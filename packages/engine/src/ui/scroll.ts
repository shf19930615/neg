import { defineBuiltin } from '../world/component'

/**
 * 滚动容器（L0 部分）：一个带 UiBox + UiScroll 的 UiRect 实体就是视口；子项（UiRect.parent 指向它）沿主轴排下去，
 * 超出视口的部分由渲染层裁剪（layoutUi 写 uiClipRect），手指拖动由 dispatchUi 接管并发 ui:move，uiSystem 把 dy 变成 offset。
 * offset 进哈希 / 快照（纯数据）；contentH 由 layoutUi 按子项自动算，游戏不用维护。
 */

export interface UiScrollData {
  /** 内容总高（含上下内边距）—— layoutUi 每次布局写回 */
  contentH: number
  /** 已滚过的像素（0 = 顶部），永远在 [0, max(0, contentH − 视口高)] */
  offset: number
  /** 判定为拖动的位移（设计像素）：按下后移动超过它才算滚，否则抬起仍是点击 */
  threshold: number
}

export const UiScroll = defineBuiltin<UiScrollData>('UiScroll', (i) => ({ contentH: 0, offset: 0, threshold: 12, ...i }))

/** 钳进 [0, max(0, contentH − viewH)]；内容不比视口高时恒为 0 */
export function scrollClamp(offset: number, contentH: number, viewH: number): number {
  const max = Math.max(0, contentH - viewH)
  return Math.min(max, Math.max(0, offset))
}

/** 手指往下拖 dy（屏幕坐标，向下为正）→ 内容跟着往下 = offset 减少；返回新 offset */
export function scrollBy(scroll: UiScrollData, dy: number, viewH: number): number {
  scroll.offset = scrollClamp(scroll.offset - dy, scroll.contentH, viewH)
  return scroll.offset
}
