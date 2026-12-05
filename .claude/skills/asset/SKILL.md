---
name: asset
description: 资产锻造（ege pixel/audio-asset-forge 的流程移植到 neg）：写 data/forge.yaml 规格 + 生成器（内置或 forge.ts）→ neg assets gen → 探针 / 预算先行（FAIL 不看图）→ Read 联系表 / 波形图目检 → ≤3 轮 → 接入（fetch + decodePng / decodeWav）；延续门禁 keepFrames；neg assets check 核对文件 ↔ 清单 ↔ 生成器。用于给游戏 / demo 造像素图、精灵表、瓦片集、音效、BGM。
---

# asset —— 探针先行，目检在后，产物落盘

ege 的教训：生成脚本游离在类型系统外（`.mjs`、`@ts-nocheck`），校验进不了测试；资产好坏靠人看。neg 的做法：**生成器是 L0 代码**（可单测、确定性、被覆盖率门禁强制），**产物是文件**（PNG / WAV 提交进仓库，任何工具 / 人都能用），**判断好坏的是探针和预算**（不过就不落盘），联系表 / 波形图只负责探针管不到的"丑"。

## 一个资产长什么样

```yaml
# data/forge.yaml（schema `forge` 写在 content.ts，与引擎的 ForgeSpec 同构）
version: 1
seed: 7                       # 一切随机的根：换 seed 只影响吃 rng 的资产
sampleRate: 22050
images:
  - key: hero                 # 小写 / 数字 / _ / -
    file: hero.png            # 落盘到 assets/hero.png
    generator: hero           # 内置：placeholder / frames / tileset；自定义：forge.ts 里的 generators
    w: 16                     # 单帧尺寸；frames > 1 → 横排精灵表（整图 frames × w）
    h: 16
    frames: 6
    keepFrames: 2             # 延续门禁：前 2 帧不许被改动（给角色追加动作时）
    params: { cloak: 0x7c3aed }  # 生成器自定义参数
    budget: { paletteMax: 8 }    # 预算（不给 = 默认：alphaRatio ∈ [0.1, 0.9]、paletteMax 32、帧帧有别）
  - { key: tiles, file: tiles.png, generator: tileset, w: 16, h: 16, params: { cols: 6, rows: 2 }, budget: { alphaMin: 0 } }  # 铺满型必须声明 alphaMin 0
audio:
  - { key: jump, file: jump.wav, generator: jump, seconds: 0.15 }          # 内置配方：jump / pickup / explosion / hurt
  - { key: theme, file: theme.wav, generator: bgm, seconds: 4, loop: true } # bgm：频率吸附 → 无缝循环；bgm 预算
```

自定义生成器放项目根的 `forge.ts`（L0：只用 `@neg/engine` 与 rng）：

```ts
export const generators: Record<string, ImageGen> = {
  hero: ({ spec, rng }) => makeSheet(heroFrames(spec)), // 返回整张图（精灵表）；随机只经 rng → 同 seed 同像素
}
export const audioGenerators: Record<string, AudioGen> = {}   // 可选：自定义音效（返回单声道 Float32Array）
```

## 工作流（每个资产 ≤ 3 轮）

```bash
# 1. 写 / 改规格与生成器，跑：
corepack pnpm neg assets gen --demo <id> --pretty
#    → 每个资产一行 ✓/✗；✗ 就改参数 / 生成器，不要看图（探针 FAIL 时看图是浪费 token）
#    → 全 ✓ 才落盘：assets/*.png|wav + assets/manifest.json（哈希清单）；联系表 / 波形图在 reports/assets/<id>/
# 2. 目检：Read reports/assets/<id>/<key>.contact.png（形态 / 帧序 / 脏边 / 风格）与 <key>.wave.png（爆音 = 平顶、断点 = 纵向突变线、频谱空洞）
#    → 不满意回到 1；满意进入 3
# 3. 接入：浏览器 fetch 文件 → decodePng / decodeWav → TextureStore.fromPixels / fromAtlas、WebAudio.load(key, samples, sampleRate)
#    → 页面 HUD 显示"files N/N match"（文件哈希 = 生成器当前输出）
# 4. 提交：assets/ 与 data/forge.yaml、forge.ts 一起提交；review 图不提交（reports/ 本地产物）
corepack pnpm neg assets check --demo <id>         # 文件 ↔ 清单 ↔ 生成器；exit 1 = 文件被改过 / 没重新 gen / 预算回归
```

