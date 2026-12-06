import { runProbeTwice, type ComponentDefBase, type Probe, type ProbeTwiceResult, type SceneDef } from '@neg/engine'
import type { Bot } from './bots'
import type { Constraints } from './constraints'

/**
 * demo = 某个模块的可运行验收载体：
 * - 浏览器页（Pixi）+ 无头场景（同一 SceneDef）+ probes + bots + 可选设计约束 + 截图参数
 * - `modules` 声明它覆盖哪些引擎模块的公开 API（neg coverage 据此强制 100%）
 */
export interface DemoDef {
  id: string
  title: string
  /** 覆盖的引擎模块名（engine/src/<m>）或包名（'@neg/platform'） */
  modules: string[]
  /** 额外计入 API 覆盖率的源码文件（相对本 demo 目录）。harness demo 用它认领 _shared 里的壳。 */
  includes?: string[]
  /** demo 定义的组件（工具层创建 World 时显式注册 —— tsx 加载的项目与工具层可能持有不同的引擎实例） */
  components?: readonly ComponentDefBase[]
  scene: SceneDef
  /** VisualRegistry（纯数据；类型来自 @neg/render-pixi，core-api 不依赖它） */
  view?: Record<string, unknown>
  bots?: Record<string, Bot>
  probes?: Probe<any>[]
  constraints?: Constraints
  /** 默认截图参数：neg screenshot 不带参数时使用 */
  /** 页面验收指南：应看到什么 / 怎么试（人对照）；功能验收 = probes 在页面里一键跑 */
  guide?: { shouldSee: string[]; try: Array<{ do: string; expect: string }>; notes?: string }
  /** 平衡闭环的标准参数（neg simulate / validate 默认值；design/constraints.ts 的区间以它为依据） */
  /**
   * 平衡闭环的标准参数。metrics = 报告的指标白名单（公开 blackboard 键；ticks 总是有）：不写 = 全部公开键都聚合成列
   * （计时簿记会让 .md 表宽到 180+ 列）。约束用到的指标必须在白名单里，否则 validate 报 actual null
   */
  simulate?: { ticks?: number; runs?: number; bots?: string[]; metrics?: string[] }
  screenshot?: { tick: number; bot?: string; seed?: number; budget?: { maxBatches?: number; minVisible?: number; maxVisible?: number; minColors?: number } }
  /**
   * 压力测试标准参数（neg stress）：level = 负载倍率（页面 ?stress=），seconds = 测量窗口。
   * budget：maxWorkP50Ms / maxWorkP95Ms = 每帧主线程成本（含软件光栅化，真机上界）—— 门禁看它；
   * maxP95Ms / maxP99Ms = 帧节奏（rAF 间隔，只在比"环境基线 × 2"更严时生效）；其余为卡顿帧数与 soak
   */
  stress?: { level?: number; seconds?: number; soak?: number; bot?: string; budget?: { maxP95Ms?: number; maxP99Ms?: number; maxWorkP50Ms?: number; maxWorkP95Ms?: number; maxOver33?: number; maxMemoryGrowthPct?: number; maxNodeGrowth?: number } }
  /** 设计尺寸 */
  viewSize?: { w: number; h: number }
  background?: number
}

export interface DemoProbeReport {
  id: string
  ok: boolean
  probes: ProbeTwiceResult[]
}

/** 跑 demo 的全部 probes，每个跑两遍比对哈希（确定性回归）。 */
export function runDemoProbes(demo: DemoDef, opts: { data?: Record<string, unknown>; seed?: number; components?: readonly ComponentDefBase[] } = {}): DemoProbeReport {
  const probes = demo.probes ?? []
  const components = opts.components ?? demo.components
  const results = probes.map((p) => runProbeTwice(p, { scene: demo.scene, data: opts.data, seed: opts.seed, components, viewSize: demo.viewSize }))
  return {
    id: demo.id,
    ok: results.every((r) => r.a.ok && r.b.ok && r.deterministic),
    probes: results,
  }
}

export function formatDemoProbeReport(report: DemoProbeReport): string {
  const lines = [`[${report.ok ? '✓' : '✗'}] ${report.id}`]
  for (const r of report.probes) {
    lines.push(indent(formatProbe(r.a), '  '))
    if (!r.deterministic) lines.push(`  ⚠ 非确定性：两次哈希不一致 ${r.a.hash} vs ${r.b.hash}`)
    if (r.b.ok !== r.a.ok) lines.push('  ⚠ 两次结果不一致')
  }
  return lines.join('\n')
}

function formatProbe(r: { id: string; ok: boolean; ticks: number; hash: string; assertions: Array<{ ok: boolean; label: string; detail?: string }>; errors: string[] }): string {
  const head = `${r.ok ? '✓ PASS' : '✗ FAIL'}  ${r.id}  (${r.ticks} ticks, hash ${r.hash})`
  const body = [
    ...r.errors.map((e) => `⚠ error: ${e}`),
    ...r.assertions.map((a) => (a.ok ? `✓ ${a.label}` : `✗ ${a.label} — ${a.detail ?? ''}`)),
  ]
  return [head, ...body.map((l) => `  ${l}`)].join('\n')
}

function indent(text: string, pad: string): string {
  return text
    .split('\n')
    .map((l) => pad + l)
    .join('\n')
}
