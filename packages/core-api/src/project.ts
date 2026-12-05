import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tsImport } from 'tsx/esm/api'
import { loadDataDir, type SchemaMap } from '@neg/content'
import type { AudioGen, ComponentDefBase, ImageGen } from '@neg/engine'
import type { Constraints } from './constraints'
import type { Bot } from './bots'
import type { DemoDef } from './demos'

/**
 * 项目 = 任何目录。配置来源（优先）：package.json#neg → neg.json → 约定默认路径。
 * 源码经 tsx 在运行时加载（tsImport），改完代码不用重新编译项目；reload 用 ?t= 击穿缓存。
 * demo 目录：demo.ts 导出 demo: DemoDef（可同时导出 bots / schemas / constraints）。
 * forge.ts（可选）导出 generators（图像）/ audioGenerators（音频）：neg assets 的项目自定义生成器；规格在 data/forge.yaml。
 */

export interface ProjectConfig {
  demo?: string
  scenes?: string
  bots?: string
  components?: string
  content?: string
  constraints?: string
  forge?: string
  dataDir?: string
}

/** 项目自定义资产生成器（forge.ts）：按 generator 名覆盖内置 */
export interface ForgeGenerators {
  images: Record<string, ImageGen>
  audio: Record<string, AudioGen>
}

export interface Project {
  dir: string
  name: string
  kind: 'demo' | 'game'
  config: Required<ProjectConfig>
  scenes: Record<string, import('@neg/engine').SceneDef>
  bots: Record<string, Bot>
  content: Record<string, unknown>
  schemas: SchemaMap
  constraints: Constraints | null
  forge: ForgeGenerators | null
  demo: DemoDef | null
  /** 项目定义的组件（demo.ts / src/components.ts 导出），创建 World 时显式注册 */
  components: ComponentDefBase[]
  version: number
}

const DEFAULTS: Required<ProjectConfig> = {
  demo: 'demo.ts',
  scenes: 'src/scenes/index.ts',
  bots: 'src/bots/index.ts',
  components: 'src/components.ts',
  content: 'src/content.ts',
  constraints: 'design/constraints.ts',
  forge: 'forge.ts',
  dataDir: 'data',
}

type ModuleLike = Record<string, unknown>

async function loadModule(file: string, bust?: number): Promise<ModuleLike | null> {
  if (!existsSync(file)) return null
  const url = pathToFileURL(file).href + (bust ? `?t=${bust}` : '')
  return (await tsImport(url, import.meta.url)) as ModuleLike
}

function pick<T extends { name?: string }>(mod: ModuleLike | null, key: string): Record<string, T> {
  if (!mod) return {}
  const v = mod[key] ?? (mod.default !== undefined && typeof mod.default === 'object' ? (mod.default as ModuleLike)[key] : undefined)
  if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, T>
  if (Array.isArray(v)) {
    const out: Record<string, T> = {}
    for (const item of v as T[]) if (item && typeof item === 'object' && typeof (item as { name?: string }).name === 'string') out[(item as { name: string }).name] = item
    return out
  }
  return {}
}

function pickSingle<T>(mod: ModuleLike | null, key: string): T | null {
  if (!mod) return null
  const v = mod[key] ?? mod.default
  return v === undefined || v === null ? null : (v as T)
}

async function readConfig(dir: string): Promise<{ config: Required<ProjectConfig>; name: string }> {
  const pkgPath = resolve(dir, 'package.json')
  let fromPkg: ProjectConfig = {}
  let name = dir.split(/[\\/]/).filter(Boolean).pop() ?? dir
  if (existsSync(pkgPath)) {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { name?: string; neg?: ProjectConfig }
    name = pkg.name ?? name
    fromPkg = pkg.neg ?? {}
  }
  const negJson = resolve(dir, 'neg.json')
  if (existsSync(negJson)) fromPkg = { ...fromPkg, ...(JSON.parse(readFileSync(negJson, 'utf8')) as ProjectConfig) }
  return { config: { ...DEFAULTS, ...fromPkg }, name }
}

export async function loadProject(dir: string): Promise<Project> {
  const { config, name } = await readConfig(dir)
  const project: Project = {
    dir,
    name,
    kind: 'game',
    config,
    scenes: {},
    bots: {},
    content: {},
    schemas: {},
    constraints: null,
    forge: null,
    demo: null,
    components: [],
    version: 0,
  }
  await loadProjectInto(project)
  return project
}

