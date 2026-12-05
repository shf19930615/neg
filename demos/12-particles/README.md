# 12-particles — Particles：fire / fountain / burst（SoA + 隔离 rng 流）

覆盖模块：`particles`。

- 浏览器：`neg dev --demo 12-particles` → 火焰（rate 来自 tuning）/ 喷泉（预设 rate）/ 烟花底座（rate 0，只手动 emit）；按住发射器可拖动（高亮），空白处 tap 或按空格（按钮 a）在该点放一束烟花，每 90 tick 自动放一次，X（按钮 b）暂停 / 恢复
- 无头：`neg probe --demo 12-particles` → `rate_to_count`（fountain rate 80：29 tick 发 38 粒）/ `first_tick`（80/60=1.33 → 1 粒；出生点 / 初速方向 / age）/ `lifetime_expires`（暂停后最长寿命 84 tick 过后全部归零）/ `burst_tap`（tap + a = 2 束 × 40 粒，位移 ≤ speed·7 tick）/ `drag_emitter`（按下即高亮 14 tick、跟手、抬起恢复）/ `sim_api`（预设 / configOf 记忆化 / 环形缓冲 / 同 seed 逐元素一致 / 半隐式欧拉 / ageOf 钳位）
- 粒子是 SoA `Float32Array`，不进哈希；`particles` 随机流在哈希里 → 同 seed 回放一致（`runProbeTwice`）
- 截图：`neg screenshot --demo 12-particles` / `neg visual-diff --demo 12-particles --update`

API 覆盖表见文末（由 `neg coverage --write` 生成，同时写入 `api.json`）。

<!-- neg:api:start -->
## API 覆盖（由 `neg coverage --write` 生成，勿手改）

| 模块 | 导出（✓ = 本 demo 触及；多 demo 共同认领的模块这里只显示本 demo 触及的部分） |
|---|---|
| `particles` | 9/9：✓ Emitter、✓ EmitterData、✓ PRESETS、✓ ParticleConfig、✓ ParticleSim、✓ configOf、✓ particleCount、✓ particleSystem、✓ particlesOf |
<!-- neg:api:end -->
