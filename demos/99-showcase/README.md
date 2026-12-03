# 99-showcase — 太空射击：全部模块集成 + 设计约束

集成（不认领模块覆盖 —— 每个模块的 API 由各自的 `NN-` demo 负责）：world / input / ui（面板 + 重开按钮 + 音量滑杆）/ collision（子弹×敌人、玩家×敌人、玩家×道具）/ camera（击杀变焦）/ animation（敌人入场、引擎脉冲）/ particles（引擎尾迹、爆炸）/ render（屏幕层 HUD 文本）/ audio（射击·命中·爆炸·道具·bgm）/ assets（占位符精灵）/ content（tuning / entities / animations / sounds 四份 yaml）；tween 在浏览器壳里驱动震屏衰减。

- 浏览器：`neg dev --demo 99-showcase` → WASD/方向键移动，Space/A 开火（按住连发）；grunt / tank / dart 三种敌人一波波下落（dart 会横向追踪）；道具随机位置下落：回血 / 连发 / 三连；HUD 面板显示分数 / 血量 / 波次，`reset` 按钮重开，滑杆调 music 音量；受击闪白 + 震屏（tween 衰减），击杀变焦 + 爆炸粒子
- 无头：`neg probe --demo 99-showcase` → `snapshot_restore_replay`（600 tick → restore → 同输入再 600 tick 哈希相同）/ `gameplay_600`（三波、连发数、击杀、碰撞对、播放 + 丢弃 = sfx 事件数、HUD 文本、zoom 范围）/ `game_over_flow`（必死局面：gameOver、横幅、bgm 停、未解锁全部丢弃、死后不再刷波）/ `powerups_and_ui`（道具刷新、重开按钮 tap、滑杆拖动 → music 音量与填充宽度）
- 平衡闭环：`neg simulate --demo 99-showcase --bots random,dodge,camper --runs 20 --ticks 18000` → `neg validate --demo 99-showcase`（区间来自 2026-12-03 报告：random 中位 59 s、dodge 154 s、所有 bot 最终都会被淹没；见 `design/constraints.ts` 的 note）
- 关键设计：伤害 / 击杀在碰撞求解后的下一 tick 处理（`impacts` 公开键 → 进哈希 / 快照）；闪白 / 变焦 / 无敌闪烁都是 tick 的纯函数；粒子总数与发射累计器分离（累计器进哈希，总数不进）—— 这些是 `snapshot_restore_replay` 能过的前提
- 截图：`neg screenshot --demo 99-showcase` / `neg visual-diff --demo 99-showcase --update`

<!-- neg:api:start -->
## API 覆盖（由 `neg coverage --write` 生成，勿手改）

_集成 demo：不认领模块覆盖（每个模块的 API 由各自的 NN- demo 负责）。_
<!-- neg:api:end -->
