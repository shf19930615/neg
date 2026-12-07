// neg 分层约束 —— 第二道防线（第一道是 tsconfig 的 lib/types，第三道是 tools/verify-layering.mjs 的反证）。
// 原则：L0（engine、core-api/content 逻辑、demo 逻辑）不得触碰 DOM / Node / 定时器 / 非确定性时间与随机。
// 表现层与平台层可以用 DOM，但 Math.random / Date.now / performance.now 仍然禁止 —— 合法用处必须显式
// `// eslint-disable-next-line no-restricted-properties -- 理由`，让每一次破例都留下痕迹。
import js from '@eslint/js'
import tseslint from 'typescript-eslint'

const L0_MSG = 'L0 模拟层禁止使用平台 / Node / 定时器 API —— 平台无关性由类型系统与 lint 强制，见 docs/ARCHITECTURE.md'
const DET_MSG = '破坏确定性：模拟必须完全由 (seed, 输入脚本) 决定 —— 逻辑随机用 world.rng.stream(name)，时间用 world.tick'
const IMPORT_MSG = '违反分层约束：依赖只能向下（engine ← content/platform ← core-api ← tools），见 docs/ARCHITECTURE.md'

const DOM_GLOBALS = [
  'window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'location', 'history', 'screen',
  'alert', 'confirm', 'prompt', 'Image', 'XMLHttpRequest', 'WebSocket', 'Worker', 'Blob', 'FileReader',
  'HTMLElement', 'HTMLCanvasElement', 'OffscreenCanvas', 'AudioContext', 'requestAnimationFrame',
  'cancelAnimationFrame', 'fetch',
]
const NODE_GLOBALS = ['process', 'Buffer', 'global', '__dirname', '__filename', 'require', 'setImmediate']
const TIMER_GLOBALS = ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval']
const L0_GLOBALS = [...DOM_GLOBALS, ...NODE_GLOBALS, ...TIMER_GLOBALS, 'performance'].map((name) => ({ name, message: L0_MSG }))
const LOGIC_GLOBALS = [...DOM_GLOBALS, ...TIMER_GLOBALS, 'performance'].map((name) => ({ name, message: L0_MSG }))

const DET_PROPS = [
  { object: 'Math', property: 'random', message: DET_MSG },
  { object: 'Date', property: 'now', message: DET_MSG },
  { object: 'performance', property: 'now', message: DET_MSG },
]
// 间接写法：上面三条只认字面拼写。外部评审用这些写法穿过了 eslint 与 tsc（globalThis.Math.random()、const M = Math; M.random()、
// new Date().getTime()、(0, Date).now()、eval / Function、Promise / async）—— 模拟层里它们和被禁的字面写法是同一种东西。
// 诚实边界：这里列的是"被 lint 拦住之后顺手换的写法"，不是全部动态构造（Reflect.get 之外的字符串拼接仍然拦不住）；
// 被执行到的那部分由测试进程里的运行时陷阱兜底（tools/l0-trap.mjs）。
const INDIRECT_MSG = '破坏确定性 / 纯度的间接写法：时间用 world.tick，随机用 world.rng.stream(name)，模拟层里没有异步与动态代码'
const INDIRECT_GLOBALS = ['globalThis', 'eval', 'Function', 'Promise', 'Reflect', 'Proxy'].map((name) => ({ name, message: `${INDIRECT_MSG}（${name}）` }))
const CLOCK_SYNTAX = [
  { selector: 'MemberExpression[property.name="random"]', message: `${INDIRECT_MSG}：任何 .random（含 const M = Math; M.random()）` },
  { selector: 'MemberExpression[property.name="now"]', message: `${INDIRECT_MSG}：任何 .now（含 (0, Date).now()）` },
  { selector: 'MemberExpression[property.name="getTime"]', message: `${INDIRECT_MSG}：new Date().getTime() 也是墙钟` },
  { selector: 'NewExpression[callee.name="Date"]', message: `${INDIRECT_MSG}：Date 对象来自系统时钟` },
  { selector: 'CallExpression[callee.name="Date"]', message: `${INDIRECT_MSG}：Date() 也是系统时钟` },
]
const ASYNC_SYNTAX = [
  { selector: 'ArrowFunctionExpression[async=true]', message: `${INDIRECT_MSG}：async / Promise 的完成时机不由 tick 决定` },
  { selector: 'FunctionDeclaration[async=true]', message: `${INDIRECT_MSG}：async / Promise 的完成时机不由 tick 决定` },
  { selector: 'FunctionExpression[async=true]', message: `${INDIRECT_MSG}：async / Promise 的完成时机不由 tick 决定` },
  { selector: 'AwaitExpression', message: `${INDIRECT_MSG}：await 的续体不在任何系统 / 阶段里` },
  { selector: 'ImportExpression', message: `${INDIRECT_MSG}：动态 import() 返回 Promise` },
]
// （no-implied-eval 不在里面：ESLint 9 的这条规则在 ES module 作用域里不报告 —— 反证跑出来的；字符串形式的 setTimeout 已经由
//   no-restricted-globals 对 setTimeout 本身的禁令覆盖）
const DYNAMIC_CODE_RULES = { 'no-eval': 'error', 'no-new-func': 'error' }

