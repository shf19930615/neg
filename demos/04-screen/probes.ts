import {
  SCREEN_MODES, canvasToDesign, computeScreen, contentRect, defineProbe, designToCanvas, safeAreaToDesign,
  type Probe, type ScreenFit, type ScreenMode, type Vec2, type World,
} from '@neg/engine'
import { currentFit, tuning } from './demo'

interface S {
  world: World
}

const setup = (world: World): S => ({ world })

/** 屏幕适配的数值验收 + 按键切模式 */
export const probes: Probe<S>[] = [
  defineProbe({
    id: 'modes_via_keys',
    ticks: 8,
    inputs: [
      { f: 1, type: 'key', button: 'b', phase: 'down' },
      { f: 2, type: 'key', button: 'b', phase: 'up' },
      { f: 3, type: 'key', button: 'x', phase: 'down' },
      { f: 4, type: 'key', button: 'x', phase: 'up' },
      { f: 5, type: 'key', button: 'y', phase: 'down' },
      { f: 6, type: 'key', button: 'y', phase: 'up' },
      { f: 7, type: 'key', button: 'right', phase: 'down' },
    ],
    setup,
    expect: (_s, t) => {
      const w = t.world
      t.eq(w.blackboard.get('fit'), { mode: 'contain', scale: 1.6, offsetX: 0, offsetY: 0, viewW: 400, viewH: 300 }, '初始 contain：640/400 = 1.6，无黑边')
      // b/x/y 依次切到 fitWidth/fitHeight/fixed，right 在 tick 6 按下：fixed → 循环回 contain
      t.eq((w.blackboard.get('fit') as { mode: string }).mode, 'contain', 'right 循环：fixed → contain')
      t.eq(SCREEN_MODES, ['contain', 'fitWidth', 'fitHeight', 'fixed'], 'SCREEN_MODES 顺序')
    },
  }),
  defineProbe({
    id: 'fit_numbers',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      const tt = tuning(w)
      const cases: Array<[ScreenMode, number, number, number, number]> = [
        ['contain', 1.6, 0, 400, 300],
        ['fitWidth', 1.6, 0, 400, 300],
        ['fitHeight', 1.6, 0, 400, 300],
        ['fixed', 1, 0, 640, 480],
      ]
      for (const [mode, scale, off, vw, vh] of cases) {
        const fit: ScreenFit = computeScreen(mode, tt.canvas.w, tt.canvas.h, tt.design.w, tt.design.h)
        t.eq([fit.scale, fit.offsetX, fit.offsetY, fit.viewW, fit.viewH], [scale, off, 0, vw, vh], `${mode} 数值`)
      }
      // 非等比画布：800×400 放 400×300 设计
      const c = computeScreen('contain', 800, 400, 400, 300)
      t.eq([Math.round(c.scale * 1000) / 1000, Math.round(c.offsetX * 1000) / 1000, c.offsetY], [1.333, 133.333, 0], 'contain 居中黑边')
      const fw = computeScreen('fitWidth', 800, 400, 400, 300)
      t.eq([fw.scale, fw.viewW, fw.viewH], [2, 400, 200], 'fitWidth：宽度铺满，高度露出 200')
      const fh = computeScreen('fitHeight', 800, 400, 400, 300)
      t.eq([Math.round(fh.scale * 1000) / 1000, Math.round(fh.viewW * 1000) / 1000, fh.viewH], [1.333, 600, 300], 'fitHeight：高度铺满，宽度露出 600')
      const fx = computeScreen('fixed', 800, 400, 400, 300)
      t.eq([fx.scale, fx.viewW, fx.viewH], [1, 800, 400], 'fixed：1:1，视图 = 画布')
      t.eq(currentFit(w).mode, 'contain', 'currentFit 读 blackboard')
    },
  }),
  defineProbe({
    id: 'coordinate_roundtrip_and_rects',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      const r = w.rng.stream('pts')
      for (const mode of SCREEN_MODES) {
        const fit = computeScreen(mode, 800, 400, 400, 300)
        for (let i = 0; i < 20; i++) {
          const x = r.range(-100, 900)
          const y = r.range(-100, 500)
          const d: Vec2 = canvasToDesign(fit, x, y)
          const back = designToCanvas(fit, d.x, d.y)
          t.near(back.x, x, 1e-9, `${mode} 往返 x#${i}`)
          t.near(back.y, y, 1e-9, `${mode} 往返 y#${i}`)
        }
      }
      const fit = computeScreen('contain', 640, 480, 400, 300)
      t.eq(contentRect(fit), { x: 0, y: 0, w: 640, h: 480 }, 'contentRect = 整个画布（无黑边）')
      t.eq(w.blackboard.get('content'), { x: 0, y: 0, w: 640, h: 480 }, 'HUD content')
      t.eq(w.blackboard.get('viewCenter'), [200, 150], '内容矩形中心换算回设计坐标 = (200,150)')
    },
  }),
  defineProbe({
    id: 'safe_area',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      const tt = tuning(w)
      const fit = computeScreen('contain', 640, 480, 400, 300)
      t.eq(safeAreaToDesign(fit, tt.safe), { x: 0, y: 0, w: 400, h: 20 }, '顶部 32px 安全区 → 设计坐标 20px')
      t.eq(w.blackboard.get('safeRect'), { x: 0, y: 0, w: 400, h: 20 }, 'HUD safeRect')
      t.eq(safeAreaToDesign(fit, null), { x: 0, y: 0, w: 400, h: 300 }, '无安全区 → 整个视图')
      t.eq(safeAreaToDesign(fit, { x: 0, y: 0, w: Number.NaN, h: 10 }), { x: 0, y: 0, w: 400, h: 300 }, '非法安全区 → 整个视图')
      t.eq(safeAreaToDesign(fit, { x: -100, y: -100, w: 1200, h: 1200 }), { x: 0, y: 0, w: 400, h: 300 }, '超出视图的安全区被钳位')
    },
  }),
]
