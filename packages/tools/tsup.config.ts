import { defineConfig } from 'tsup'

export default defineConfig([
  { entry: ['src/index.ts'], format: ['esm'], dts: true, clean: true, sourcemap: true, target: 'es2022' },
  { entry: ['src/cli.ts', 'src/mcp.ts'], format: ['esm'], sourcemap: true, target: 'es2022', external: ['@neg/core-api', '@neg/engine', '@neg/content'] },
])
