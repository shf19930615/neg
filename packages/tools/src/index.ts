/**
 * @neg/tools —— 程序化入口（CLI 与 MCP 的实现细节在这里导出，便于测试）。
 */
export { reportsDir, stamp, writeSimulateReport, writeValidationReport, latestReport, readReport, writeJson } from './reports'
export { diffPng, baselinePath, diffPath, shotName } from './visual-diff'
export { startDevServer, demoUrl } from './dev'
export type { DevServer, DevServerOptions } from './dev'
export { findChromiumExecutable, launchChromium, takeScreenshot, defaultShotPath } from './screenshot'
export type { ScreenshotOptions, ScreenshotResult } from './screenshot'
export { startMcp } from './mcp'
export type { McpOptions } from './mcp'
