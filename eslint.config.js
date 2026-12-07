// neg 分层约束 —— 第二道防线（第一道是 tsconfig 的 lib/types，第三道是 tools/verify-layering.mjs 的反证）。
// 规则本体（消息、全局名单、选择器、导入禁令）在 packages/tools/lint/neg-eslint.mjs：neg init 生成的仓库外项目用同一份（LINT），
// 这里只负责"仓库里哪些目录属于哪一层"。后出现的配置对象覆盖先出现的同名规则；仓库外项目的组合由 tools/external.test.ts 真跑。
import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import {
  ASYNC_SYNTAX, CLOCK_SYNTAX, DYNAMIC_CODE_RULES, DYNAMIC_OFF, DEMO_LOGIC_IMPORT_BAN, DET_PROPS, ENGINE_IMPORT_BAN, INDIRECT_GLOBALS,
  L0_GLOBALS, LOGIC_GLOBALS, LOGIC_IMPORT_BAN,
} from './packages/tools/lint/neg-eslint.mjs'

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

  // ── 表现层 / 平台层 / 浏览器壳 / web 入口：可用 DOM，仍禁非确定性 ─────────────
  {
    files: ['packages/platform/src/**/*.ts', 'packages/render-pixi/src/**/*.ts', 'packages/shell/src/**/*.ts', 'demos/**/web/**', 'demos/vite.config.ts', 'games/**/web/**', 'games/vite.config.ts'],
    rules: { 'no-restricted-properties': ['error', ...DET_PROPS] },
  },

  // ── 工具层与测试：不设限 ────────────────────────────────────────────────────
  {
    files: ['packages/tools/**/*.ts', '**/test/**', '**/*.test.ts', '**/*.mjs', '**/*.js'],
    rules: { 'no-restricted-globals': 'off', 'no-restricted-properties': 'off', 'no-restricted-imports': 'off', ...DYNAMIC_OFF },
  },
)
