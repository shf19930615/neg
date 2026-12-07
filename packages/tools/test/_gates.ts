/**
 * 依赖缺失时的跳过必须"看得见"（外部评审：7 处 skipIf 让 CLI / MCP / stress / ship 在没有 Playwright / 没 build 的机器上"绿着不测"）。
 * - 默认：缺依赖就跳过（本机开发不必先 build 才能跑纯函数测试）；
 * - NEG_STRICT_GATES=1（CI、发布前）：缺依赖直接让整个测试文件失败，说明缺的是什么。
 */
export function gate(ok: boolean, what: string): boolean {
  const strict = process.env['NEG_STRICT_GATES'] === '1'
  if (!ok && strict) throw new Error(`NEG_STRICT_GATES=1：缺少 ${what} —— 这个套件不允许被静默跳过`)
  return !ok
}
