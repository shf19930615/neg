# neg ENGINE_API

引擎与工具 API 参考。每个 `## ` 章节可经 MCP `neg_docs({ topic })` 读取。签名以源码为准；本文件按批次补齐（当前：B3）。

## core 数学 core/math

```ts
interface Vec2 { x: number; y: number }
interface Rect { x: number; y: number; w: number; h: number }
const TAU: number
v2(x, y): Vec2                   add(a, b)  sub(a, b)  scale(a, s)  len(a)  dot(a, b)  dist(a, b)
clamp(v, min, max)  lerp(a, b, t)  sign(v)  approxEq(a, b, eps = 1e-9)
damp(current, target, lambda, dt): number   // 帧率无关指数平滑：target + (current - target)·e^(−λ·dt)
rectFromCenter(cx, cy, w, h): Rect  rectContains(r, x, y)  rectsOverlap(a, b)
```

## core 随机 core/rng

```ts
class Rng {                       // mulberry32
  constructor(seed)
  get/set state: number           // 快照 / 回放 / 哈希
  next(): number                  // [0,1)
  range(min, max): number         // [min,max)
  int(min, max): number           // 闭区间；max<min 抛错
  chance(p): boolean  sign(): -1|1  pick<T>(arr): T  fork(): Rng
}
hashString(s): number             // FNV-1a 32
class RngStreams { constructor(seed)  stream(name): Rng  snapshot(): Record<string, number>  restore(snap) }
```

## core 哈希 core/hash

```ts
stableStringify(v): string        // 键排序；NaN/Infinity/-0 保留；函数→fn；undefined 键省略
hashString64(s): string           // 16 hex（两个 FNV-1a 种子）
class HashState { update(n)  updateString(s)  digest(): string }  // 增量；字段间有分隔符
```

## core 事件 core/events

```ts
interface GameEvent<T> { tick: number; type: string; payload: T }
class EventBus {
  constructor(tickFn, logSize = 1024, maxPerTick = 10_000)
  emit(type, payload)             // 只入队
  on(type, handler): () => void   // 返回退订
  onAny(handler): () => void
  flush(): number                 // 派发（含派发期间再发出），写 ring log；超过 maxPerTick 抛错
  pending  recent(n): GameEvent[]  counts(): Record<string, number>  clearLog()
}
```

## core 时间 core/time

```ts
FIXED_DT = 1 / 60   tickToSec(ticks)  secToTick(sec)
class Accumulator { constructor(fixedDt = FIXED_DT, maxCatchUp = 5)  push(dt): number  alpha: number  reset() }
// push 返回本帧步数；单帧 dt 上限 0.25s；追帧超上限丢弃余量；epsilon 防抖动帧漏步
```

## core 层掩码 core/layers

```ts
interface Layered { layer: number; mask: number }
ALL_LAYERS = 0xffffffff  layer(n): number  // 1<<n，0..31
masksMatch(a, b): boolean  // (a.mask & b.layer) && (b.mask & a.layer)
```

## input 输入 input

```ts
BUTTONS = ['a','b','x','y','start','up','down','left','right']
interface InputState { axes; buttons; pressed; released; pointers: PointerState[] }
interface PointerState { id; x; y; down; pressed; released; blockedBy: number | null }
interface PartialInput { axes?: Partial<Axes>; buttons?: Partial<Record<ButtonName, boolean>>; pointers?: PointerInput[] }
zeroInput()  isEmptyInput(p)  clonePartial(p)
class InputManager { set(p)  beginTick()  state  snapshot()  restore(s) }
// set 累积到下一 tick；pointers 整体替换；按住但缺席的指针自动补 released；松开的只留一个 tick
```

## input 手势 input/gesture

```ts
GESTURE_EVENT = 'gesture'
type GestureType = 'tap' | 'longPress' | 'swipe' | 'pinch'
interface GestureConfig { tapTicks: 15; longPressTicks: 30; moveTol: 10; swipeMin: 50 }   // DEFAULT_GESTURE_CONFIG
interface Gesture { type; id; x; y; tick; dx?; dy?; scale? }   // pinch.scale = 当前两指距离 / 起始距离
interface GestureState { tracks: GestureTrack[]; pinchStart: number | null }
emptyGestureState()  recognizeGestures(state, input, tick, cfg?): Gesture[]   // 纯函数，时间基 = tick
gestureSystem(cfg?): System   // pre 阶段：发 'gesture' 事件，本 tick 手势写 blackboard 'gestures'（纯数据，进哈希）
pointersIn(rect, input): PointerState[]   // 按下且未被 UI 阻挡的指针
```

## screen 屏幕适配 screen

