import { defineConfig } from 'tsup'

// 每个模块一个入口：dist/core.js、dist/world.js …… 这样 `import * as M from '@neg/engine/world'` 只暴露该模块，
// coverage 工具与"API 覆盖"面板也按模块枚举。
export default defineConfig({
  entry: [
    'src/index.ts',
    'src/core/index.ts',
    'src/input/index.ts',
    'src/world/index.ts',
    'src/probe/index.ts',
    'src/screen/index.ts',
    'src/ui/index.ts',
    'src/spatial/index.ts',
    'src/collision/index.ts',
    'src/physics/index.ts',
    'src/tilemap/index.ts',
    'src/camera/index.ts',
    'src/tween/index.ts',
    'src/animation/index.ts',
    'src/particles/index.ts',
    'src/render/index.ts',
    'src/audio/index.ts',
    'src/assets/index.ts',
  ],
  format: ['esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  target: 'es2022',
})
