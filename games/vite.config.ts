import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { defineConfig } from 'vite'
import { negContent, type NegContentOptions } from '@neg/content/vite'
import type { SchemaMap } from '@neg/content'

/**
 * games/ 是一个 vite 多页项目：根 index.html = hub，每个 games/<name>/index.html = 一个游戏。
 * 加游戏不需要改本文件：入口按目录自动发现，yaml schema 自动取自 games/<name>/content.ts 的 `schemas`。
 */
const root = fileURLToPath(new URL('.', import.meta.url))
const repoRoot = fileURLToPath(new URL('..', import.meta.url))

const gameIdOf = (file: string): string => /\/games\/([^/]+)\//.exec(file.replace(/\\/g, '/'))?.[1] ?? ''

export default defineConfig(async () => {
  const schemas = new Map<string, SchemaMap>()
  const inputs = [join(root, 'index.html')]
  for (const d of readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory() || !existsSync(join(root, d.name, 'index.html'))) continue
    inputs.push(join(root, d.name, 'index.html'))
    const contentFile = join(root, d.name, 'content.ts')
    if (existsSync(contentFile)) {
      const mod = (await import(pathToFileURL(contentFile).href)) as { schemas?: SchemaMap } // Windows 绝对路径必须是 file:// URL
      if (mod.schemas) schemas.set(d.name, mod.schemas)
    }
  }
  const contentOptions: NegContentOptions = { schemasFor: (file) => schemas.get(gameIdOf(file)) }
  return {
    root,
    base: './',
    plugins: [negContent(contentOptions)],
    server: { host: '127.0.0.1', port: 5174, strictPort: false, fs: { allow: [repoRoot] } },
    preview: { port: 4174 },
    build: { outDir: './dist', emptyOutDir: true, target: 'es2022', rollupOptions: { input: inputs } },
  }
})
