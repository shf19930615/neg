import { describe, expect, it } from 'vitest'
import { isSimSource, simFrameOf } from '../../../tools/l0-trap.mjs'

/**
 * L0 运行时陷阱的纯函数部分（陷阱本身挂在 l0 测试工程上：demos/_shared、engine、core-api 的测试进程里它是开着的）。
 * 陷阱文件被 import 时会在本进程里安装包装（只装一次）—— 这里的用例只核对"调用栈归属"的判定与"包装不改变行为"。
 */

describe('L0 运行时陷阱：调用栈里哪一帧算"模拟层源码"', () => {
  it('isSimSource：engine / content 源码、demo 与游戏的逻辑文件算；web 入口 / 测试 / vite 配置 / 依赖不算', () => {
    expect([isSimSource('D:/x/packages/engine/src/core/rng.ts'), isSimSource('D:/x/packages/content/src/yaml.ts')]).toEqual([true, true])
    expect([isSimSource('D:/x/demos/03-input/demo.ts'), isSimSource('D:/x/demos/03-input/bots.ts'), isSimSource('D:/x/demos/_shared/kit.ts'), isSimSource('D:/x/demos/00-smoke/design/constraints.ts')]).toEqual([true, true, true, true])
    expect([isSimSource('D:/x/games/climb-peak/demo.ts'), isSimSource('D:/x/games/_shared/kit.ts'), isSimSource('D:\\x\\games\\climb-peak\\probes.ts')]).toEqual([true, true, true])
    expect([
      isSimSource('D:/x/demos/_shared/web/shell.ts'),
      isSimSource('D:/x/demos/00-smoke/web/main.ts'),
      isSimSource('D:/x/games/climb-peak/web/main.ts'),
      isSimSource('D:/x/demos/03-input/test/probes.test.ts'),
      isSimSource('D:/x/demos/_shared/coverage.test.ts'),
      isSimSource('D:/x/games/vite.config.ts'),
      isSimSource('D:/x/packages/platform/src/web.ts'),
      isSimSource('D:/x/packages/core-api/src/project.ts'),
      isSimSource('D:/x/node_modules/.pnpm/yaml@2/node_modules/yaml/dist/index.js'),
    ]).toEqual(new Array(9).fill(false))
  })

  it('simFrameOf：Windows 路径 / file URL / async 帧 / 逗号运算符间接调用都能定位到模拟层那一帧；全在依赖与测试里 → null', () => {
    const winStack = ['Error', '    at Object.now (D:\\x\\packages\\engine\\src\\world\\world.ts:416:26)', '    at run (D:\\x\\packages\\engine\\test\\world.test.ts:9:1)'].join('\n')
    expect(simFrameOf(winStack)).toBe('D:/x/packages/engine/src/world/world.ts')
    const urlStack = ['Error', '    at fn (file:///D:/x/demos/03-input/demo.ts:27:41)', '    at file:///D:/x/demos/_shared/web/hud.ts:12:3)'].join('\n')
    expect(simFrameOf(urlStack)).toBe('D:/x/demos/03-input/demo.ts')
    // 间接写法：(0, Date).now() 被 lint 拦，这里假设它被执行到 —— 栈里仍然是那一帧
    const indirect = ['Error', '    at Object.t (file:///D:/x/games/swarm-arena/demo.ts:55:20)', '    at Proxy.apply (D:\\x\\tools\\l0-trap.mjs:52:22)'].join('\n')
    expect(simFrameOf(indirect)).toBe('D:/x/games/swarm-arena/demo.ts')
    const libraryOnly = ['Error', '    at Object.now (D:\\x\\node_modules\\.pnpm\\vitest@3\\node_modules\\vitest\\dist\\runner.js:1:1)', '    at Timeout.<anonymous> (node:internal/timers:514:17)', '    at D:\\x\\packages\\tools\\test\\stress.test.ts:30:5'].join('\n')
    expect(simFrameOf(libraryOnly)).toBeNull()
    expect(simFrameOf('')).toBeNull()
  })

  it('simFrameOf：POSIX 路径（Linux CI）—— 模拟层那一帧能定位，测试文件 / 依赖 / node:internal 那一帧不算（曾只认 Windows 盘符路径：整行当路径，测试文件自己 new Date() 也被判成模拟层）', () => {
    const posixSim = ['Error', '    at Object.get (file:///home/runner/work/neg/neg/demos/03-input/demo.ts:27:41)', '    at /home/runner/work/neg/neg/demos/03-input/test/probes.test.ts:9:1'].join('\n')
    expect(simFrameOf(posixSim)).toBe('/home/runner/work/neg/neg/demos/03-input/demo.ts')
    const posixEngine = ['Error', '    at Date.now (/home/runner/work/neg/neg/packages/engine/src/world/world.ts:416:26)', '    at /home/runner/work/neg/neg/packages/engine/test/world.test.ts:9:1'].join('\n')
    expect(simFrameOf(posixEngine)).toBe('/home/runner/work/neg/neg/packages/engine/src/world/world.ts')
    const posixTestOnly = ['Error', '    at Object.<anonymous> (/home/runner/work/neg/neg/demos/_shared/coverage.test.ts:62:19)', '    at /home/runner/work/neg/neg/node_modules/.pnpm/vitest@3/node_modules/vitest/dist/runner.js:1:1', '    at async Promise.all (index 0)', '    at Timeout.<anonymous> (node:internal/timers:514:17)'].join('\n')
    expect(simFrameOf(posixTestOnly)).toBeNull()
  })

  it('陷阱包装不改变行为：Math.random 仍是 [0,1) 的数、Date.now 是整数、new Date() 仍是 Date 实例且 instanceof Date', () => {
    const r = globalThis.Math.random()
    expect(r).toBeGreaterThanOrEqual(0)
    expect(r).toBeLessThan(1)
    expect(Number.isInteger(globalThis.Date.now())).toBe(true)
    const d = new globalThis.Date()
    expect(d).toBeInstanceOf(globalThis.Date)
    expect(d.getTime()).toBeGreaterThan(1_600_000_000_000)
    expect(new globalThis.Date(0).getTime()).toBe(0)
    expect(new globalThis.Date(0).toISOString()).toBe('1970-01-01T00:00:00.000Z')
    expect(globalThis.Date.parse('1970-01-01T00:00:00.000Z')).toBe(0)
    expect([new globalThis.Date(2020, 0, 2).getDate(), new globalThis.Date(Date.UTC(2000, 0, 1)).getUTCFullYear(), new Date(2020, 0, 2).getDate()]).toEqual([2, 2000, 2])
  })
})
