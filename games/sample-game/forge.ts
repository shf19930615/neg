import { createPixels, makeSheet, setPixel, type ImageGen } from '@neg/engine'

/**
 * 自定义生成器（人做资源接入后改成 generator: file + raw/ 源文件；游戏代码只认 key）。
 * player：16×16 的两帧小人（眨眼），只能经 rng 取随机 → 同 seed 同像素。
 */
const playerFrames: ImageGen = ({ spec }) =>
  makeSheet(
    [0, 1].map((f) => {
      const buf = createPixels(spec.w, spec.h)
      const c = (x: number, y: number, color: number) => setPixel(buf, x, y, color)
      for (let y = 2; y < 8; y++) for (let x = 4; x < 12; x++) c(x, y, 0xfcd9a8) // 头
      for (let y = 8; y < 15; y++) for (let x = 3; x < 13; x++) c(x, y, 0x2563eb) // 身体
      const eye = (x: number) => (f === 0 ? c(x, 5, 0x1f2937) : c(x, 5, 0xfcd9a8)) // 第 2 帧眨眼
      eye(6)
      eye(9)
      return buf
    }),
  )

export const generators: Record<string, ImageGen> = { player: playerFrames }