```ts
type ScreenMode = 'contain' | 'fitWidth' | 'fitHeight' | 'fixed'   // SCREEN_MODES
interface ScreenFit { mode; canvasW; canvasH; designW; designH; scale; offsetX; offsetY; viewW; viewH }
computeScreen(mode, canvasW, canvasH, designW, designH): ScreenFit   // contain 居中黑边；fitWidth/fitHeight 露出更多；fixed 1:1
canvasToDesign(fit, x, y): Vec2   designToCanvas(fit, x, y): Vec2   // 互逆
safeAreaToDesign(fit, safe | null): Rect   // 钳位到视图；非法 → 整个视图
contentRect(fit): Rect   // 内容在画布上的矩形（画布像素）
```

## ui 界面控件 ui

```ts
interface UiRectData { interactive; ax; ay; ox; oy; w; h; disabled }   // UiRect 组件（锚点 0..1 相对 root）
layoutRect(root, ui): Rect   hitTest(rect, x, y)   layoutUi(world, root)   // 写回 Position = 控件中心
type UiEventType = 'down' | 'up' | 'tap' | 'cancel'   // UI_DOWN/UI_UP/UI_TAP/UI_CANCEL 事件：'ui:down' 等
interface UiEvent { type; id; pointerId; x; y }
dispatchUi(world): UiEvent[]   // 逆 z 命中 → 捕获（pointer.blockedBy = 控件 id）直到抬起；滑出 → cancel
uiSystem(root): System   // pre：布局 + 分发；事件写入 uiEvents(world)（blackboard 私有键 UI_EVENTS_KEY）
buttonApply(state, 'down'|'up'|'cancel', disabled?): clicked   sliderValueAt(state, rect, x): number   toggleApply(state): checked
```

## world 世界 world

```ts
type EntityId = number           // 单调递增，不回收
STAGES = ['pre','sim','post','cleanup']
interface System { name; stage; fn(world, dt) }
interface SceneDef { name; systems; setup?(world); isOver?(world) }
defineComponent<T>(name, defaults)   defineBuiltin<T>(name, defaults)（仅引擎内）
componentByName(name)  registeredComponents()
// 内置：Position{x,y,px,py} Velocity{vx,vy} Collider{shape,w,h,r,layer,mask,static} Visual{key,z,ox,oy,scale,rotation,flipX,space} Tag{value}
class DataStore { has  keys  get<T>(key)（缺则抛） replace(all) toJSON }
defineSystem(stage, name, fn)  defineScene(def)  createWorld(scene, opts)
class World {
  tick  seed  fixedDt  rng  events  data  blackboard  input  setInput(p)
  spawn(...instances)  spawnFrom(template, overrides)  add(id, ...)  remove(id, def)  despawn(id)（延迟）  alive(id)
  get(id, def)  has(id, ...defs)  count(def)  ids()
  query(a, fn)  query(a, b, fn)  query(a, b, c, fn)  query(a, b, c, d, fn)  queryRaw(names, fn)
  querySolids(rect, mask?)       // 与矩形相交的碰撞体（静态+动态）
  step(n = 1)  hash()  snapshot()  restore(s)  save()  load(json)  reload(data)
  dump(names, limit)  stats()  systems()  eventCounts()  recentEvents(n)
  static stages
}
isPlainData(v)                   // JSON 可往返的纯数据（有限数字、无类实例/Map/Set/函数）
// blackboard：键名以 _ 开头 = 私有状态，不进 hash / snapshot / 指标；WorldOptions.components 显式注册项目组件
```

## probe 场景脚本 probe

```ts
defineProbe<S>({ id, description?, seed?, ticks, setup(world): S, inputs?: ScriptedInput[], expect(state, t) })
type ScriptedInput = { f, type:'key', button, phase } | { f, type:'pointer', id, phase, x, y }   // f = 第几步（1 起）
runProbe(probe, { scene, seed?, data?, stopWhen? }): ProbeResult
runProbeTwice(probe, ctx): { a, b, deterministic }
formatProbeReport(r)
interface AssertTools { world; events; eq（纯数据深度比较） near gt gte lt lte between truthy falsy hashEquals noErrors
                        eventCount(type, filter?) countAtLeast countAtMost collisionPairCount(tagA, tagB) }
```

## platform 平台层 @neg/platform

```ts
interface Platform { env; input; storage; audio; analytics; lifecycle; requestAnimationFrame; cancelAnimationFrame; viewSize }
interface InputBridge { sample(): PartialInput  releaseAll() }
interface StorageBridge { get  set  remove }
interface AudioBridge { play(key)  bgm(key|null)  setVolume(bus, v)  mute(bus, m) }
interface AnalyticsBridge { event(name, params?) }   interface LifecycleBridge { onHide(cb)  onShow(cb) }
interface Renderer { init(canvas)  sync(world, alpha)  resize(w, h)  destroy() }
interface Game { world; over; ready; frames; running; step(n?)  stepTo(tick)  render(alpha?)  start  stop  reload(data)  reloadKey(k, v)  data() }
startGame({ platform, scene, renderer, canvas, data?, seed?, bot?, deterministic?, maxCatchUp?, onFrame? }): Game
class FixedStepLoop { constructor(platform, onFrame(steps, alpha, dt), fixedDt?, maxCatchUp?)  start  stop  running  acc }
class WebPlatform implements Platform { constructor(canvas, view, { win?, doc?, storage? })  input: WebInput  storage: WebStorage  destroy() }
class WebInput { attach(win, canvas)  sample()  releaseAll()  keyDown/keyUp/pointerDown/pointerMove/pointerUp  toDesign }
class WebStorage { constructor(storage, prefix = 'neg:') }
KEY_AXES  KEY_BUTTONS  silentAudio
```

