import { STAGES, registeredComponents, type ComponentDefBase, type SceneDef } from '@neg/engine'
import type { Bot } from './bots'
import type { Project } from './project'

/** 供 AI 发现可用 API：scenes / bots / components / systems / stages / data / constraints / templates / probes / demos */

export type ListKind = 'scenes' | 'bots' | 'components' | 'systems' | 'stages' | 'data' | 'constraints' | 'templates' | 'probes' | 'demos'

export interface SceneInfo {
  key: string
  name: string
  systems: Array<{ stage: string; name: string }>
  isOver: boolean
}

function sceneInfo(key: string, scene: SceneDef): SceneInfo {
  return {
    key,
    name: scene.name,
    systems: scene.systems.map((s) => ({ stage: s.stage, name: s.name })),
    isOver: scene.isOver !== undefined,
  }
}

function pickScene(project: Project, sceneKey?: string): SceneDef {
  const key = sceneKey ?? Object.keys(project.scenes)[0]
  if (!key) throw new Error('project has no scenes')
  const scene = project.scenes[key]
  if (!scene) throw new Error(`unknown scene "${key}"; known: ${Object.keys(project.scenes).join(', ')}`)
  return scene
}

export function listProject(project: Project, kind: ListKind, sceneKey?: string): unknown {
  switch (kind) {
    case 'scenes':
      return Object.entries(project.scenes).map(([k, s]) => sceneInfo(k, s))
    case 'bots':
      return Object.values(project.bots).map(botInfo)
    case 'components': {
      const tpl = project.content['entities'] as Record<string, { components: Record<string, unknown> }> | undefined
      const inTemplates = new Set<string>()
      if (tpl) for (const t of Object.values(tpl)) for (const c of Object.keys(t.components)) inTemplates.add(c)
      return registeredComponents().map((d: ComponentDefBase) => ({ name: d.name, builtin: BUILTINS.has(d.name), usedInTemplates: inTemplates.has(d.name) }))
    }
    case 'systems': {
      const scene = pickScene(project, sceneKey)
      return STAGES.flatMap((stage) => scene.systems.filter((s) => s.stage === stage).map((s) => ({ stage, name: s.name })))
    }
    case 'stages':
      return [...STAGES]
    case 'data':
      return Object.keys(project.content)
        .sort()
        .map((k) => ({ key: k, type: project.content[k] === null ? 'null' : Array.isArray(project.content[k]) ? 'array' : typeof project.content[k] }))
    case 'constraints':
      return project.constraints ? project.constraints.rules.map((r) => ({ ...r })) : null
    case 'templates': {
      const entities = project.content['entities'] as Record<string, { components: Record<string, unknown> }> | undefined
      return entities ? Object.keys(entities).sort().map((k) => ({ name: k, components: Object.keys(entities[k]!.components) })) : []
    }
    case 'probes':
      return project.demo?.probes?.map((p) => ({ id: p.id, ticks: p.ticks, description: p.description ?? null })) ?? []
    case 'demos':
      return project.demo
        ? [{ id: project.demo.id, title: project.demo.title, modules: project.demo.modules ?? [], bots: Object.keys(project.demo.bots ?? {}), probes: project.demo.probes?.length ?? 0, constraints: project.demo.constraints?.rules.length ?? 0 }]
        : []
  }
}

const BUILTINS = new Set(['Position', 'Velocity', 'Collider', 'Visual', 'Tag'])

export function botInfo(b: Bot): { name: string; skill: number | null; selfTag: string; hasReset: boolean } {
  return { name: b.name, skill: b.skill ?? null, selfTag: b.selfTag ?? 'player', hasReset: b.reset !== undefined }
}
