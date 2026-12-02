import { v2, type Rect, type Vec2 } from '../core/math'

/**
 * 屏幕适配：设计尺寸 ↔ 画布尺寸。四种模式 + 安全区换算。纯数学，平台层与表现层共用。
 */

export type ScreenMode = 'contain' | 'fitWidth' | 'fitHeight' | 'fixed'

export const SCREEN_MODES: readonly ScreenMode[] = ['contain', 'fitWidth', 'fitHeight', 'fixed']

export interface ScreenFit {
  mode: ScreenMode
  canvasW: number
  canvasH: number
  designW: number
  designH: number
  /** 画布像素 / 设计像素 */
  scale: number
  offsetX: number
  offsetY: number
  /** 设计坐标系下可见的区域大小（fitWidth/fitHeight 下不等于设计尺寸） */
  viewW: number
  viewH: number
}

export function computeScreen(mode: ScreenMode, canvasW: number, canvasH: number, designW: number, designH: number): ScreenFit {
  let scale = 1
  let offsetX = 0
  let offsetY = 0
  let viewW = designW
  let viewH = designH
  switch (mode) {
    case 'contain': {
      scale = Math.min(canvasW / designW, canvasH / designH)
      viewW = designW
      viewH = designH
      offsetX = (canvasW - designW * scale) / 2
      offsetY = (canvasH - designH * scale) / 2
      break
    }
    case 'fitWidth': {
      scale = canvasW / designW
      viewW = designW
      viewH = canvasH / scale
      offsetX = 0
      offsetY = 0
      break
    }
    case 'fitHeight': {
      scale = canvasH / designH
      viewH = designH
      viewW = canvasW / scale
      offsetX = 0
      offsetY = 0
      break
    }
    case 'fixed':
      scale = 1
      viewW = canvasW
      viewH = canvasH
      offsetX = 0
      offsetY = 0
      break
  }
  return { mode, canvasW, canvasH, designW, designH, scale, offsetX, offsetY, viewW, viewH }
}

/** 画布像素 → 设计坐标 */
export function canvasToDesign(fit: ScreenFit, x: number, y: number): Vec2 {
  return v2((x - fit.offsetX) / fit.scale, (y - fit.offsetY) / fit.scale)
}

/** 设计坐标 → 画布像素 */
export function designToCanvas(fit: ScreenFit, x: number, y: number): Vec2 {
  return v2(fit.offsetX + x * fit.scale, fit.offsetY + y * fit.scale)
}

/** 物理像素安全区 → 设计坐标（钳位到可见区域；无效输入 → 整个可见区域） */
export function safeAreaToDesign(fit: ScreenFit, safe: Rect | null): Rect {
  const full: Rect = { x: 0, y: 0, w: fit.viewW, h: fit.viewH }
  if (!safe || ![safe.x, safe.y, safe.w, safe.h].every(Number.isFinite) || safe.w <= 0 || safe.h <= 0) return full
  const a = canvasToDesign(fit, safe.x, safe.y)
  const b = canvasToDesign(fit, safe.x + safe.w, safe.y + safe.h)
  const x = Math.max(0, Math.min(fit.viewW, a.x))
  const y = Math.max(0, Math.min(fit.viewH, a.y))
  return { x, y, w: Math.max(0, Math.min(fit.viewW, b.x) - x), h: Math.max(0, Math.min(fit.viewH, b.y) - y) }
}

/** 信箱（letterbox）黑边矩形（画布像素），用于表现层画黑边 / 居中画布 */
export function contentRect(fit: ScreenFit): Rect {
  const tl = designToCanvas(fit, 0, 0)
  const br = designToCanvas(fit, fit.viewW, fit.viewH)
  return { x: tl.x, y: tl.y, w: br.x - tl.x, h: br.y - tl.y }
}
