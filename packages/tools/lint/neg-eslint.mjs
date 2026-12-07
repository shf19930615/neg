// neg 分层约束的规则本体（单一来源）：引擎仓库的 eslint.config.js 与 neg init 生成的仓库外项目都从这里取。
// 原则：L0（engine、core-api/content 逻辑、demo / 游戏逻辑）不得触碰 DOM / Node / 定时器 / 非确定性时间与随机。
// 表现层与平台层可以用 DOM，但 Math.random / Date.now / performance.now 仍然禁止 —— 合法用处必须显式
// `// eslint-disable-next-line no-restricted-properties -- 理由`，让每一次破例都留下痕迹。
// 这里只有"规则数据"，不 import eslint / typescript-eslint（由各自的 eslint.config.js 用 tseslint.config 组合）。

export const L0_MSG = 'L0 模拟层禁止使用平台 / Node / 定时器 API —— 平台无关性由类型系统与 lint 强制，见 docs/ARCHITECTURE.md'
export const DET_MSG = '破坏确定性：模拟必须完全由 (seed, 输入脚本) 决定 —— 逻辑随机用 world.rng.stream(name)，时间用 world.tick'
export const IMPORT_MSG = '违反分层约束：依赖只能向下（engine ← content/platform ← core-api ← tools），见 docs/ARCHITECTURE.md'

export const DOM_GLOBALS = [
  'window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'location', 'history', 'screen',
  'alert', 'confirm', 'prompt', 'Image', 'XMLHttpRequest', 'WebSocket', 'Worker', 'Blob', 'FileReader',
  'HTMLElement', 'HTMLCanvasElement', 'OffscreenCanvas', 'AudioContext', 'requestAnimationFrame',
  'cancelAnimationFrame', 'fetch',
]
export const NODE_GLOBALS = ['process', 'Buffer', 'global', '__dirname', '__filename', 'require', 'setImmediate']
export const TIMER_GLOBALS = ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval']
export const L0_GLOBALS = [...DOM_GLOBALS, ...NODE_GLOBALS, ...TIMER_GLOBALS, 'performance'].map((name) => ({ name, message: L0_MSG }))
export const LOGIC_GLOBALS = [...DOM_GLOBALS, ...TIMER_GLOBALS, 'performance'].map((name) => ({ name, message: L0_MSG }))

export const DET_PROPS = [
  { object: 'Math', property: 'random', message: DET_MSG },
  { object: 'Date', property: 'now', message: DET_MSG },
  { object: 'performance', property: 'now', message: DET_MSG },
]
// 间接写法：上面三条只认字面拼写。外部评审用这些写法穿过了 eslint 与 tsc（globalThis.Math.random()、const M = Math; M.random()、
// new Date().getTime()、(0, Date).now()、eval / Function、Promise / async）—— 模拟层里它们和被禁的字面写法是同一种东西。
// 诚实边界：这里列的是"被 lint 拦住之后顺手换的写法"，不是全部动态构造（Reflect.get 之外的字符串拼接仍然拦不住）；
// 被执行到的那部分由测试进程里的运行时陷阱兜底（引擎仓库 tools/l0-trap.mjs）。
export const INDIRECT_MSG = '破坏确定性 / 纯度的间接写法：时间用 world.tick，随机用 world.rng.stream(name)，模拟层里没有异步与动态代码'
export const INDIRECT_GLOBALS = ['globalThis', 'eval', 'Function', 'Promise', 'Reflect', 'Proxy'].map((name) => ({ name, message: `${INDIRECT_MSG}（${name}）` }))
export const CLOCK_SYNTAX = [
  { selector: 'MemberExpression[property.name="random"]', message: `${INDIRECT_MSG}：任何 .random（含 const M = Math; M.random()）` },
  { selector: 'MemberExpression[property.name="now"]', message: `${INDIRECT_MSG}：任何 .now（含 (0, Date).now()）` },
  { selector: 'MemberExpression[property.name="getTime"]', message: `${INDIRECT_MSG}：new Date().getTime() 也是墙钟` },
  { selector: 'NewExpression[callee.name="Date"]', message: `${INDIRECT_MSG}：Date 对象来自系统时钟` },
  { selector: 'CallExpression[callee.name="Date"]', message: `${INDIRECT_MSG}：Date() 也是系统时钟` },
]
export const ASYNC_SYNTAX = [
  { selector: 'ArrowFunctionExpression[async=true]', message: `${INDIRECT_MSG}：async / Promise 的完成时机不由 tick 决定` },
  { selector: 'FunctionDeclaration[async=true]', message: `${INDIRECT_MSG}：async / Promise 的完成时机不由 tick 决定` },
  { selector: 'FunctionExpression[async=true]', message: `${INDIRECT_MSG}：async / Promise 的完成时机不由 tick 决定` },
  { selector: 'AwaitExpression', message: `${INDIRECT_MSG}：await 的续体不在任何系统 / 阶段里` },
  { selector: 'ImportExpression', message: `${INDIRECT_MSG}：动态 import() 返回 Promise` },
]
// （no-implied-eval 不在里面：ESLint 9 的这条规则在 ES module 作用域里不报告 —— 反证跑出来的；字符串形式的 setTimeout 已经由
//   no-restricted-globals 对 setTimeout 本身的禁令覆盖）
export const DYNAMIC_CODE_RULES = { 'no-eval': 'error', 'no-new-func': 'error' }

