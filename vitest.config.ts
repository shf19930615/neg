import { defineConfig } from 'vitest/config'

// 不做 alias：所有 @neg/* 都经 package exports 解析到 dist（dist 必须先 build）。
// server.deps.external 强制 vitest 不要把 workspace 包当作源码内联转换，
// 否则测试文件、core-api 与 tsx 加载的项目模块会拿到不同的 engine 实例（组件按名字注册也会分裂）。
export default defineConfig({
  test: {
    include: [
      'packages/*/test/**/*.test.ts',
      'demos/_shared/*.test.ts',
      'demos/*/test/**/*.test.ts',
      'games/_shared/*.test.ts',
      'games/*/test/**/*.test.ts',
    ],
    server: { deps: { external: [/^@neg\//] } },
    // 每个重量级测试（human-input / stress / ship / screenshot）各起一套 vite + Chromium：worker 数不设上限时
    // 16 核机器上十几个 Chromium 同时跑 → vitest-worker 的 onTaskUpdate RPC 超时（用例全绿却报 unhandled error）
    maxWorkers: 6,
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
})