## render-pixi 渲染后端 @neg/render-pixi

```ts
type VisualSpec = { type:'circle'; color; radius?; stroke?; strokeWidth? } | { type:'rect'; color; w?; h?; stroke?; strokeWidth? } | { type:'sprite'; texture?; w?; h?; tint? }
// rect 的尺寸优先级：spec.w/h → UiRect.w/h（控件按布局尺寸画）→ Collider → 32×32 默认
type VisualRegistry = Record<string, VisualSpec>
class PixiRenderer implements Renderer { constructor({ visuals, width, height, background?, enableFx?, textures?, resolution? })  sync(world, alpha)  shake(mag, frames)  stats(): RenderStats  resize  destroy }
interface RenderStats { views; visible; batches }   // batches = batch 插件 flush 次数
class TextureStore { solid(color)  checker(key, w, h, c1, c2, cell)  put(key, tex)  get(key)（缺→品红占位并警告一次）  keys()  destroy() }
```

## content 内容层 @neg/content

```ts
type SchemaMap = Record<string, ZodType>
parseYaml(text)  dataKey(filePath, dataDir)  formatZodError(key, err)  validateData(key, value, schemas)（先完整 key 再文件名；无 schema 放行；失败抛带路径错误）
loadYamlFile(file, dataDir, schemas)  loadDataDir(dataDir, schemas)（递归、排序；缺目录 → {}）
// @neg/content/vite
negContent({ schemas? | schemasFor?(file), dataDir? }): Plugin   // *.yaml → 已校验 JSON；热重载事件 neg:content / neg:content-error
```

## core-api 操作层 @neg/core-api

```ts
loadProject(dir): Promise<Project>   reloadProject(p)   getScene(p, name)   defaultSceneKey(p)
// 配置：package.json#neg → neg.json → 默认（demo.ts / src/scenes/index.ts / src/bots/index.ts / src/content.ts / design/constraints.ts / data）
interface Project { dir; name; kind:'demo'|'game'; config; scenes; bots; content; schemas; constraints; demo; version }
runHeadless({ scene, seed?, ticks, bot?, hashEvery?, record?, stopWhen?, eventTail?, data?, onWorld? }): RunResult
replayRecord(scene, record, { stopAtDivergence?, data? }): ReplayResult
interface Bot { name; skill?; selfTag?; decide(world, self, ctx): PartialInput; reset? }
simulate({ scene, bots, botNames, runs?, ticks?, seedStart?, data? }): SimulateResult   summarize(runs)
defineConstraints(name, c => ...)   validateConstraints(constraints, result): ValidationResult（含 unfalsifiable）
runDemoProbes(demo, { data? })   DemoDef { id; title; modules; includes?; scene; view?; bots?; probes?; constraints?; screenshot?; viewSize?; background? }
listProject(p, kind, scene?)   listDemos(root)
computeCoverage(root, { ignoreFile?, today? })  listExports(barrel, options)  scanUsage(files)  writeApiJson(result)  formatCoverage(result)
```

## CLI neg

```
neg list <kind> [--demo|--project]        kind: scenes|bots|components|systems|stages|data|constraints|templates|probes|demos
neg run [--scene] [--seed] [--ticks] [--bot] [--hash-every] [--event-tail] [--record [file]]
neg inspect [--scene] [--seed] [--tick] [--query "Position & Tag"] [--limit] [--bot]
neg replay --file record.json
neg probe [--demo <id> | --all]
neg simulate [--bots a,b] [--runs] [--ticks] [--seed-start]      → reports/<demo>-<stamp>.simulate.{json,md}
neg validate [--report file]                                        退出码 1 = 不通过
neg coverage [--write]                                               退出码 1 = 未达 100%
neg screenshot [--demo <id> | --all] [--tick] [--bot] [--seed] [--out]
neg visual-diff --demo <id> [--update]
neg dev [--port]
```

## MCP 工具 neg_*

```
neg_list(kind, demo?, project?, scene?)      neg_docs(topic?)
neg_run(demo|project, ticks, seed?, bot?, record?)   neg_inspect(sessionId | demo|project, tick, query, bot?)
neg_replay(record | file)   neg_probe(demo | "all")   neg_simulate(bots, runs, ticks)   neg_validate(report?)
neg_coverage(write?)   neg_screenshot(demo, tick?, bot?, seed?) → PNG   neg_visual_diff(demo, update?)
neg_session_open(seed?, bot?) → sessionId   neg_session_step(ticks)   neg_session_input(buttons?, axes?, pointers?)
neg_session_snapshot   neg_session_restore   neg_session_close
```
