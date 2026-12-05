# 14-audio — Audio：三总线 / 静音 / 手势解锁 / SilentAudio 日志

覆盖模块：`audio`、`@neg/platform`（WebAudio 桥：假 AudioContext 下验证 sounds.yaml → synthAudio → load → 按总线建源）。

- 浏览器：`neg dev --demo 14-audio` → 节拍器每 15 tick 请求一次 tick 音（只有解锁且可听时才脉冲）；四个触控板（空格 / C / V 或点击）触发 jump / coin / hit / blip；三条音量条（master / sfx / music，↑↓ 与 ←→ 调音量，静音变红）；X（按钮 b）切 bgm、Esc / P（按钮 start）静音 sfx。第一次按键 / 点击同时解锁 L0 音频与 AudioContext；壳把 sink 换成 WebAudio 并用 `synthAudio` 生成样本
- 无头：`neg probe --demo 14-audio` → `locked_until_gesture`（无手势：请求全部丢弃、sink 无日志）/ `unlock_and_play`（第一次按键解锁；SilentAudio 日志数 = 播放数；sfx 事件数 = 播放 + 丢弃）/ `mute_volume_bgm`（静音后无 play 日志、音量步进、bgm 交付）/ `audio_api`（BUSES / 默认设置 / 有效音量 / 钳位 / setMuted 同步 / 未解锁的 bgm 只记不交 / SilentAudio 方法 / attachAudio 换 sink）
- 音频计数、bgm、解锁状态都在 blackboard 公开键（进哈希、进快照）；sink 名放私有键（浏览器与无头的哈希一致）
- 截图：`neg screenshot --demo 14-audio` / `neg visual-diff --demo 14-audio --update`

API 覆盖表见文末（由 `neg coverage --write` 生成，同时写入 `api.json`）。

<!-- neg:api:start -->
## API 覆盖（由 `neg coverage --write` 生成，勿手改）

| 模块 | 导出（✓ = 本 demo 触及；多 demo 共同认领的模块这里只显示本 demo 触及的部分） |
|---|---|
| `audio` | 19/19：✓ AudioBridge、✓ AudioLogEntry、✓ AudioOp、✓ AudioSettings、✓ BUSES、✓ Bus、✓ PartialAudioSettings、✓ SilentAudio、✓ attachAudio、✓ audioSettings、✓ audioSinkOf、✓ audioSystem、✓ defaultAudioSettings、✓ effectiveVolume、✓ requestBgm、✓ requestSfx、✓ setAudioBridge、✓ setMuted、✓ setVolume |
| `@neg/platform` | 10/38：· AnalyticsBridge、✓ AudioBridge、✓ AudioBufferLike、✓ AudioBufferSourceLike、✓ AudioContextFactory、✓ AudioContextLike、✓ AudioNodeLike、· BotLike、· CanvasLike、· FixedStepLoop、· FrameTimes、✓ GainLike、· Game、· GameOptions、· InputBridge、· KEY_AXES、· KEY_BUTTONS、· KeyLike、· LifecycleBridge、· ListenerTarget、· PerfStats、· PerfStatsLike、· Platform、· PlatformEnv、· PointerLike、· Renderer、· StorageBridge、· StorageLike、✓ WebAudio、✓ WebAudioOptions、· WebInput、· WebPlatform、· WebPlatformOptions、· WebStorage、· WindowLike、✓ browserAudioContext、· silentAudio、· startGame |
<!-- neg:api:end -->
