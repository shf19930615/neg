#!/usr/bin/env node
// 分层约束反证：故意注入违规代码，断言每一类都"失败得正确"。
// - tsconfig 层：用 TypeScript 编译器 API 在内存里放一个虚拟探针文件（不往源码树写东西），只看探针文件的 diagnostics
// - eslint 层：ESLint.lintText 对字符串断言规则触发
// 一个"必须通过"的用例（如 tsconfig 挡不住 Math.random）用来诚实记录两层各自的边界。
import ts from 'typescript'
import { ESLint } from 'eslint'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const norm = (p) => resolve(p).toLowerCase()
const results = []

function record(name, ok, why, detail = '') {
  results.push({ name, ok, why, detail })
  const mark = ok ? '\x1b[32m✓\x1b[0m' : '\x1b[31m✗\x1b[0m'
  console.log(`  ${mark} ${name}`)
  console.log(`      ${why}`)
  if (!ok && detail) console.log(`      ${detail.split('\n').slice(0, 3).join('\n      ')}`)
}

// ── tsconfig 反证 ─────────────────────────────────────────────────────────────
const tsCache = new Map()
function loadTsconfig(rel) {
  if (tsCache.has(rel)) return tsCache.get(rel)
  const file = join(ROOT, rel)
  if (!existsSync(file)) throw new Error(`tsconfig not found: ${rel}`)
  const cfg = ts.readConfigFile(file, ts.sys.readFile)
  const parsed = ts.parseJsonConfigFileContent(cfg.config ?? {}, ts.sys, dirname(file))
  const out = { options: { ...parsed.options, noEmit: true }, fileNames: parsed.fileNames, dir: dirname(file) }
  tsCache.set(rel, out)
  return out
}

function makeHost(options, dir) {
  const host = ts.createCompilerHost(options)
  // 与 `tsc -p <dir>/tsconfig.json` 一致：类型引用（types: ["vite/client"]）从 tsconfig 所在目录解析
  host.getCurrentDirectory = () => dir
  return host
}

function tsCheck(name, tsconfigRel, probeRel, code, expect) {
  const { options, fileNames, dir } = loadTsconfig(tsconfigRel)
  const probePath = join(dir, probeRel)
  const host = makeHost(options, dir)
  const origGet = host.getSourceFile.bind(host)
  const origExists = host.fileExists.bind(host)
  const origRead = host.readFile.bind(host)
  host.getSourceFile = (fileName, lang, ...rest) =>
    norm(fileName) === norm(probePath) ? ts.createSourceFile(fileName, code, lang, true) : origGet(fileName, lang, ...rest)
  host.fileExists = (fileName) => norm(fileName) === norm(probePath) || origExists(fileName)
  host.readFile = (fileName) => (norm(fileName) === norm(probePath) ? code : origRead(fileName))
  const program = ts.createProgram({ rootNames: [...fileNames, probePath], options, host })
  const diags = ts.getPreEmitDiagnostics(program).filter((d) => d.file && norm(d.file.fileName) === norm(probePath))
  const text = diags.map((d) => `TS${d.code}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`).join('\n')
  const codeHit = expect.codes ? diags.some((d) => expect.codes.includes(d.code)) : true
  const hintHit = expect.hints ? expect.hints.some((h) => text.includes(h)) : true
  const ok = expect.mustFail ? diags.length > 0 && (codeHit || hintHit) : diags.length === 0
  record(name, ok, expect.why, expect.mustFail ? text : `unexpected diagnostics:\n${text}`)
}

// ── eslint 反证 ───────────────────────────────────────────────────────────────
let eslint
async function lintCheck(name, filePathRel, code, ruleId, mustFail = true, why = '') {
  const filePath = join(ROOT, filePathRel)
  const [res] = await eslint.lintText(code, { filePath })
  const hits = res.messages.filter((m) => m.ruleId === ruleId)
  const ok = mustFail ? hits.length > 0 : res.messages.length === 0
  record(name, ok, why || (mustFail ? `${ruleId} 应触发` : '不应触发任何规则'), hits.map((h) => `${h.ruleId}: ${h.message}`).join('\n') || res.messages.map((m) => `${m.ruleId}: ${m.message}`).join('\n'))
}

