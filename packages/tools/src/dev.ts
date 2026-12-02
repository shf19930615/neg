import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createServer, type ViteDevServer } from 'vite'

/**
 * demos/ 是一个 vite 多页项目（每个 demo 一个 index.html）。
 * neg dev 启动它；neg screenshot 用 silent 模式起同一个 server 再用 Playwright 打开。
 */
export interface DevServer {
  url: string
  server: ViteDevServer
  close(): Promise<void>
}

export interface DevServerOptions {
  port?: number
  logLevel?: 'info' | 'warn' | 'error' | 'silent'
}

export async function startDevServer(demosDir: string, opts: DevServerOptions = {}): Promise<DevServer> {
  const configFile = join(demosDir, 'vite.config.ts')
  if (!existsSync(configFile)) throw new Error(`vite config not found: ${configFile}`)
  const server = await createServer({
    configFile,
    root: demosDir,
    logLevel: opts.logLevel ?? 'info',
    server: { host: '127.0.0.1', port: opts.port ?? 5173, strictPort: false },
  })
  await server.listen()
  const url = server.resolvedUrls?.local?.[0] ?? `http://127.0.0.1:${opts.port ?? 5173}/`
  return {
    url,
    server,
    close: async () => {
      await server.close()
    },
  }
}

/** demo 页 URL：<base>/<id>/index.html?... */
export function demoUrl(base: string, id: string, params: Record<string, string | number | boolean | undefined> = {}): string {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined) qs.set(k, String(v))
  const q = qs.toString()
  return `${base.replace(/\/$/, '')}/${id}/index.html${q ? `?${q}` : ''}`
}
