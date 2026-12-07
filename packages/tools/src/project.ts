import { basename, join, resolve } from 'node:path'

/**
 * 一个 neg 项目在磁盘上的坐标。浏览器侧命令（dev / screenshot / stress / ship）要的不是 "root + demo id"，而是这三件事：
 *   viteRoot  vite 项目根 —— 仓库内 demos/、games/ 各是一个多页项目（一个 root 下很多页）；仓库外项目（neg init）根 = 项目目录本身
 *   page      页面相对 viteRoot 的路径 —— 多页 = <id>/index.html；仓库外 = index.html
 *   reports   截图 / 基线 / 报告的落点 —— 仓库内一个仓库一份（<root>/reports）；仓库外 = <dir>/reports
 * dir 是项目目录本身（loadProject 从这里读 demo.ts / data / design）。
 */
export interface ProjectRef {
  id: string
  dir: string
  kind: 'demos' | 'games' | 'external'
  viteRoot: string
  page: string
  reportsDir: string
}

export type ProjectKind = ProjectRef['kind']

/** 仓库内的多页项目（demos/ 或 games/）里的一个 demo / 游戏 */
export function inRepoProject(root: string, kind: 'demos' | 'games', id: string): ProjectRef {
  return { id, dir: join(root, kind, id), kind, viteRoot: join(root, kind), page: `${id}/index.html`, reportsDir: join(root, 'reports') }
}

/** 整个多页项目（neg ship --all / neg dev --games）：id = 项目名，page 是 hub */
export function repoProjectRoot(root: string, kind: 'demos' | 'games'): ProjectRef {
  return { id: kind, dir: join(root, kind), kind, viteRoot: join(root, kind), page: 'index.html', reportsDir: join(root, 'reports') }
}

/** 仓库外的独立项目（neg init 生成：vite 根就是目录本身，页面是 index.html） */
export function externalProject(dir: string): ProjectRef {
  return { id: basename(dir), dir, kind: 'external', viteRoot: dir, page: 'index.html', reportsDir: join(dir, 'reports') }
}

const samePath = (a: string, b: string): boolean => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b)

/**
 * 任意目录 → 项目坐标：目录直接位于 <root>/demos 或 <root>/games 之下 → 按多页项目处理；否则按仓库外项目。
 * 所以 `neg --project games/climb-peak screenshot` 与 `neg --game climb-peak screenshot` 等价，
 * 而 `neg --project ../my-game screenshot`（在引擎仓库外）用的是 my-game 自己的 vite.config.ts。
 */
export function resolveProject(root: string, dir: string): ProjectRef {
  const abs = resolve(dir)
  for (const kind of ['demos', 'games'] as const) {
    if (samePath(resolve(abs, '..'), resolve(root, kind))) return inRepoProject(root, kind, basename(abs))
  }
  return externalProject(abs)
}