export const ENGINE_IMPORT_BAN = { patterns: [{ group: ['@neg/*', 'node:*', 'pixi.js', 'vitest', 'tsx'], message: `${IMPORT_MSG}（engine 零依赖）` }] }
// 逻辑层可以 import type 表现层的类型（编译后消失），但不能 import 值（会在 Node 里拖进 DOM/GL）
export const LOGIC_IMPORT_BAN = { patterns: [{ group: ['@neg/platform', '@neg/render-pixi', '@neg/shell', '@neg/tools'], message: IMPORT_MSG, allowTypeImports: true }] }
// demo / 游戏的逻辑层另外禁值导入 core-api（它依赖 node / tsx：进浏览器包会炸 "Invalid or unexpected token"，
// 且 demo.ts 会借此绕开"约束由 loadProject 按约定路径读取"）。design/constraints.ts 是 Node 侧文件，不在此列
export const DEMO_LOGIC_IMPORT_BAN = { patterns: [{ group: ['@neg/platform', '@neg/render-pixi', '@neg/tools', '@neg/shell', '@neg/core-api'], message: `${IMPORT_MSG}（demo / 游戏逻辑层对 core-api 只能 import type DemoDef；约束文件由 loadProject 读取）`, allowTypeImports: true }] }
// 以下位置的 async / eval / 动态 import 是合法的：web 入口、vite 配置、测试
export const DYNAMIC_OFF = { 'no-restricted-syntax': 'off', 'no-eval': 'off', 'no-new-func': 'off' }

/** 一个项目里各层用的规则包（neg init 生成的仓库外项目直接组合；引擎仓库按目录布局另组） */
export const LINT = {
  /** 逻辑层（demo / bots / probes / view / content / forge、design）：与 engine 同一条线，禁间接写法 */
  logic: {
    'no-restricted-globals': ['error', ...LOGIC_GLOBALS, ...INDIRECT_GLOBALS],
    'no-restricted-properties': ['error', ...DET_PROPS],
    'no-restricted-syntax': ['error', ...CLOCK_SYNTAX, ...ASYNC_SYNTAX],
    ...DYNAMIC_CODE_RULES,
  },
  /** 逻辑层不能值导入 core-api / 壳 / 表现层（design/ 除外） */
  logicImports: { 'no-restricted-imports': ['error', DEMO_LOGIC_IMPORT_BAN] },
  /** web 入口 / vite 配置 / 测试：放开 DOM / node / 异步 / 动态代码 */
  free: { 'no-restricted-globals': 'off', 'no-restricted-imports': 'off', 'no-restricted-syntax': 'off', 'no-eval': 'off', 'no-new-func': 'off' },
  /** web 入口：可用 DOM，仍禁字面的非确定性 */
  webDeterminism: { 'no-restricted-properties': ['error', ...DET_PROPS] },
}