const ENGINE = 'packages/engine/tsconfig.json'
const DEMOS_L0 = 'demos/tsconfig.json'
const DEMOS_WEB = 'demos/tsconfig.web.json'
const GAMES_L0 = 'games/tsconfig.json'
const GAMES_WEB = 'games/tsconfig.web.json'
const ENGINE_TEST = 'packages/engine/tsconfig.test.json'
const SHELL = 'packages/shell/tsconfig.json'
const CORE_PROBE = 'src/__layer_probe__.ts'
const DEMO_PROBE = '00-smoke/__layer_probe__.ts'
const DEMO_WEB_PROBE = '00-smoke/web/__layer_probe__.ts'
const NAME = ['TS2304', 'TS2584', 'TS2591', 'TS2580', 'TS2583', 'TS2307']

async function main() {
  eslint = new ESLint({ cwd: ROOT })
  let failed = 0

  console.log('\n[tsconfig] 类型系统强制：L0 的 lib/types 让平台 API 成为"不存在的名字"')

  // 基线：真实项目本身必须 0 错误，否则反证没有意义
  for (const rel of [ENGINE, ENGINE_TEST, SHELL, DEMOS_L0, DEMOS_WEB, GAMES_L0, GAMES_WEB]) {
    const { options, fileNames, dir } = loadTsconfig(rel)
    const program = ts.createProgram({ rootNames: fileNames, options, host: makeHost(options, dir) })
    const n = ts.getPreEmitDiagnostics(program).length
    const detail = n > 0 ? ts.formatDiagnostics(ts.getPreEmitDiagnostics(program).slice(0, 3), { getCanonicalFileName: (f) => f, getCurrentDirectory: () => ROOT, getNewLine: () => '\n' }) : `${fileNames.length} 个文件`
    record(`基线 ${rel} 无错误`, n === 0, `${fileNames.length} 个文件`, detail)
    if (n > 0) failed++
  }

  tsCheck('engine 引用 document', ENGINE, CORE_PROBE, 'export const bad = document.title;', { mustFail: true, codes: NAME, hints: ['Cannot find name'], why: 'lib 无 dom' })
  tsCheck('engine 引用 window', ENGINE, CORE_PROBE, 'export const bad = window.innerWidth;', { mustFail: true, codes: NAME, hints: ['Cannot find name'], why: 'lib 无 dom' })
  tsCheck('engine 引用 fetch', ENGINE, CORE_PROBE, 'export const bad = fetch("/x");', { mustFail: true, codes: NAME, hints: ['Cannot find name'], why: 'lib 无 dom' })
  tsCheck('engine 引用 console', ENGINE, CORE_PROBE, 'console.log("hi");', { mustFail: true, codes: NAME, hints: ['Cannot find name'], why: 'console 在 lib.dom 里 → L0 必须经事件总线 / 工具层输出' })
  tsCheck('engine 引用 performance', ENGINE, CORE_PROBE, 'export const t = performance.now();', { mustFail: true, codes: NAME, hints: ['Cannot find name'], why: 'types: [] 且 lib 无 dom' })
  tsCheck('engine 引用 process', ENGINE, CORE_PROBE, 'export const bad = process.env;', { mustFail: true, codes: NAME, hints: ['Cannot find name'], why: 'types: []' })
  tsCheck('engine 引用 setTimeout', ENGINE, CORE_PROBE, 'setTimeout(() => {}, 0);', { mustFail: true, codes: NAME, hints: ['Cannot find name'], why: 'types: []；定时器破坏确定性' })
  tsCheck('engine 引用 Buffer', ENGINE, CORE_PROBE, 'export const bad = Buffer.from("x");', { mustFail: true, codes: NAME, hints: ['Cannot find name'], why: 'types: []' })
  tsCheck('engine import node:fs', ENGINE, CORE_PROBE, "import { readFileSync } from 'node:fs';\nexport const f = readFileSync;", { mustFail: true, codes: ['TS2307'], hints: ['Cannot find module'], why: 'engine 零依赖，node 模块不可解析' })
  tsCheck('engine import @neg/platform（层级倒置）', ENGINE, CORE_PROBE, "export * from '@neg/platform';", { mustFail: true, codes: ['TS2307'], hints: ['Cannot find module'], why: 'platform 不是 engine 的依赖' })
  tsCheck('engine 相对路径绕过到 platform', ENGINE, CORE_PROBE, "export * from '../../platform/src/index';", { mustFail: true, codes: ['TS6059', ...NAME], hints: ['rootDir', 'Cannot find name'], why: 'rootDir 之外 + platform 源码需要 DOM 类型' })
  tsCheck('engine 引用 Math.random（tsconfig 放行）', ENGINE, CORE_PROBE, 'export const r = Math.random();', { mustFail: false, why: 'Math.random 在 lib.es5 里 —— tsconfig 挡不住，由下方 eslint 用例拦截' })
  tsCheck('engine 测试工程可用 process（应通过）', ENGINE_TEST, 'test/__probe__.test.ts', 'export const p = process.platform;', { mustFail: false, why: '测试允许 Node —— 所以测试不能与 src 同在一个 tsconfig 里，否则 @types/node 会泄漏进 L0（本用例就是那条泄漏的反面）' })
  tsCheck('demo L0 引用 document', DEMOS_L0, DEMO_PROBE, 'export const bad = document.title;', { mustFail: true, codes: NAME, hints: ['Cannot find name'], why: 'demo 逻辑层也是 L0（tsconfig.json 无 dom）' })
  tsCheck('demo L0 import @neg/platform 值（tsconfig 放行）', DEMOS_L0, DEMO_PROBE, "import { startGame } from '@neg/platform';\nexport const s = startGame;", { mustFail: false, why: '类型层允许（demos 依赖 platform）；由 eslint 禁止值导入' })
  tsCheck('demo web 引用 document（应通过）', DEMOS_WEB, DEMO_WEB_PROBE, 'export const ok = document.title;', { mustFail: false, why: 'web 入口有 DOM lib —— 只有这里能碰 DOM' })
  tsCheck('game L0 引用 document', GAMES_L0, DEMO_PROBE, 'export const bad = document.title;', { mustFail: true, codes: NAME, hints: ['Cannot find name'], why: '游戏逻辑层也是 L0（games/tsconfig.json 无 dom）' })
  tsCheck('game L0 import @neg/render-pixi 值（tsconfig 放行）', GAMES_L0, DEMO_PROBE, "import { PixiRenderer } from '@neg/render-pixi';\nexport const r = PixiRenderer;", { mustFail: false, why: '类型层允许；由 eslint 禁止值导入' })
  tsCheck('game web 引用 document（应通过）', GAMES_WEB, DEMO_WEB_PROBE, 'export const ok = document.title;', { mustFail: false, why: '游戏 web 入口有 DOM lib' })
  // 诚实边界：类型层只认"名字存不存在"，下面这些间接写法它一律放行 —— 交给 eslint（间接写法用例）与运行时陷阱（tools/l0-trap.mjs）
  tsCheck('engine globalThis.Math.random（tsconfig 放行）', ENGINE, CORE_PROBE, 'export const r = globalThis.Math.random();', { mustFail: false, why: 'globalThis 在 lib.es2020 里 → 类型层放行；由 eslint 与运行时陷阱拦截' })
  tsCheck('engine new Date().getTime（tsconfig 放行）', ENGINE, CORE_PROBE, 'export const t = new Date().getTime();', { mustFail: false, why: 'Date 在 lib.es5 里 → 类型层放行；由 eslint 与运行时陷阱拦截' })
  tsCheck('engine async / Promise（tsconfig 放行）', ENGINE, CORE_PROBE, 'export const f = async (): Promise<number> => 1;', { mustFail: false, why: 'Promise 在 lib.es2015 里 → 类型层放行；由 eslint 拦截' })
  tsCheck('demo L0 import @neg/core-api 值（tsconfig 放行）', DEMOS_L0, DEMO_PROBE, "import { simulate } from '@neg/core-api';\nexport const s = simulate;", { mustFail: false, why: '类型层允许（demos 依赖 core-api）；由 eslint 禁止值导入' })

  console.log('\n[eslint] 规则强制：tsconfig 挡不住的非确定性来源与值导入')
  await lintCheck('engine Math.random', 'packages/engine/src/x.ts', 'export const r = Math.random();', 'no-restricted-properties', true, '破坏确定性')
  await lintCheck('engine Date.now', 'packages/engine/src/x.ts', 'export const t = Date.now();', 'no-restricted-properties', true, '破坏确定性')
  await lintCheck('engine performance.now', 'packages/engine/src/x.ts', 'export const t = performance.now();', 'no-restricted-properties', true, '破坏确定性')
  await lintCheck('engine document', 'packages/engine/src/x.ts', 'export const d = document;', 'no-restricted-globals', true, 'L0 禁 DOM')
  await lintCheck('engine setTimeout', 'packages/engine/src/x.ts', 'setTimeout(() => {}, 0);', 'no-restricted-globals', true, 'L0 禁定时器')
  await lintCheck('engine import @neg/platform', 'packages/engine/src/x.ts', "import type { Platform } from '@neg/platform';\nexport const p: Platform | null = null;", 'no-restricted-imports', true, 'engine 不能依赖任何 @neg/*（连类型也不行）')
  await lintCheck('engine import pixi.js', 'packages/engine/src/x.ts', "import { Sprite } from 'pixi.js';\nexport const s = Sprite;", 'no-restricted-imports', true, 'engine 零依赖')
  await lintCheck('core-api Math.random', 'packages/core-api/src/x.ts', 'export const r = Math.random();', 'no-restricted-properties', true, '逻辑层同样禁非确定性')
  await lintCheck('core-api window', 'packages/core-api/src/x.ts', 'export const w = window;', 'no-restricted-globals', true, '逻辑层禁 DOM')
  await lintCheck('core-api import @neg/platform 值', 'packages/core-api/src/x.ts', "import { startGame } from '@neg/platform';\nexport const s = startGame;", 'no-restricted-imports', true, 'L4 逻辑层不能依赖表现/平台')
  await lintCheck('core-api import type @neg/platform（应通过）', 'packages/core-api/src/x.ts', "import type { Platform } from '@neg/platform';\nexport const p: Platform | null = null;", 'no-restricted-imports', false, '类型导入编译后消失，允许')
  await lintCheck('core-api import node:fs（应通过）', 'packages/core-api/src/x.ts', "import { readFileSync } from 'node:fs';\nexport const f = readFileSync;", 'no-restricted-imports', false, '逻辑层允许 Node')
  await lintCheck('content Math.random', 'packages/content/src/x.ts', 'export const r = Math.random();', 'no-restricted-properties', true, '内容层禁非确定性')
  await lintCheck('demo L0 Math.random', 'demos/01-x/demo.ts', 'export const r = Math.random();', 'no-restricted-properties', true, 'demo 逻辑层也是 L0')
  await lintCheck('demo L0 document', 'demos/01-x/demo.ts', 'export const d = document;', 'no-restricted-globals', true, 'demo 逻辑层禁 DOM')
  await lintCheck('demo L0 import @neg/render-pixi 值', 'demos/01-x/view.ts', "import { PixiRenderer } from '@neg/render-pixi';\nexport const r = PixiRenderer;", 'no-restricted-imports', true, 'demo 逻辑层不能拖进 GL')
  await lintCheck('demo L0 import type @neg/render-pixi（应通过）', 'demos/01-x/view.ts', "import type { VisualRegistry } from '@neg/render-pixi';\nexport const v: VisualRegistry = {};", 'no-restricted-imports', false, '类型导入允许')
  await lintCheck('game L0 Math.random', 'games/01-x/demo.ts', 'export const r = Math.random();', 'no-restricted-properties', true, '游戏逻辑层也是 L0')
  await lintCheck('game L0 document', 'games/01-x/demo.ts', 'export const d = document;', 'no-restricted-globals', true, '游戏逻辑层禁 DOM')
  await lintCheck('game L0 import @neg/render-pixi 值', 'games/01-x/view.ts', "import { PixiRenderer } from '@neg/render-pixi';\nexport const r = PixiRenderer;", 'no-restricted-imports', true, '游戏逻辑层不能拖进 GL')
  await lintCheck('game L0 import type @neg/render-pixi（应通过）', 'games/01-x/view.ts', "import type { VisualRegistry } from '@neg/render-pixi';\nexport const v: VisualRegistry = {};", 'no-restricted-imports', false, '类型导入允许')
  await lintCheck('game web document（应通过）', 'games/01-x/web/main.ts', 'export const d = document;', 'no-restricted-globals', false, '游戏 web 入口允许 DOM')
  await lintCheck('game web Math.random', 'games/01-x/web/main.ts', 'export const r = Math.random();', 'no-restricted-properties', true, '表现层仍禁非确定性')
  await lintCheck('demo web document（应通过）', 'demos/01-x/web/main.ts', 'export const d = document;', 'no-restricted-globals', false, 'web 入口允许 DOM')
  await lintCheck('demo web Math.random', 'demos/01-x/web/main.ts', 'export const r = Math.random();', 'no-restricted-properties', true, '表现层仍禁非确定性（要破例须显式 disable 并写理由）')
  await lintCheck('render-pixi window（应通过）', 'packages/render-pixi/src/x.ts', 'export const w = window;', 'no-restricted-globals', false, '表现层允许 DOM')
  await lintCheck('render-pixi Math.random', 'packages/render-pixi/src/x.ts', 'export const r = Math.random();', 'no-restricted-properties', true, '表现层仍禁非确定性')
  await lintCheck('platform Math.random', 'packages/platform/src/x.ts', 'export const r = Math.random();', 'no-restricted-properties', true, '平台层仍禁非确定性（帧时间来自 rAF 回调参数）')
  await lintCheck('shell document（应通过）', 'packages/shell/src/x.ts', 'export const d = document;', 'no-restricted-globals', false, '浏览器壳允许 DOM（canvas / HUD / 面板）')
  await lintCheck('shell Math.random', 'packages/shell/src/x.ts', 'export const r = Math.random();', 'no-restricted-properties', true, '浏览器壳仍禁非确定性（壳的装饰效果也只能由 tick 驱动）')
  await lintCheck('tools Math.random（应通过）', 'packages/tools/src/x.ts', 'export const r = Math.random();', 'no-restricted-properties', false, '工具层不设限')
  await lintCheck('engine test Math.random（应通过）', 'packages/engine/test/x.test.ts', 'export const r = Math.random();', 'no-restricted-properties', false, '测试不设限')

  console.log('\n[eslint] 间接写法：上面那些规则只认字面拼写，外部评审用这些写法穿过了 eslint 与 tsc')
  const INDIRECT_WHY = '与被禁的字面写法是同一种东西：墙钟 / 非种子随机 / 不由 tick 决定的异步 / 动态代码'
  await lintCheck('engine globalThis.Math.random', 'packages/engine/src/x.ts', 'export const r = globalThis.Math.random();', 'no-restricted-globals', true, `globalThis 是访问被禁全局的后门：${INDIRECT_WHY}`)
  await lintCheck('engine const M = Math; M.random()', 'packages/engine/src/x.ts', 'const M = Math;\nexport const r = M.random();', 'no-restricted-syntax', true, `别名之后再调用：${INDIRECT_WHY}`)
  await lintCheck('engine new Date().getTime()', 'packages/engine/src/x.ts', 'export const t = new Date().getTime();', 'no-restricted-syntax', true, `Date 对象也是系统时钟：${INDIRECT_WHY}`)
  await lintCheck('engine (void 0, Date).now()', 'packages/engine/src/x.ts', 'export const t = (void 0, Date).now();', 'no-restricted-syntax', true, `逗号运算符绕开 object 字面匹配：${INDIRECT_WHY}`)
  await lintCheck('engine eval', 'packages/engine/src/x.ts', "export const v = eval('1 + 1');", 'no-eval', true, `动态代码：${INDIRECT_WHY}`)
  await lintCheck('engine Function 构造', 'packages/engine/src/x.ts', "export const v = Function('return 1')();", 'no-new-func', true, `动态代码：${INDIRECT_WHY}`)
  await lintCheck('engine setTimeout(字符串)', 'packages/engine/src/x.ts', "setTimeout('1 + 1', 0);", 'no-restricted-globals', true, `定时器本身在 L0 就是被禁的全局（no-implied-eval 在 ES module 作用域里不报告 —— 反证跑出来的，不靠它）`)
  await lintCheck('engine async 函数 + await', 'packages/engine/src/x.ts', 'export async function f(): Promise<number> { return await 1; }', 'no-restricted-syntax', true, `完成时机不由 tick 决定：${INDIRECT_WHY}`)
  await lintCheck('engine 动态 import()', 'packages/engine/src/x.ts', "export const m = () => import('./index');", 'no-restricted-syntax', true, `返回 Promise：${INDIRECT_WHY}`)
  await lintCheck('engine Promise', 'packages/engine/src/x.ts', 'export const p = Promise.resolve(1);', 'no-restricted-globals', true, INDIRECT_WHY)
  await lintCheck('engine Reflect.get(Math, "random")', 'packages/engine/src/x.ts', "export const r = Reflect.get(Math, 'random');", 'no-restricted-globals', true, `反射访问被禁成员：${INDIRECT_WHY}`)
  await lintCheck('demo async 函数', 'demos/01-x/demo.ts', 'export const f = async (): Promise<number> => 1;', 'no-restricted-syntax', true, 'demo 逻辑层也是 L0')
  await lintCheck('demo new Date()', 'demos/01-x/demo.ts', 'export const d = new Date();', 'no-restricted-syntax', true, 'demo 逻辑层也是 L0')
  await lintCheck('game new Date()', 'games/01-x/demo.ts', 'export const d = new Date();', 'no-restricted-syntax', true, '游戏逻辑层也是 L0')
  await lintCheck('demo import @neg/core-api 值', 'demos/01-x/demo.ts', "import { simulate } from '@neg/core-api';\nexport const s = simulate;", 'no-restricted-imports', true, 'core-api 依赖 node / tsx：进浏览器包会炸；demo.ts 也会借此绕开"约束由 loadProject 按约定路径读取"（§9 教训表里的事故）')
  await lintCheck('game import @neg/core-api 值', 'games/01-x/demo.ts', "import { simulate } from '@neg/core-api';\nexport const s = simulate;", 'no-restricted-imports', true, '游戏逻辑层同一条线')
  await lintCheck('demo import type DemoDef（应通过）', 'demos/01-x/demo.ts', "import type { DemoDef } from '@neg/core-api';\nexport const d: DemoDef | null = null;", 'no-restricted-imports', false, '类型导入编译后消失，允许')
  await lintCheck('design/constraints.ts import core-api 值（应通过）', 'demos/01-x/design/constraints.ts', "import { defineConstraints } from '@neg/core-api';\nexport const c = defineConstraints('x', () => {});", 'no-restricted-imports', false, '约束文件是 Node 侧文件，由 loadProject 读取，不进浏览器包')
  await lintCheck('demo web async（应通过）', 'demos/01-x/web/main.ts', 'export const f = async (): Promise<number> => 1;', 'no-restricted-syntax', false, 'web 入口允许异步')
  await lintCheck('demo test async（应通过）', 'demos/01-x/test/x.test.ts', 'export const f = async (): Promise<number> => 1;', 'no-restricted-syntax', false, '测试允许异步')
  await lintCheck('game vite.config async（应通过）', 'games/vite.config.ts', 'export const f = async (): Promise<number> => 1;', 'no-restricted-syntax', false, 'vite 配置允许异步')

  console.log('\n[lint] 真实仓库 lint 必须干净')
  const real = await eslint.lintFiles(['.'])
  const errs = real.reduce((a, r) => a + r.errorCount, 0)
  record('eslint . 无错误', errs === 0, `${real.length} 个文件`, `${errs} errors`)

  failed += results.filter((r) => !r.ok).length
  const passed = results.filter((r) => r.ok).length
  console.log(`\n${passed}/${results.length} 通过`)
  if (failed > 0) {
    console.log('\n\x1b[31m结论：有约束没有"失败得正确" —— 分层强制存在漏洞。\x1b[0m')
    process.exit(1)
  }
  console.log('\n\x1b[32m结论：平台无关性与确定性由类型系统 + lint 强制 —— 字面写法与"被拦住之后顺手换的间接写法"都有反证；\x1b[0m')
  console.log('\x1b[32m诚实边界：防顺手，不防蓄意绕过（字符串拼接出来的动态访问只能靠测试进程里的运行时陷阱 tools/l0-trap.mjs 与 review）。\x1b[0m')

}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
