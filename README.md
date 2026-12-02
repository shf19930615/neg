# neg

面向 **AI 全自动开发** 的 2D 游戏引擎。三者合并：`ge` 的骨架（无头确定性 L0 + Renderer 接口 + PixiJS + CLI/MCP + 设计约束即代码）、`eg` 的纪律（分层由类型系统 + lint + 反证强制）、`ege` 的主线（**每个模块一个可运行 demo，覆盖该模块全部 API**，由 `neg coverage` 100% 强制）。

```bash
corepack pnpm install
corepack pnpm build
corepack pnpm check                                   # typecheck + lint + 测试 + 45 项分层反证
corepack pnpm neg list demos
corepack pnpm neg probe --all                         # 每个 demo：断言 + 两次哈希一致
corepack pnpm neg coverage                            # 每个模块的公开 API 是否 100% 被其 demo 触及
corepack pnpm neg screenshot --all                    # 确定性截图（Playwright Chromium）
corepack pnpm neg dev                                 # 浏览器里跑 demo（data/*.yaml 热重载）
corepack pnpm neg run --demo 00-smoke --bot spinner --ticks 120 --seed 1   # 无头运行（哈希 = 浏览器截图哈希）
```

Claude Code 通过 `.mcp.json` 的 `neg` server 原生驾驭引擎（`neg_*` 工具，含 `neg_session_*` 文本化调试器）。

- 规则：`CLAUDE.md`
- 蓝图：`docs/ARCHITECTURE.md`
- API：`docs/ENGINE_API.md`

状态：**B0 完成** —— 脚手架、三道防线、全部包、`demos/00-smoke`、浏览器截图哈希 = 无头哈希、pixelmatch 差异 0。
