# 01-core — Core：数学 / 随机 / 哈希 / 事件 / 时钟 / 层掩码

覆盖模块：`core`（35 个导出）。

- 浏览器：`neg dev --demo 01-core` → 三圈星环（位置由 v2/add/sub/scale/len 算出），跟随者用 `damp` 追逐 ring0，每秒一次 `pulse` 事件；HUD 展示 `tickToSec`、`HashState`/`hashString64`/`stableStringify`、`Accumulator` 的 alpha
- 无头：`neg probe --demo 01-core` → `rng_and_streams` / `event_bus` / `hash_and_state` / `time_and_accumulator` / `math_and_layers` / `orbits_run`（每个 API 一条带数字的断言）
- 截图：`neg screenshot --demo 01-core` / `neg visual-diff --demo 01-core --update`

| 文件 | 作用 |
|---|---|
| `demo.ts` | 场景（orbit / pulse / follower / stats 系统）、`Orbit` 组件 |
| `probes.ts` | core 全部语义的验收 |
| `web/main.ts` | HUD 用 `Accumulator` 节流与 core 哈希展示 |

API 覆盖表见文末（由 `neg coverage --write` 生成，同时写入 `api.json`）。

<!-- neg:api:start -->
## API 覆盖（由 `neg coverage --write` 生成，勿手改）

| 模块 | 导出（✓ = 本 demo 触及；多 demo 共同认领的模块这里只显示本 demo 触及的部分） |
|---|---|
| `core` | 35/35：✓ ALL_LAYERS、✓ Accumulator、✓ EventBus、✓ EventHandler、✓ FIXED_DT、✓ GameEvent、✓ HashState、✓ Layered、✓ Rect、✓ Rng、✓ RngStreams、✓ TAU、✓ Vec2、✓ add、✓ approxEq、✓ clamp、✓ damp、✓ dist、✓ dot、✓ hashString、✓ hashString64、✓ layer、✓ len、✓ lerp、✓ masksMatch、✓ rectContains、✓ rectFromCenter、✓ rectsOverlap、✓ scale、✓ secToTick、✓ sign、✓ stableStringify、✓ sub、✓ tickToSec、✓ v2 |
<!-- neg:api:end -->
