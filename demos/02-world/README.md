# 02-world — World：ECS / 阶段管线 / 快照回滚 / 存档 / querySolids + probe DSL

覆盖模块：`world`（37 个导出）、`probe`（11 个导出）。

- 浏览器：`neg dev --demo 02-world` → blob 按寿命生灭；每 20 tick `snapshot()`，第 200 tick `restore()` —— 方块们"倒带"一次；静态墙 + 探测器：探测器把 `querySolids`（前方 16 px、只查静态层）当传感器，到墙前变白折返，在左边缘与墙之间巡逻（HUD `probe detects`）；HUD 读 `stats / dump / eventCounts / systems`，并在系统里跑一个嵌套 probe
- 无头：`neg probe --demo 02-world` → `entities` / `query_overloads` / `snapshot_restore_save_load` / `spawn_from_and_solids` / `datastore_and_options` / `probe_dsl` / `rewind_and_pipeline`
- 截图：`neg screenshot --demo 02-world` / `neg visual-diff --demo 02-world --update`

API 覆盖表见文末（由 `neg coverage --write` 生成，同时写入 `api.json`）。

<!-- neg:api:start -->
## API 覆盖（由 `neg coverage --write` 生成，勿手改）

| 模块 | 导出（✓ = 本 demo 触及；多 demo 共同认领的模块这里只显示本 demo 触及的部分） |
|---|---|
| `world` | 37/37：✓ AnyComponentFactory、✓ Collider、✓ ColliderData、✓ ColliderShape、✓ ComponentDef、✓ ComponentDefBase、✓ ComponentDefWithDefaults、✓ ComponentInstance、✓ DataStore、✓ EntityId、✓ EntityTemplate、✓ Position、✓ PositionData、✓ STAGES、✓ SceneDef、✓ SolidInfo、✓ Stage、✓ Store、✓ System、✓ Tag、✓ TagData、✓ Velocity、✓ VelocityData、✓ Visual、✓ VisualData、✓ VisualSpace、✓ World、✓ WorldOptions、✓ WorldSnapshot、✓ WorldStats、✓ componentByName、✓ createWorld、✓ defineComponent、✓ defineScene、✓ defineSystem、✓ isPlainData、✓ registeredComponents |
| `probe` | 11/11：✓ AssertTools、✓ Assertion、✓ Probe、✓ ProbeContext、✓ ProbeResult、✓ ProbeTwiceResult、✓ ScriptedInput、✓ defineProbe、✓ formatProbeReport、✓ runProbe、✓ runProbeTwice |
<!-- neg:api:end -->
