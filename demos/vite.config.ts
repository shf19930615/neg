import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { negContent, type NegContentOptions } from '@neg/content/vite'
import { schemasByDemo } from './_shared/schemas'

/**
 * demos/ 是一个 vite 多页项目：根 index.html = hub，每个 demos/<id>/index.html = 一个 demo 页。
 * yaml 的 schema 按 demo 目录选取（_shared/schemas.ts 登记）。
 */
const root = fileURLToPath(new URL('.', import.meta.url))
const repoRoot = fileURLToPath(new URL('..', import.meta.url))

/** 多页入口：根 hub + 每个 demos/<id>/index.html。dev 下 vite 会顺手服务任何 html，但生产构建必须显式列出 —— 曾漏掉：vite build 只打出 hub，17 个 demo 页一个都没进产物（neg ship 抓到） */
const pageInputs = [join(root, 'index.html'), ...readdirSync(root, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(root, d.name, 'index.html')))
  .map((d) => join(root, d.name, 'index.html'))]

const demoIdOf = (file: string): string => {
  const norm = file.replace(/\\/g, '/')
  const m = /\/demos\/([^/]+)\//.exec(norm)
  return m?.[1] ?? ''
}

const contentOptions: NegContentOptions = {
  schemasFor: (file) => schemasByDemo[demoIdOf(file)],
}

export default defineConfig({
  root,
  base: './',
  plugins: [negContent(contentOptions)],
  server: { host: '127.0.0.1', port: 5173, strictPort: false, fs: { allow: [repoRoot] } },
  preview: { port: 4173 },
  build: { outDir: './dist', emptyOutDir: true, target: 'es2022', rollupOptions: { input: pageInputs } },
})
