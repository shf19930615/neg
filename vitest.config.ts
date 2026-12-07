import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// 不做 alias：所有 @neg/* 都经 package exports 解析到 dist（dist 必须先 build）。
// server.deps.external 强制 vitest 不要把 workspace 包当作源码内联转换，
// 否则测试文件、core-api 与 tsx 加载的项目模块会拿到不同的 engine 实例（组件按名字注册也会分裂）。
export default defineConfig({
  test: {
    // ↓ 根级选项：三个 project 都 extends 继承
    server: { deps: { external: [/^@neg\//] } },
    // "Timeout calling onTaskUpdate"（用例全绿却报 unhandled error、退出码 1）= worker 的事件循环被卡住 ≥ 60 s，
    // 期间收不到主进程对 RPC 的回执。两个来源，都要堵：
    //   1. 每个重量级测试（human-input / stress / ship / screenshot）各起一套 vite + Chromium：worker 数不设上限时十几个 Chromium 同时跑；
    //   2. 测试里用 spawnSync / execFileSync 跑 CLI（一次几十秒）—— 已全部改成异步 execFile（assets.test / tools.test），新测试不要再写同步子进程。
    // 机器被占用 / 降频（1.4 GHz）时 6 个 worker 仍会超时 → 2 个：全量 vitest 3–5 分钟，换"用例全绿时退出码一定是 0"
    maxWorkers: 2,
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // 三个 project：l0（模拟层 + 加载它的操作层测试）挂运行时陷阱 tools/l0-trap.mjs —— 模拟层代码真的调到墙钟 / 非种子随机时用例失败；
    // platform / web 是表现层与工具层，自己就要用 performance / Date / 异步，不挂
    projects: [
      {
        extends: true,
        test: {
          name: 'l0',
          include: [
            'packages/engine/test/**/*.test.ts',
            'packages/content/test/**/*.test.ts',
            'packages/core-api/test/**/*.test.ts',
            'demos/_shared/*.test.ts',
            'demos/*/test/**/*.test.ts',
            'games/_shared/*.test.ts',
            'games/*/test/**/*.test.ts',
          ],
          setupFiles: [fileURLToPath(new URL('./tools/l0-trap.mjs', import.meta.url))],
        },
      },
      { extends: true, test: { name: 'platform', include: ['packages/platform/test/**/*.test.ts'] } },
      { extends: true, test: { name: 'web', include: ['packages/render-pixi/test/**/*.test.ts', 'packages/tools/test/**/*.test.ts'] } },
    ],
  },
})