export async function reloadProject(project: Project): Promise<Project> {
  // eslint-disable-next-line no-restricted-properties -- 模块缓存击穿用的时间戳，不参与模拟
  await loadProjectInto(project, Date.now())
  return project
}

async function loadProjectInto(project: Project, bust?: number): Promise<void> {
  const dir = project.dir
  const cfg = project.config
  const demoMod = await loadModule(resolve(dir, cfg.demo), bust)
  if (demoMod) {
    const demo = pickSingle<DemoDef>(demoMod, 'demo')
    if (!demo) throw new Error(`${cfg.demo} must export \`demo: DemoDef\``)
    project.kind = 'demo'
    project.demo = demo
    project.scenes = { [demo.id]: demo.scene }
    project.bots = demo.bots ?? (pick<Bot>(demoMod, 'bots') as Record<string, Bot>)
    // demo 的 schema 约定在 content.ts（与 vite 插件用的是同一份）：无头也必须校验，否则坏数据只会在浏览器里炸
    let schemas = pickSingle<SchemaMap>(demoMod, 'schemas')
    if (!schemas || Object.keys(schemas).length === 0) {
      const contentFile = existsSync(resolve(dir, 'content.ts')) ? resolve(dir, 'content.ts') : resolve(dir, cfg.content)
      schemas = pickSingle<SchemaMap>(await loadModule(contentFile, bust), 'schemas') ?? {}
    }
    project.schemas = schemas
    project.content = loadDataDir(resolve(dir, cfg.dataDir), schemas)
    // 约束按约定在 design/constraints.ts（demo.ts 不 import 它：它依赖 core-api，不能进浏览器包）
    project.constraints = demo.constraints ?? pickSingle<Constraints>(demoMod, 'constraints') ?? pickSingle<Constraints>(await loadModule(resolve(dir, cfg.constraints), bust), 'constraints')
    project.components = [...(demo.components ?? []), ...(Array.isArray(demoMod['components']) ? (demoMod['components'] as ComponentDefBase[]) : [])]
  } else {
    const scenesMod = await loadModule(resolve(dir, cfg.scenes), bust)
    if (!scenesMod) throw new Error(`scenes module not found: ${resolve(dir, cfg.scenes)} (or add ${cfg.demo})`)
    project.scenes = pick<{ name: string }>(scenesMod, 'scenes') as Project['scenes']
    if (Object.keys(project.scenes).length === 0) throw new Error(`${cfg.scenes} exports no scenes`)
    const botsMod = await loadModule(resolve(dir, cfg.bots), bust)
    project.bots = pick<Bot>(botsMod, 'bots')
    const contentMod = await loadModule(resolve(dir, cfg.content), bust)
    project.schemas = pickSingle<SchemaMap>(contentMod, 'schemas') ?? {}
    project.content = loadDataDir(resolve(dir, cfg.dataDir), project.schemas)
    project.constraints = pickSingle<Constraints>(await loadModule(resolve(dir, cfg.constraints), bust), 'constraints')
    const compMod = await loadModule(resolve(dir, cfg.components), bust)
    project.components = Array.isArray(compMod?.['components']) ? (compMod!['components'] as ComponentDefBase[]) : []
  }
  // 资产生成器按约定在 forge.ts（规格 data/forge.yaml 经 content.ts 的 schema 校验）
  const forgeMod = await loadModule(resolve(dir, cfg.forge), bust)
  if (forgeMod) {
    const record = (key: string): Record<string, unknown> => {
      const v = forgeMod[key] ?? (forgeMod.default !== undefined && typeof forgeMod.default === 'object' ? (forgeMod.default as ModuleLike)[key] : undefined)
      return v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
    }
    project.forge = { images: record('generators') as Record<string, ImageGen>, audio: record('audioGenerators') as Record<string, AudioGen> }
  }
  project.version++
}

export function getScene(project: Project, name: string): import('@neg/engine').SceneDef {
  const scene = project.scenes[name]
  if (!scene) throw new Error(`unknown scene "${name}"; known: ${Object.keys(project.scenes).join(', ') || '(none)'}`)
  return scene
}

export function defaultSceneKey(project: Project): string {
  return Object.keys(project.scenes)[0] ?? ''
}
