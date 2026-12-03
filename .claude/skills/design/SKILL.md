---
name: design
description: 把一句"想做什么游戏"变成可执行的设计：data/*.yaml + content.ts schema、entities 模板、design/constraints.ts（区间必须有 simulate 依据）、bots 清单。用于开工前或加新机制前。
---

# design —— 设计即数据

neg 里"设计"不是文档，是三类**可执行**的产物。写完后 `neg probe` / `neg validate` 能直接告诉你设计是否自洽。

## 产出清单（缺一不可）

| 产物 | 位置 | 规则 |
|---|---|---|
| 数值 | `data/tuning.yaml`（+ 按需 `levels/*.json`、`sounds.yaml`、`animations.yaml`） | 系统里不出现可调魔法数字，一律 `world.data.get()` |
| schema | `content.ts` 导出 `schemas: SchemaMap`（zod） | 浏览器与无头用同一份校验；`loadProject` 自动套用它，坏数据两侧同时炸 |
| 实体模板 | `data/entities.yaml` | 组件名 = 注册名；demo.ts 导出 `components` 把非内置组件交给工具层 |
| 设计约束 | `design/constraints.ts` 导出 `constraints = defineConstraints(...)` | **区间必须引用真实 `neg simulate` 报告**，note 写数字；`demo.simulate{ticks,runs,bots}` 固定报告参数（区间只在那个 ticks 下成立）；demo.ts **不要 import 它**（它依赖 core-api，不能进浏览器包；loadProject 按约定路径读取） |
| bots | `bots.ts` | 每个 bot 代表一种玩家（乱按 / 会躲 / 站桩）；随机只用 `ctx.rng`；有记忆实现 `reset()` |

## 流程

1. 写下"好玩"的可证伪表述：例如"乱按的玩家中位存活 1–2 分钟；会躲的玩家活得更久；站着不动拿不到道具"。每句话对应一条 `c('metric', { bot, note })`。
2. 先放**占位区间**（写明"待 simulate 替换"），实现 + bot 就位后跑 `/balance` 用真实数据替换。不要先调数值凑区间 —— 先有测量再调参。
3. 列出实体与其组件（Position / Visual / Collider 的 layer·mask / Animator / Emitter / UiRect / Tag），位掩码写清含义（玩家 1、子弹 2、敌人 4、道具 8……）。
4. 列出事件契约：游戏系统发什么事件（`sfx`、`wave`……），probe 用 `eventCount` 对账。

## 红线

- 新模块 / 新导出先登记到 `docs/api.plan.json`（计划书合同）；`neg coverage` 对缺项直接红。

- 约束区间 ≥ `maxTicks` 的阈值会被 `neg validate` 标为**不可证伪**：等于没写。
- 不要用"命中率""受击数"当技能指标，如果所有 bot 都是 N 命即死 —— 那种指标分不出技能（见 99-showcase 的 note）。技能的信号通常是存活时长 / 得分。
- 随机只经 `world.rng.stream(name)`；每个用途一个流名（`spawns`、`particles`、`loot`……）。

参考：`demos/99-showcase/{content.ts,data/*.yaml,design/constraints.ts,bots.ts}`。