MCP：`neg_assets({ action: 'gen' | 'check', demo })` —— gen 直接返回联系表 / 波形图（image）与 JSON 摘要；**先读 `issues`，`ok` 为 true 才看图**。

## 探针与预算（ege 验收表，原样移植）

| 指标 | 图像 | sfx | bgm |
|---|---|---|---|
| alphaRatio（alpha < 128 占比） | ∈ [0.1, 0.9]（铺满型写 `alphaMin: 0`） | — | — |
| paletteSize | ≤ 32（像素风调色板；单资产可在 budget 收紧） | — | — |
| frameDiffs | 每对相邻帧 > 0（没有复制帧） | — | — |
| peak / clipped | — | < 0.98 / 0 | < 0.98 / 0 |
| rmsDb | — | −18 ~ −6 | −23 ~ −12 |
| silenceRatio（\|s\| < 0.001） | — | < 0.30 | < 0.10 |
| loopSeamJump（\|末 − 首\| / peak） | — | 不限 | < 0.1 |
| duration | — | 规格 ±20% | 规格 ±10% |
| maxBytes | 可选 | 可选 | 可选 |

预算失败 → `neg assets gen` **一个文件都不写**（`--force` 才写；那是人的决策）。

## 延续（给已有角色加动作）

一致性由代码保证：一个角色 = 一个生成器 = 一张图集；新动作**追加在同一个生成器里**（旧帧在前、不动）。

1. `keepFrames: n` 声明前 n 帧锁定
2. 改生成器追加帧 → `neg assets gen`
3. 门禁：新图集的前 n 帧与磁盘上的上一版逐像素相同（`sheetDiff`），否则拒绝并提示 `--force`
4. 引擎侧 `AnimationClip` / 帧数同步改；`diff.changed` 里只该出现这个 key

## 无缝循环 BGM（三层保险）

1. **频率吸附**：`loop` 为 true 的资产由 `bgm` 配方 / `synthMelody({ loopSeconds })` 把每个音的频率吸附到 `1/loopSeconds` 的整数倍（信号严格周期化）
2. **首尾包络归零**：attack 从 0 起、release 归零 → 回绕无跳变
3. **探针兜底**：`loopSeamJump < 0.1` 不过就不落盘

配方可调（`params`）：`bpm`、`chords`（频率三元组数组，默认 I-V-vi-IV）。混音后 `normalizeAudio(…, 0.7)`：方波 / 三角波波峰因数低，归一到 0.8 会超出 bgm 的 rmsDb 上限。

## 像素技法（字符画）

16×16 的角色用字符画 + 调色板最直观（15-assets 的 `forge.ts`）：`'.'` 透明、其它字符查表；中轴对称起稿、剪影优先、2~3 色阴影、深色描边；行走 = 腿位交替 + 身体起伏 1px；攻击 = 预备 → 挥出 → 收势。`params` 映射到调色板字符 → 改色只动 yaml。禁止抗锯齿。

## Common Mistakes

| 错误 | 后果 | 正确做法 |
|---|---|---|
| 探针 FAIL 也 Read 图 | 浪费 token | 先看 `issues`，全 ✓ 再看联系表 |
| 铺满型（瓦片 / 背景）不声明 `alphaMin: 0` | 默认预算拒绝"几乎不透明" | `budget: { alphaMin: 0 }` |
| 复制帧凑帧数 | `frameDiffs = 0` 被拒 | 每帧都要有变化（起伏 1px 也行） |
| 改生成器后不重新 gen | `neg assets check` 红：生成器输出 ≠ 清单 | `gen` 后一起提交 |
| 给旧帧"顺手修一修" | 延续门禁拒绝 | 旧帧不动；确认要改就 `--force`（人的决策） |
| `WebAudio.load(key, samples)` 不传采样率 | 22050 Hz 样本按 48000 播，快 2.18 倍 | `load(key, samples, 22050)`（文件用 `decodeWav(bytes).info.sampleRate`） |
| 联系表超 1100px | 看不清 / 抛错 | gen 会自动降倍率；手写 `contactSheet` 时减 scale / 列数 |
| 把 review 图提交进仓库 | 仓库膨胀 | `reports/` 是本地产物，只提交 `assets/` |
| 在生成器里用 `Math.random` | 不确定性 | 只用 `ctx.rng`（每个资产一个独立流：`forgeRng(seed, key)`） |
