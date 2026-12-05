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

const ENGINE_IMPORT_BAN = { patterns: [{ group: ['@neg/*', 'node:*', 'pixi.js', 'vitest', 'tsx'], message: `${IMPORT_MSG}（engine 零依赖）` }] }
// 逻辑层可以 import type 表现层的类型（编译后消失），但不能 import 值（会在 Node 里拖进 DOM/GL）
const LOGIC_IMPORT_BAN = { patterns: [{ group: ['@neg/platform', '@neg/render-pixi', '@neg/tools'], message: IMPORT_MSG, allowTypeImports: true }] }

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
      'no-restricted-globals': ['error', ...L0_GLOBALS],
      'no-restricted-properties': ['error', ...DET_PROPS],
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
  // demo / game 的 web 入口、vite 配置、测试：放开 DOM 与 node，但仍禁非确定性（见下）
  {
    files: ['demos/**/web/**', 'demos/vite.config.ts', 'demos/**/test/**', 'demos/**/*.test.ts', 'games/**/web/**', 'games/vite.config.ts', 'games/**/test/**', 'games/**/*.test.ts'],
    rules: { 'no-restricted-globals': 'off', 'no-restricted-imports': 'off' },
  },

  // ── 表现层 / 平台层 / web 入口：可用 DOM，仍禁非确定性 ───────────────────────
  {
    files: ['packages/platform/src/**/*.ts', 'packages/render-pixi/src/**/*.ts', 'demos/**/web/**', 'demos/vite.config.ts', 'games/**/web/**', 'games/vite.config.ts'],
    rules: { 'no-restricted-properties': ['error', ...DET_PROPS] },
  },

  // ── 工具层与测试：不设限 ────────────────────────────────────────────────────
  {
    files: ['packages/tools/**/*.ts', '**/test/**', '**/*.test.ts', '**/*.mjs', '**/*.js'],
    rules: { 'no-restricted-globals': 'off', 'no-restricted-properties': 'off', 'no-restricted-imports': 'off' },
  },
)
