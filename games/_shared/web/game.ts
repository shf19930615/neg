/**
 * 游戏壳 = demos 的壳（mountDemo：canvas + 验收指南面板 + HUD + 页面内跑 probes + window.__neg 句柄）。
 * 不传 api：游戏不认领模块，没有"API 覆盖"面板。
 */
export { mountDemo as mountGame } from '../../../demos/_shared/web/shell'
export type { Shell, ShellOptions, HudRow } from '../../../demos/_shared/web/shell'