const ENGINE_IMPORT_BAN = { patterns: [{ group: ['@neg/*', 'node:*', 'pixi.js', 'vitest', 'tsx'], message: `${IMPORT_MSG}（engine 零依赖）` }] }
// 逻辑层可以 import type 表现层的类型（编译后消失），但不能 import 值（会在 Node 里拖进 DOM/GL）
const LOGIC_IMPORT_BAN = { patterns: [{ group: ['@neg/platform', '@neg/render-pixi', '@neg/tools'], message: IMPORT_MSG, allowTypeImports: true }] }
// demo / 游戏的逻辑层另外禁值导入 core-api（它依赖 node / tsx：进浏览器包会炸 "Invalid or unexpected token"，
// 且 demo.ts 会借此绕开"约束由 loadProject 按约定路径读取"）。design/constraints.ts 是 Node 侧文件，不在此列
const DEMO_LOGIC_IMPORT_BAN = { patterns: [{ group: ['@neg/platform', '@neg/render-pixi', '@neg/tools', '@neg/core-api'], message: `${IMPORT_MSG}（demo / 游戏逻辑层对 core-api 只能 import type DemoDef；约束文件由 loadProject 读取）`, allowTypeImports: true }] }
// 以下位置的 async / eval / 动态 import 是合法的：web 入口、vite 配置、测试
const DYNAMIC_OFF = { 'no-restricted-syntax': 'off', 'no-eval': 'off', 'no-new-func': 'off' }

// Node 脚本（tools/*.mjs、本文件）需要的全局
const NODE_SCRIPT_GLOBALS = {
  process: 'readonly', console: 'readonly', Buffer: 'readonly', URL: 'readonly', URLSearchParams: 'readonly',
  setTimeout: 'readonly', clearTimeout: 'readonly', setInterval: 'readonly', clearInterval: 'readonly',
  setImmediate: 'readonly', queueMicrotask: 'readonly', __dirname: 'readonly', __filename: 'readonly',
  fetch: 'readonly', structuredClone: 'readonly', TextEncoder: 'readonly', TextDecoder: 'readonly', performance: 'readonly',
}

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '**/.vite/**', 'reports/**', 'pnpm-lock.yaml'] },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  // 组件存储是异构 Map<name, Map<id, any>>；ECS 核心允许 any，其余地方仍靠 strict + noUncheckedIndexedAccess
  { files: ['**/*.ts', '**/*.mts'], rules: { '@typescript-eslint/no-explicit-any': 'off' } },
  { files: ['**/*.mjs', '**/*.js'], languageOptions: { globals: NODE_SCRIPT_GLOBALS } },

  // ── L0：engine ──────────────────────────────────────────────────────────────
  {
    files: ['packages/engine/src/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', ...L0_GLOBALS, ...INDIRECT_GLOBALS],
      'no-restricted-properties': ['error', ...DET_PROPS],
      'no-restricted-syntax': ['error', ...CLOCK_SYNTAX, ...ASYNC_SYNTAX],
      ...DYNAMIC_CODE_RULES,
      'no-restricted-imports': ['error', ENGINE_IMPORT_BAN],
    },
  },

  // ── L0：core-api / content 逻辑层、demo 逻辑层（允许 node，禁 DOM/定时器/非确定性）────
  {
    files: ['packages/core-api/src/**/*.ts', 'packages/content/src/**/*.ts', 'demos/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', ...LOGIC_GLOBALS],
      'no-restricted-properties': ['error', ...DET_PROPS],
      'no-restricted-imports': ['error', LOGIC_IMPORT_BAN],
    },
  },
  // 游戏逻辑层与 demo 同一条线（games/<name>/*.ts、design、_shared：禁 DOM / 非确定性 / 表现层值导入）
  {
    files: ['games/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', ...LOGIC_GLOBALS],
      'no-restricted-properties': ['error', ...DET_PROPS],
      'no-restricted-imports': ['error', LOGIC_IMPORT_BAN],
    },
  },
  // ── demo / 游戏逻辑层：间接的墙钟 / 随机 / 异步 / 动态代码（与 engine 同一条线）────────────────────────
  // 必须排在下面"web / 测试放开"之前：后出现的配置对象覆盖先出现的同名规则
  {
    files: ['demos/**/*.ts', 'games/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', ...LOGIC_GLOBALS, ...INDIRECT_GLOBALS],
      'no-restricted-syntax': ['error', ...CLOCK_SYNTAX, ...ASYNC_SYNTAX],
      ...DYNAMIC_CODE_RULES,
    },
  },
  {
    files: ['demos/**/*.ts', 'games/**/*.ts'],
    ignores: ['**/design/**'],
    rules: { 'no-restricted-imports': ['error', DEMO_LOGIC_IMPORT_BAN] },
  },
  // demo / game 的 web 入口、vite 配置、测试：放开 DOM / node / 异步 / 动态代码，但仍禁字面的非确定性（见下）
  {
    files: ['demos/**/web/**', 'demos/vite.config.ts', 'demos/**/test/**', 'demos/**/*.test.ts', 'games/**/web/**', 'games/vite.config.ts', 'games/**/test/**', 'games/**/*.test.ts'],
    rules: { 'no-restricted-globals': 'off', 'no-restricted-imports': 'off', ...DYNAMIC_OFF },
  },

  // ── 表现层 / 平台层 / web 入口：可用 DOM，仍禁非确定性 ───────────────────────
  {
    files: ['packages/platform/src/**/*.ts', 'packages/render-pixi/src/**/*.ts', 'demos/**/web/**', 'demos/vite.config.ts', 'games/**/web/**', 'games/vite.config.ts'],
    rules: { 'no-restricted-properties': ['error', ...DET_PROPS] },
  },

  // ── 工具层与测试：不设限 ────────────────────────────────────────────────────
  {
    files: ['packages/tools/**/*.ts', '**/test/**', '**/*.test.ts', '**/*.mjs', '**/*.js'],
    rules: { 'no-restricted-globals': 'off', 'no-restricted-properties': 'off', 'no-restricted-imports': 'off', ...DYNAMIC_OFF },
  },
)
