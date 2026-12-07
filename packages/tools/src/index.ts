/**
 * @neg/tools —— 程序化入口（CLI 与 MCP 的实现细节在这里导出，便于测试）。
 */
export { reportsDir, stamp, writeSimulateReport, writeValidationReport, latestReport, readReport, writeJson, validationGatePath, readValidationGate, writeValidationGate } from './reports'
export { diffPng, baselinePath, diffPath, shotName } from './visual-diff'
export { startDevServer, demoUrl, pageUrl } from './dev'
export type { DevServer, DevServerOptions } from './dev'
export { inRepoProject, repoProjectRoot, externalProject, resolveProject } from './project'
export type { ProjectRef, ProjectKind } from './project'
export { findChromiumExecutable, launchChromium, takeScreenshot, defaultShotPath } from './screenshot'
export type { ScreenshotOptions, ScreenshotResult } from './screenshot'
export { runStress, stressTargets, stressProblems, measureFloor, formatStress, DEFAULT_STRESS_BUDGET } from './stress'
export type { StressOptions, StressResult, StressBudget, StressPerf, SoakResult, StressFloor } from './stress'
export { runShip, formatShip, firstScreenSizes, REAL_DEVICE_CHECKLIST } from './ship'
export type { ShipOptions, ShipResult, ShipEntry, ShipSmoke, ShipProject } from './ship'
export { registerFontCommand, bakeGlyphs } from './font-command'
export { startMcp } from './mcp'
export type { McpOptions } from './mcp'
