# neg ENGINE_API

引擎与工具 API 参考。每个 `## ` 章节可经 MCP `neg_docs({ topic })` 读取。签名以源码为准；本文件按批次补齐（当前：B5）。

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
stableStringify(v): string        // 键排序；NaN/Infinity 保留、-0 = 0（JSON 可往返：快照 / 存档后哈希不变）；函数→fn；undefined 键省略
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
interface InputState { axes; buttons; pressed; released; pointers: PointerState[]; mouse: HoverState | null }
interface PointerState { id; x; y; down; pressed; released; blockedBy: number | null }
interface HoverState { x; y }                                              // 悬停位置（设计坐标）：没有按下的鼠标 / 离开画布 = null；不产生边沿
interface PartialInput { axes?: Partial<Axes>; buttons?: Partial<Record<ButtonName, boolean>>; pointers?: PointerInput[]; mouse?: HoverState | null }
zeroInput()  isEmptyInput(p)  clonePartial(p)                              // isEmptyInput：mouse 给了（含 null）也算指令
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
gestureTrackOf(world, id): GestureTrack | undefined   // 按住中的指针轨道：longPressFired = 已识别长按；一帧之内的快速点击算 tap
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
interface UiRectData { interactive; ax; ay; ox; oy; w; h; disabled; parent? }   // UiRect 组件（锚点 0..1 相对 root）；parent = 容器（不给 = 根；键不写就不进哈希）
layoutRect(root, ui): Rect   hitTest(rect, x, y)   layoutUi(world, root)   // 写回 Position = 控件中心；根按锚点，容器递归排子项（先父后子）；spawn 完可立刻调
// 容器 = 带 UiBox 的 UiRect：UiRect.parent 指向它的实体由它排版（子项顺序 = 实体 id），自身锚点不生效；父不存在 / 不是容器 / 成环 → 子项退回扁平
type UiAlign = 'start' | 'center' | 'end' | 'stretch'   type UiJustify = 'start' | 'center' | 'end' | 'between' | 'around'
interface UiBoxLayout { dir: 'row' | 'col'; gap; padX; padY; align: UiAlign; justify: UiJustify; lineGap?; wrap? }   // UiBox 组件；wrap = 主轴放不下就换行（网格）
layoutChildren(box, items: {w,h}[], opts, mainLimit?): Rect[]   // 纯排版：内容区 = box − padding；align 作用在交叉轴（单行相对容器，stretch 写回尺寸），justify 作用在每行主轴
// 滚动容器 = UiBox + UiScroll：子项沿主轴无界排、整体上移 offset；contentH 按子项自动算；uiClipRect(world, id) = 实体所在视口（dispatchUi 不命中滚出去的控件，渲染层用它裁剪）
interface UiScrollData { contentH; offset; threshold }   // UiScroll 组件（threshold = 判定拖动的位移）
scrollClamp(offset, contentH, viewH): number   scrollBy(scroll, dy, viewH): number   // 钳进 [0, max(0, contentH − viewH)]；手指向下拖 = offset 减少
type UiEventType = 'down' | 'up' | 'tap' | 'cancel' | 'move'   // UI_DOWN/UI_UP/UI_TAP/UI_CANCEL/UI_MOVE 事件：'ui:down' 等
interface UiEvent { type; id; pointerId; x; y; dx?; dy?; x0?; y0? }   // dx/dy（相对上一 move，接管后第一个相对按下点）与 x0/y0 只有 move 带
dispatchUi(world): UiEvent[]   // 逆 z 命中 → 捕获（pointer.blockedBy = 控件 id）直到抬起；滑出 → cancel
// 滚动：按下点在 UiScroll 视口里的手势，移动超过 threshold = 拖动 → 目标是子控件就先给它 cancel、捕获转给容器（发 down），之后每次移动发 move；抬起时拖过 = cancel
// 没有滚动容器的手势与以前完全一致（不发 move）
uiSystem(root): System   // pre：布局 + 分发 + move → offset（滚了就再布局）；事件写入 uiEvents(world)（blackboard 私有键 UI_EVENTS_KEY）
buttonApply(state, 'down'|'up'|'cancel', disabled?): clicked   sliderValueAt(state, rect, x): number   toggleApply(state): checked
interface UiButtonData { group?; toggle?; value?; selected; pressed }   // UiButton 组件：group = 单选组（互斥）；toggle = 点一下翻转；都不给 = 普通动作按钮
uiWidgetsSystem(): System   // pre，放 uiSystem 之后：pressed 跟 down/up；tap → selected（单选 / 开关）并发 UI_CHANGE（'ui:change'）；uiChanges(world) 读本 tick 的
interface UiChangeEvent { type: 'change'; id; pointerId; group?; value? }
stepClamp(value, dir: 1|-1, min, max, step): number   pagerWindow(total, perPage, page): { page; pages; start; count }
```

## spatial 空间索引 spatial

```ts
class SpatialHash { constructor(cellSize = 64)  size  cellCount  clear()  insert(id, minX, minY, maxX, maxY)  query(minX, minY, maxX, maxY, out?): EntityId[]  queryCircle(x, y, r, out?) }  // 每.tick 重建；查询去重、首次出现顺序
class StaticGrid { constructor(cellSize = 64)  size  count  add(id, bounds: Rect)  remove(id)  has(id)  query(rect, out?)  clear()  rebuild() }  // 静态体常驻；World.statics 自动维护
```

## collision 碰撞检测 collision

```ts
COLLISION_EVENT = 'Collision'
type CollisionPhase = 'begin' | 'stay' | 'end'
interface CollisionPayload { a; b; phase; nx; ny; depth; pair; sensor }   // a < b；法线 a → b（end 时为 0）；depth 穿透深度；sensor = 任一方是触发区（Collider.sensor）
interface Shape { shape: 'aabb' | 'circle'; w; h; r }   interface PlacedShape extends Shape { x; y }   interface Manifold { nx; ny; depth }
overlap(a: PlacedShape, b: PlacedShape): Manifold | null   // AABB-AABB 最小平移轴；圆-圆；AABB-圆（法线一律 a → b）
shapeContainsPoint(s, px, py): boolean   pairKey(a, b): string
type PairMap = Map<string, [EntityId, EntityId]>   collisionPairs(world): PairMap   // 上一 tick 的配对表
solveCollisions(world): PairMap   // World.step 在 post 之后自动调用（WorldOptions.collision = false 可关）；
                                  // 宽相 SpatialHash + 掩码双向匹配 + 跳过静态-静态 / 传感器-传感器 → 窄相 → 对比上一 tick 发 begin / stay / end
// 射线（方向不必归一化：maxDist / dist / t 都按"方向的长度"计，单位向量 = 像素；传感器不算几何；起点在形状内 → t = 0、法线 = −方向）
interface Ray { x; y; dx; dy; maxDist }   interface RayHit { id; dist; x; y; nx; ny }   // nx / ny = 表面法线，指向射线来的一方
rayAabb(ray, cx, cy, w, h): { t; nx; ny } | null   rayCircle(ray, cx, cy, r): { t; nx; ny } | null   // 形状层原语（slab 法 / 二次方程）
raycast(world, ray, mask?): RayHit | null   // 最近命中（实心体：静态 + 动态）：激光瞄准 / 视线 / 落点探测
raycastAll(world, ray, mask?): RayHit[]    // 全部命中，按距离升序（穿透武器 / 链式闪电）
```

## physics 角色控制器 physics

```ts
interface CharacterControllerOptions { width; height; coyoteTime; jumpBufferTime; jumpCutMultiplier; skin; mask; bisectIterations? }
DEFAULT_CHARACTER_OPTIONS = { width: 20, height: 30, coyoteTime: 0.1, jumpBufferTime: 0.1, jumpCutMultiplier: 0.45, skin: 0.01, mask: ALL }
interface MoveResult { position; velocity; collided; grounded; hittingWall; hittingCeiling }
                           // hittingWall / hittingCeiling / collided 只在本 tick 真的被挡住（走到离障碍 skin 处）时为 true：
                           // 障碍比这一 tick 要走的还远 → 整步、速度不归零（曾离墙 2 px 内就 hittingWall 并把速度归零）
const CharacterState   // 组件：{ grounded, hittingWall, hittingCeiling, coyote, buffer, drop } —— 控制器 mirror() 写入，进哈希
class CharacterController2D {
  constructor(world, entityId, opts?)   // 绑定实体的 Position / Velocity；障碍来自 world.querySolids（扫掠路径范围）
  position  velocity  grounded  hittingWall  hittingCeiling  inCoyoteWindow  hasQueuedJump  coyoteTimeLeft  jumpBufferTimeLeft  dropTimeLeft
  setPosition(x, y)  setVelocity(vx, vy)  queueJump()  releaseJump()  tryJump(impulse): boolean  mirror()
  dropThrough(time = 0.15)   // ↓+跳：接下来 time 秒内单向平台（Collider.oneWay）不阻挡 → 掉下去；站在实心平台上只是普通一跳
  state(): CharacterStateData   restore()   // 镜像的纯数据形态（逐位一致）/ world.restore() 之后用它回填控制器（对象不在快照里）；queueJump / tryJump 放在 move() 之前（mirror 在 move 末尾刷新）
  move(dx, dy, dt?): MoveResult   // 轴分离扫掠：X 再 Y；AABB 精确连续、圆精确接触；不穿透；无阻挡时不退让
                                  // 单向平台（Collider.oneWay）：只在下落时从上方阻挡；横向穿过、向上顶穿、落回站住
                                  // 另一轴的相交范围 = 角色半尺寸 + 障碍半尺寸（贴边不算）；dy = 0 也探地（站在边缘外 1 px 不算 grounded）
}
class TopDownController2D { constructor(world, entityId, { radius, skin, mask })  move(dx, dy): MoveResult & { moved } }   // 单向平台不阻挡（俯视没有"上"）；对 AABB 四个方向都停在 skin 处（向左 / 向上曾把半径加错侧）

// 移动平台：数据驱动的路径跟随体 + 自动带走站在上面的动态碰撞体；路径是绝对世界坐标，进度 / 停留 / 方向 / 本 tick 速度都是组件状态（进哈希、随快照回滚）
interface MovingPlatformData { points: [x, y][]; speed; mode: 'loop' | 'pingpong'; wait; dist; pause; dir; vx; vy }   // loop = 首尾相连的闭环；pingpong = 到两端反向并在端点停 wait 秒
const MovingPlatform   // 组件：实体还要有 aabb Collider（非 static）—— 角色控制器扫掠到它就会被挡
platformSystem(): System   // 放进场景（pre 阶段）：推进路径 + 带走乘坐者；角色控制器在 sim 阶段再相对新位置做自己的扫掠
advancePlatforms(world, dt?): number   // 同一件事的函数形态（返回移动了的平台数）：需要自己排顺序时直接调
interface PlatformInfo { id; vx; vy }   platformUnder(world, entityId, tolerance?): PlatformInfo | null   // 实体脚下的移动平台与本 tick 速度：起跳时 ctrl.setVelocity(vx + pl.vx, vy + pl.vy) 继承
// 乘坐者 = 脚底离平台顶面 ≤ 2 px 且横向重叠的动态碰撞体（不含静态体 / 传感器 / 其他平台）；引擎不解析"平台把乘坐者挤进墙"，由关卡设计保证路径净空
```

## tilemap 瓦片地图 tilemap

```ts
isSolidTile(cell, { test?, layer? }): boolean   // 单个格子值（含翻转位）是否实心；默认非空即实心
FLIP_H = 0x80000000  FLIP_V = 0x40000000  FLIP_D = 0x20000000  GID_MASK = 0x1fffffff
interface TiledMap { width; height; tileWidth; tileHeight; layers: TiledLayer[]; tilesets: TiledTileset[]; animations: Record<number, TileAnimation> }  // 纯数据，可进快照
parseTiledMap(json, opts?: ParseOptions): TiledMap   // 幂等；只支持正交 + 单图集；外链图集须给 firstgid；结构错误抛错
gidOf(cell)  flipsOf(cell): { h; v; d }  gidRange(map): [min, max]
solidGrid(map, opts?: SolidOptions): boolean[]   // 选中图层 OR；默认非空即实心
mergeSolidRects(grid, width, height, tileWidth, tileHeight): Rect[]   // 贪心合并；Rect 的 x/y 是左上角
buildTileColliders(map, opts?: SolidOptions & { layer?; mask? }): ColliderSpec[]   // 喂 spawnFrom 时 Position = (x + w/2, y + h/2)
tileAnimationFrame(anim, timeMs): number   tileSourceRect(ts, localId): Rect   tileRangeOf(map, view, margin?): TileRange
const TileLayer   // 组件 { map: data key; layer: 图层名; z; palette } —— render-pixi 的 TileLayerViews 据此画瓦片
```

## camera 相机 camera

// render-pixi 多相机：非主相机各渲染进 RenderTexture 贴到屏幕层视口（不依赖 GL viewport/scissor）；多相机时剔除取所有相机可见集合的并集（不剔除）
```ts
interface CameraEntry { id; cam: CameraData }
interface CameraSet { cameras: CameraEntry[]; active: CameraEntry | null; size: number }
camerasOf(world): CameraEntry[]              // 优先级降序、同优先级按 id 升序（确定性）
cameraSet(world): CameraSet                  // 表现层：主相机直接画，其余相机各渲染进自己的视口
activeCamera(world): CameraEntry | null      // = camerasOf(world)[0]
const Camera   // 组件 { x; y; zoom; vx; vy; vw; vh（归一化视口）; priority; target: EntityId; smooth; bounds: Rect | null }
cameraFollow(cam, tx, ty, dt)   // 指数平滑，帧率无关；smooth 0 = 硬跟随；稳态滞后 = 速度 / smooth
clampCamera(cam, viewW, viewH)  // 钳在 bounds 内（含视口与缩放）；边界比视图小 → 居中
worldToScreen(cam, viewW, viewH, x, y)  screenToWorld(...)  // 互逆
cullRect(cam, viewW, viewH): Rect  viewportRect(cam, viewW, viewH): Rect
activeCamera(world): { id; cam } | null   // 优先级最高者
cameraSystem(viewW, viewH): System   // pre：跟随 + 钳位
```

## tween 补间 tween

```ts
easings: Record<string, (t) => number>   EASE_NAMES: string[]   // 31 种：linear + 10 族 × In/Out/InOut
interface TweenSpec { target: Record<string, number>; to; duration; delay?; repeat?; yoyo?; ease?; onComplete? }
class Tween { done  progress  pause()  resume()  kill()  gate: () => boolean; state(): TweenState; setState(s) }
interface TweenState { id; from: Record<string, number>; started; elapsed; done; paused; finishedTick }
interface TweenSnapshot { tick; tweens: TweenState[] }                  // JSON 可往返的纯数据
class TweenManager { active  to(spec): Tween  sequence(...tweens)   // 前者完成后下一 tick 才开始
                    parallel(...tweens)  update(dt)  killAll()
                    snapshot(): TweenSnapshot  restore(s) }           // world.restore() 之后调 restore(s)：活动 tween 的内部状态与目标值回到那个时刻（同一管理器实例内；只保留最近 256 个 tween 的回滚能力）
// 放 blackboard `_` 私有键（闭包不进哈希）；被插值对象每 tick 镜像进组件
// ── 纯函数轨道（T11）：值完全由 (轨道, 时刻 t) 决定 —— 用 world.tick 算 t 就是确定性的，起点 tick 进 blackboard → save / load 天然一致，不需要回填任何对象
interface TweenTrack { from; to; duration; delay?; repeat?; yoyo?; ease? }      // 标量轨道（TweenSpec 是对象字段的）
sampleTween(track, t): number   tweenFinished(track, t): boolean                 // 与 Tween 共用同一段遍历节奏（traverse）；repeat = Infinity 永远不完成
```

## animation 帧动画 animation

```ts
interface Clip { frames: number; fps: number; loop: boolean }          // 纯数据；clip 表放 world.data.get('animations'): Record<string, Clip>
interface AnimatorData { clip: string; frame: number; t: number（帧计时）; playing: boolean; speed: number; done: boolean }
const Animator = defineComponent<AnimatorData>('Animator', …)             // demo 必须把它放进 components
ANIM_END_EVENT = 'anim:end'                                               // payload { id, clip }；非循环动画播完那一刻只发一次
clipDuration(clip): number                                                // 秒；fps ≤ 0 → 0
advanceAnimator(a, clip, dt): boolean                                    // true = 帧变化或刚播完；非循环停在末帧并 done=true、playing=false
playAnimator(a, clipName)                                                 // 切换 / 重播（t=0、frame=0、done=false、playing=true）
animationSystem(): System                                                 // sim 阶段推进全部 Animator
// 帧边界带 1e-9 容差：15 × (1/15) 在浮点里可能是 0.9999999，不容差会晚 1 tick 换帧
```

## particles 粒子 particles

```ts
interface ParticleConfig { rate; life: [number, number]; speed: [number, number]; angle: [number, number]（度）; gravity: { x; y }; size: [number, number]; color: [number, number]（0xRRGGBB）; additive: boolean; max: number }
PRESETS: { fire  fountain  burst }                                         // fire / burst 为加色
interface EmitterData { preset: string; rate: number（<0 = 用预设）; active: boolean; config?: Partial<ParticleConfig> }
const Emitter = defineComponent<EmitterData>('Emitter', …)              // config = 逐字段覆盖预设（绿色爆炸 / 向下火花…）：可选键，不写不进哈希；复用同一个对象
configOf(e): ParticleConfig                                               // 记忆化：同参数 / 同一个 config 对象 → 同一个配置对象（系统据此判断"配置没变"）
class ParticleSim {                                                       // SoA Float32Array；每个发射器一个
  x  y  vx  vy  life  maxLife  size0  count  maxParticles
  emit(px, py, n, rng)                                                    // 环形缓冲：满了覆盖最老的
  update(dt)                                                              // 半隐式欧拉；到期用末尾粒子覆盖（确定性）
  ageOf(i)                                                                // 0 = 刚出生 … 1 = 即将消失；越界 / 无寿命 → 1
}
particlesOf(world): Array<{ id; sim; cfg }>                               // 表现层读取
particleCount(world): number                                                   // 当前粒子总数（私有键 _particlesCount：表现态，不进哈希）
particleSystem(): System                                                  // sim 阶段；rate 累计器在 _particleAcc；rng 流 'particles'（进哈希）；blackboard 'particles' = 总数
// 粒子坐标 / 总数不进哈希（表现态）；随机流与发射累计器（公开键 particleAcc）进哈希 → 同 seed 回放时发射一致、restore 后相位不漂移
```

## render 渲染帧 render

```ts
interface TextData { text: string; size: number; color: number; dx: number; dy: number }   // dx/dy 相对 Position 的偏移
const Text = defineBuiltin<TextData>('Text', …)   // 内置组件；VisualSpec / VisualRegistry 也定义在这里（纯数据），render-pixi 重导出
type ItemSpace = 'world' | 'screen'
interface FrameItem { id; key; z; x; y（含插值、Visual 偏移、Text 偏移）; rotation; scaleX; scaleY; space; text?; textSize; textColor; tint?; alpha? }
//   Visual.tint / Visual.alpha：逐实体着色 / 透明度（可选键：不写不进哈希）—— 受击闪白、无敌变色、淡出不靠换 key 与缩放
//   VisualSpec.sprite = { type:'sprite'; texture?; w?; h?; tint? }：尺寸 = spec.w/h → UiRect → 纹理原尺寸（不看 Collider）× Visual.scale
//   VisualSpec.bitmapText = { type:'bitmapText'; color?; scale?; align?: 'left'|'center'|'right'; font? }：内容来自 Text 组件，字形来自位图字体（font = 字体表里的名字，不写 = 内置 3×5；不依赖系统字体）
FONT_WIDTH = 3  FONT_HEIGHT = 5  FONT_GAP = 1  FONT_LINE_GAP = 2
FONT_3X5: Record<string, readonly number[]>                             // 数字 / 大写字母（小写映射上去）/ 常用标点；每字形 5 行 × 3 位（左 = 4）
MISSING_GLYPH                                                              // 字模里没有的字符（中文…）画的空心框
glyphRows(ch): readonly number[] | null   hasGlyph(ch): boolean
bitmapTextSize(text): { w; h; lines }                                      // 字模像素（未乘 scale）；支持 \n
bitmapTextPixels(text): Array<[x, y]>                                      // 铺成点亮像素（测试 / 自绘）
// ── 数据驱动的位图字体（T11）：像素字模（rows）或 BMFont 图集（atlas）；data/fonts.yaml → parseFontFile → 壳的字体表（mountDemo({ fonts })）
interface BitmapFont { name; w; h; gap; lineGap; rows?: Record<string, string[]>; upperMap?; atlas?: { texture; lineHeight; base; glyphs: Record<string, AtlasGlyph> } }
interface AtlasGlyph { x; y; w; h; xoff; yoff; xadv }   PIXEL_ON = '#*1'   BUILTIN_FONT_NAME = '3x5'   BUILTIN_FONT   // 内置 3×5 也是 BitmapFont
fontGlyphRows(font, ch): string[] | null   fontGlyph(font, ch): AtlasGlyph | null   fontHasGlyph(font, ch): boolean   hasGlyph(ch)   // 内置 3×5
glyphAdvance(font, ch)   fontLineHeight(font)   fontTextSize(font, text): { w; h; lines }   fontTextPixels(font, text): Array<[x, y]>   // 图集字体对 fontTextPixels 抛错（字形是纹理）
missingRows(font): string[]   glyphTextureKey(font, ch): '<字体名>/<字符>' | '<纹理键>/<字符>'   fontAtlasRects(font): { key; x; y; w; h }[]   // 喂 TextureStore.fromAtlas
parseFontFile(data): Record<string, BitmapFont>                              // data/fonts.yaml（@neg/content 的 FontFile schema 校验后）；结构不对抛错并指出哪个字体
parseBmFont(text): BmFontFile { size; lineHeight; base; pages; glyphs }       // BMFont .fnt 文本格式（AngelCode）；没有 page 行抛错
bmFontToFont(name, bm, texture): BitmapFont                                   // texture = 图集在 TextureStore 里的键
interface FrameStats { total; visible; culled; world; screen; texts（可见条目里带 Text 的） }
buildFrame(world, cam | null, viewW, viewH, alpha = 1, margin = 64): { items; stats }
//   世界层：位置点不在 cullRect(cam) ± margin 内 → culled；屏幕层：全部保留；cam 为 null → 视口矩形 = 画布
//   items 按 z 升序、同 z 按 id 升序
sortKey(z, id): number                                                    // 单键排序：z 优先、id 次之
compareItems(a, b): number
```

## audio 音频 audio

```ts
BUSES = ['master', 'sfx', 'music'] as const      type Bus
interface AudioBridge { play(key, bus?)  bgm(key | null)  setVolume(bus, v)  mute(bus, m) }   // L0 权威定义；SilentAudio / platform WebAudio 都满足（platform 重导出）
interface AudioSettings { volume: Record<Bus, number>; muted: Record<Bus, boolean> }   PartialAudioSettings（attachAudio 用）
defaultAudioSettings()                            // master 1 / sfx 0.8 / music 0.5，都不静音
effectiveVolume(settings, bus)                    // master × bus；任一静音 → 0；钳位 [0,1]
class SilentAudio implements AudioBridge { log: AudioLogEntry[]  plays(key?)  entries(op)  clear() }   // 无头 / 测试：只记日志
attachAudio(world, sink, settings?)               // 场景 setup：换 sink + 设初始设置（三条总线全部同步给 sink）
setAudioSink(world, sink)  audioSinkOf(world)  audioSettings(world)  setVolume(world, bus, v)  setMuted(world, bus, m)
requestSfx(world, key, bus = 'sfx')               // 入队；audioSystem 在本 tick 末尾处理
requestBgm(world, key | null)                     // null = 停；同 key 不重复交付
audioSystem({ autoUnlock? }): System               // 放 systems 最后：首次按钮 / 指针按下解锁；有效音量 0 或未解锁 → 丢弃
// 公开键（进哈希 / 快照）：audioPlayed audioDropped bgm audioUnlocked audioVolume audioMuted；私有键 _audio（sink / 队列）
// 浏览器壳：ready 后 setAudioBridge(world, platform.audio) 并 platform.audio.load(key, synthAudio(spec), 22050)（必须给采样率：AudioContext 通常 48000，不重采样会快 2.18 倍）
```

## assets 资产 assets

```ts
interface AssetEntry { key; file; bytes? }   interface AssetManifest { version; images: AssetEntry[]; audio: AssetEntry[] }
validateManifest(manifest, { files? }): ManifestIssue[]      // kind: bad-version / bad-key（小写 + / 分组）/ duplicate-key / unknown-ext（png；wav·ogg·mp3）/ missing-file / bad-bytes；非对象抛错
interface PixelBuffer { w; h; data: Uint8ClampedArray }      // RGBA，与 ImageData 同构
createPixels(w, h, fill?)  fillPixels  getPixel  setPixel(buf, x, y, color, alpha = 255)  getAlpha  hashPixels（FNV-1a → 8 hex）  pixelsEqual
makePlaceholder(spec: { w; h; kind: 'checker' | 'noise' | 'sprite'; colors: [c0, c1]; cell? }, rng): PixelBuffer   // 同 seed 同哈希
sliceSheet(sheet, frameW, frameH, { margin?, spacing? }): PixelBuffer[]          // 规则网格切帧
packAtlas(items: { key; w; h }[], { maxW = 256; maxH = 256; padding = 1 }): { w; h; rects: AtlasRect[]; overflow }   // 货架打包，码元序稳定
atlasOverlaps(rects): Array<[key, key]>              // 空 = 合法
synthAudio({ seconds; kind: 'sine' | 'square' | 'saw' | 'noise'; freq; decay?; volume?; sampleRate? }, rng?): Float32Array   // noise 需 rng；volume ≤ 1 永不削波
analyzeAudio(samples, sampleRate): { samples; seconds; peak; rms; clipped }    // clipped = |s| ≥ 1 的样本数
encodeWav(samples, sampleRate): Uint8Array          wavInfo(bytes): { sampleRate; channels; bits; dataBytes }   // PCM 16 位单声道
interface StorageBridge { get  set  remove  keys?() }   // L0 权威定义；platform 重导出
class MemoryStorage { get set remove keys() size clear() }   class PrefixStorage(inner, prefix) { get set remove keys() }   // 键前缀隔离；inner 无 keys → []
// ---- 锻造管线（B9，ege forge 的流程移植到 L0）----
crc32(bytes)   encodePng(buf): Uint8Array   decodePng(bytes): PixelBuffer   // 零依赖：逐行滤波 0–4 + 定长哈夫曼 LZ77；解码支持 stored / fixed / dynamic，校验每块 CRC
deflateZlib(bytes)   inflateZlib(bytes, maxOut = 64 MiB)     // 通用 zlib（stored / fixed / dynamic）；输出超过 maxOut 抛错（解压炸弹）
PNG_MAX_DIMENSION = 4096   PNG_MAX_PIXELS = 1 << 24   INFLATE_MAX_OUTPUT = 64 << 20
// decodePng：IHDR 的 w / h 一读完就按上限判（外部交付的文件不可信，页面里也解码）；像素数据的 inflate 输出不得多于 IHDR 推出的长度
hashBytes(bytes)     // = hashPixels(data)：文件清单的哈希
probeImage(buf, { frameW? }): { w; h; alphaRatio; paletteSize; frameDiffs; bbox }     // 透明 = alpha < 128；frameDiffs = 相邻帧差异比例
checkImageBudget(probe, { alphaMin = 0.1; alphaMax = 0.9; paletteMax = 32; frameDiffMin; maxBytes }?, bytes?): string[]   // 空 = 通过；铺满型写 alphaMin: 0
contactSheet(bufs, { scale = 4; cols = 5; labels = true }): PixelBuffer   // 棋盘底 + 最近邻放大 + 序号；≤ 1100px 否则抛错
sheetDiff(old, new, { frameW; frames }): { perFrame; allIdentical }        // 延续比对：旧帧逐像素不变
composeAtlas(sources: Map<key, PixelBuffer>, atlas): PixelBuffer           // 按打包结果合成整张图集
// 音频
synthMelody(notes: { freq; seconds; kind; volume?; slideTo?; decay? }[], { sampleRate?; loopSeconds?; attack?; release? }, rng?): Float32Array
//   loopSeconds → 频率吸附到 1/loop 的整数倍（无缝循环）；首尾包络归零；noise 需要 rng
mixAudio(tracks, gains?)   normalizeAudio(samples, peak = 0.8)   filterLowpass(samples, a)   resampleAudio(samples, from, to)   // 线性插值（WebAudio 用）
decodeWav(bytes): { info: WavInfo; samples: Float32Array; data: Uint8Array }   // 按块遍历；data = PCM 字节（哈希用）
AUDIO_BUDGETS { sfx; bgm }   checkAudioBudget(analysis, budget = sfx, bytes?): string[]
//   peakMax 0.98；rmsDb sfx −18~−6 / bgm −23~−12；silenceMax 0.30 / 0.10；loopSeamMax bgm 0.1；seconds ±20% / ±10%
waveformImage(samples, { width = 1024; height = 640 }): PixelBuffer   // 上 2/3 波形（中线填充）+ 下 1/3 频谱（64 对数频带）
// 规格 → 产物
interface ForgeSpec { version: 1; seed; sampleRate?; images: ImageAssetSpec[]; audio: AudioAssetSpec[] }
interface ImageAssetSpec { key; file; generator; w; h; frames?; params?; budget?: ImageBudget; keepFrames? }   // frames > 1 = 横排精灵表；keepFrames = 延续门禁
interface AudioAssetSpec { key; file; generator; seconds; loop?; role?: 'sfx' | 'bgm'; params?; budget? }
type ImageGen = ({ spec, rng }) => PixelBuffer      type AudioGen = ({ spec, rng, sampleRate }) => Float32Array
FORGE_GENERATORS { placeholder; frames; tileset }   AUDIO_GENERATORS { jump; pickup; explosion; hurt; bgm }   makeSheet(frames)   forgeRng(seed, key)
validateForgeSpec(spec): string[]     // key 在 images / audio 各自内唯一（图片与音效可以同名）；key 非法时错误信息带规则
runForge(spec, { imageGens?; audioGens?; review? }): ForgeResult   // 生成 → 探针 → 预算 → PNG / WAV 字节 → 哈希 → 清单 / 联系表 / 波形图
//   ForgeResult { images: GeneratedImage[]; audio: GeneratedAudio[]; manifest: ForgeManifest; ok; issues }   任何问题都进 issues（不抛错）
// ---- 外部文件资产（B10）：人 / 生图模型交付的源文件走同一条管线 ----
ImageAssetSpec += labels?: string[]（帧序语义，长度 = frames）  author?  license?      AudioAssetSpec += author?  license?
interface FileImageParams { src; scale?; quantize?; key?; tolerance?; trim? }   interface FileAudioParams { src; trimDb?; fade?; normalize? }
// generator: file —— 图像 decodePng → keyColor → trimPixels → scalePixels → quantizePalette；音频 decodeWav → 重采样 → trimSilence → fadeEdges → normalizeAudio
type ImageGenContext = { spec; rng; loadFile? }   type AudioGenContext = { spec; rng; sampleRate; loadFile? }   ForgeOptions.loadFile?: (src) => Uint8Array
//   没有 loadFile（无头场景）→ FileSourceUnavailable → ForgeResult.skipped（不是问题）；有 loadFile 但源文件缺失 → issues（带 key）
//   GeneratedImage / GeneratedAudio / ForgeManifestEntry 带 source: 'generated' | 'file'、src?、author?、license?、labels?
scalePixels(src, w, h): PixelBuffer                 // 区域平均 + alpha 加权；整数放大 = 最近邻
quantizePalette(src, colors): { buf; palette }      // 中位切分减色（透明保持；像素风不做抖动）
keyColor(buf, color, tolerance = 0): PixelBuffer    // 抠底色       trimPixels(buf): { buf; x; y; w; h }   // 裁到不透明包围盒
trimSilence(samples, thresholdDb = -40, pad = 0.002, sampleRate): Float32Array   fadeEdges(samples, seconds, sampleRate): Float32Array
diffManifests(previous, next): { added; changed; removed; unchanged }     checkForgeManifest(manifest, files: { key; hash; bytes }[]): string[]
```

## world 世界 world

```ts
type EntityId = number           // 单调递增，不回收
STAGES = ['pre','sim','post','cleanup']
interface System { name; stage; fn(world, dt) }
interface SceneDef { name; systems; setup?(world); isOver?(world) }
defineComponent<T>(name, defaults)   defineBuiltin<T>(name, defaults)（仅引擎内）
componentByName(name)  registeredComponents()
// 内置：Position{x,y,px,py} Velocity{vx,vy} Collider{shape,w,h,r,layer,mask,static,oneWay?,sensor?}（oneWay = 单向平台，sensor = 触发区：只发事件）Visual{key,z,ox,oy,scale,rotation,flipX,space} Tag{value}
class DataStore { has  keys  get<T>(key)（缺则抛） replace(all) toJSON }
defineSystem(stage, name, fn)  defineScene(def)  createWorld(scene, opts)
class World {
  tick  seed  fixedDt  rng  events  data  blackboard  input  setInput(p)
  statics: StaticGrid   spatialCellSize   indexStatic(id)   // 静态碰撞体常驻索引
  spawn(...instances)  spawnFrom(template, overrides)  add(id, ...)  remove(id, def)  despawn(id)（延迟）  alive(id)
  // 写入时校验：组件数据必须 JSON 可往返 —— NaN / Infinity / 函数 / 类实例 / Map / Date / 循环引用直接抛错并指出位置（曾静默进快照 → restore 后失真）
  get(id, def)  has(id, ...defs)  count(def)  ids()
  query(a, fn)  query(a, b, fn)  query(a, b, c, fn)  query(a, b, c, d, fn)  queryRaw(names, fn)   // 最多 4 个组件：多了抛错（曾静默丢弃第 5 个）
  querySolids(rect, mask?)       // 与矩形相交的实心体（静态走索引 + 动态扫描；不含传感器）—— 控制器 / raycast 用它
  queryColliders(rect, mask?)    // 同上但含传感器（触发区）："这个范围里有什么"的查询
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
runProbe(probe, { scene, seed?, data?, stopWhen?, viewSize? }): ProbeResult   // viewSize 默认 400×300（runDemoProbes 传 demo.viewSize）
runProbeTwice(probe, ctx): { a, b, deterministic }
formatProbeReport(r)
interface AssertTools { world; events; eq（纯数据深度比较） near gt gte lt lte between truthy falsy hashEquals noErrors
                        eventCount(type, filter?) countAtLeast countAtMost collisionPairCount(tagA, tagB)
                        visibleAtLeast(n, label)  visibleBelow(n, label)  frameStats(): FrameStats }   // 绘制成本的无头代理：buildFrame 的可见条目数
```

## platform 平台层 @neg/platform

```ts
interface Platform { env; input; storage; audio; analytics; lifecycle; requestAnimationFrame; cancelAnimationFrame; now(); viewSize }   // now() = 单调时钟（ms，与 rAF 时间戳同源）：只给表现层度量（每帧成本），逻辑层禁用
interface InputBridge { sample(): PartialInput  releaseAll() }
interface StorageBridge { get  set  remove }
interface AudioBridge { play(key, bus?)  bgm(key|null)  setVolume(bus, v)  mute(bus, m) }
class FrameTimes { constructor(capacity = 1200)  push(dtSeconds)  pushMs(ms)  reset()  stats(): PerfStats{ samples; seconds; fps; p50; p95; p99; max; mean; over16(> 17 ms); over33(> 40 ms) } }   // startGame 每个渲染帧记录 rAF 间隔
startGame({ ..., beforeFirstRender?: (world) => void })   // renderer.init 之后、首帧 render(0) 之前：在这里上传纹理，首帧不会是品红占位（壳：mountDemo({ beforeFirstFrame, settle })）
Game.perf()   // 帧节奏：rAF 间隔的环形缓冲（FrameTimes）—— 由浏览器合成器节流（无头软件合成下空画布也只有 30 fps），只能相对环境基线解读
Game.work()   // 每帧成本：固定步进 + 渲染器 sync 的主线程耗时（Platform.now 在 rAF 回调首尾各读一次）—— 引擎 / 游戏能负责的数字；neg stress 的门禁看它
Game.perfReset()   // 清空两个缓冲，开一个新测量窗口
// 浏览器壳 @neg/shell（packages/shell；demos / games / 仓库外项目同一份，样式 `@neg/shell/style.css`）：mountDemo = mountGame(demo, view, opts: ShellOptions) → Shell { game, platform, input, storage, renderer, textures, canvas, hudLoop, restart, fit }
// ShellOptions.fonts：名字 → BitmapFont（data/fonts.yaml 经 parseFontFile）→ bitmapText 视图按 spec.font 取；ShellOptions.fit：false | 'down'（默认：视口 / 列比画布小时按比例缩小，纯 CSS）| 'both'（?fit=1：放大到填满，resize / orientationchange 重算）；?fit=0 固定像素。applyFit(canvas, w, h, mode) 单独可用
// 页面契约（neg screenshot / stress / ship 依赖）：<canvas id="game">、window.__neg.{ isReady, stepTo(tick), stats(), perf(), work(), renderer }；可选节点 #guide / #hud / #api
mountDemo(demo, view, { ..., settle?: () => Promise<void> | void })   // 页面异步就绪（fetch assets/ 换入文件纹理等）：window.__neg.isReady 等它做完 → 截图 / 压力测试不会观测到半成品
mountDemo(demo, view, { ..., onFrame?: (ctx: { world; game; renderer; stats; dt }) => void })   // 每个渲染帧之后：震屏衰减、tween 驱动的表现放这里（不必再自己开第三个 rAF 循环）
class WebAudio implements AudioBridge { constructor({ context?, volume?, muted? })  unlock(): Promise<boolean>（用户手势里调）  load(key, samples, sampleRate?)（与 ctx 不同就线性重采样）  play(key, bus)  bgm(key|null)  setVolume  mute  ready  state  played  keys()  destroy() }
  // 增益图 source → bus gain → master gain → destination；unlock 前 load 暂存；音量 0 / 静音 / 未解锁不建源。WebPlatform 在首次 keydown / pointerdown 自动 unlock
interface AnalyticsBridge { event(name, params?) }   interface LifecycleBridge { onHide(cb)  onShow(cb) }
interface Renderer { init(canvas)  sync(world, alpha)  resize(w, h)  destroy() }
interface Game { world; over; ready; frames; running; step(n?)  stepTo(tick)  render(alpha?)  start  stop  reload(data)  reloadKey(k, v)  data() }
startGame({ platform, scene, renderer, canvas, data?, seed?, bot?, deterministic?, maxCatchUp?, onFrame?(game, dt)?, beforeFirstRender? }): Game   // onFrame(game, dt)：dt = 本渲染帧间隔（秒）
class FixedStepLoop { constructor(platform, onFrame(steps, alpha, dt), fixedDt?, maxCatchUp?)  start  stop  running  acc }
class WebPlatform implements Platform { constructor(canvas, view, { win?, doc?, storage? })  input: WebInput  storage: WebStorage  destroy() }
class WebInput { attach(win, canvas)  sample()  releaseAll()  keyDown/keyUp/pointerDown/pointerMove/pointerUp  toDesign }   // 没按下的 pointermove 也采样 → sample().mouse（悬停位置，设计坐标）；离开画布 → null
class WebStorage { constructor(storage, prefix = 'neg:') }
KEY_AXES  KEY_BUTTONS  silentAudio
```

## render-pixi 渲染后端 @neg/render-pixi

```ts
type VisualSpec = { type:'circle'; color; radius?; stroke?; strokeWidth? } | { type:'rect'; color; w?; h?; stroke?; strokeWidth? } | { type:'sprite'; texture?; w?; h?; tint? }
                  | { type:'nineSlice'; texture?; w?; h?; left; top; right; bottom; margin?; tint? }   // 九宫格（NineSlicePlane）：四边不拉伸、中间拉伸；尺寸 = spec.w/h → UiRect + 2×margin → 纹理原尺寸；改 UiRect 尺寸原地改 width/height，不重建
                  // 尺寸：rect = spec.w/h → UiRect → Collider → 默认；sprite = spec.w/h → UiRect → 纹理原尺寸（不看 Collider）；最终 × Visual.scale。文字内容变化只改 Text.text，不重建视图
// Visual.tint：sprite / circle / nineSlice = 自己；rect = Graphics（与填充色相乘，不给 = 白）。
// uiClipRect(world, id) 非空的屏幕空间条目用视口矩形当 mask（纯矩形 → Pixi 走 scissor，不多 flush）；滚动列表靠它裁剪
// 遮罩 Graphics 挂在屏幕层但 visible = false：Pixi 在引用计数归零（用它的视图都销毁）时会把 renderable 翻回 true，不藏起来就是一块白布
                  | { type:'text'; font?; color?; size?; w?; h?; anchor? }   // 内容 / 字号 / 颜色来自 Text 组件；anchor 0.5 居中（默认）、0 左上（HUD）
// rect 的尺寸优先级：spec.w/h → UiRect.w/h（控件按布局尺寸画）→ Collider → 32×32 默认
type VisualRegistry = Record<string, VisualSpec>
class PixiRenderer implements Renderer { constructor({ visuals, width, height, background?, enableFx?, textures?, resolution?, tiles? })  sync(world, alpha)  shake(mag, frames)  stats(): RenderStats  resize  destroy
                      cullMargin = 96（Infinity = 关闭剔除）  tiles: TileLayerViews  particleViews: ParticleViews
                      rebuilds: number }   // 视图被销毁重建的累计次数（首建不计）：帧动画 / 变色 / 改文字都不该让它增长 —— 同类型规格之间复用显示对象（精灵换纹理、矩形原地重画、文字原地改）
// bitmapText 规格：每个字形一张 3×5 最近邻纹理（按字符缓存）+ tint；内容变了只重排精灵，不走 canvas 栅格化
interface RenderStats { views; visible; culled; texts; batches }   // visible / culled / texts 来自 buildFrame；batches = batch 插件 flush 次数
class ParticleViews { constructor(parent)  sync(world): drawn  size  destroy() }   // 每个发射器一个 Graphics；加色用 BLEND_MODES.ADD（v7 里是 1，不是 2）
class TextureStore { solid(color)  checker(key, w, h, c1, c2, cell)  put(key, tex)  get(key)（缺→品红占位并警告一次）  keys()  destroy()
                    fromPixels(key, buf: PixelBuffer, scale = 1)（L0 像素 → 纹理；scale > 1 最近邻放大）
                    fromAtlas(key, buf, rects)（整张图集上传一次，按矩形切子纹理：key = rect.key） }
PixiRenderer.refresh()   // 纹理在首帧后才就位（如 fromPixels 在 ready 之后）：销毁缓存视图，下一帧重建
PixiRenderer.resize(w, h)   // 改视口（横竖屏 / 窗口缩放）：画布与"剔除 / 相机视口 / 瓦片范围"用的尺寸一起改；viewport 读当前值。
                            // 只改渲染器 —— 逻辑层的视口（tuning.view / uiSystem 的 root）是数据，由壳 / 游戏自己 reloadKey；仓库里还没有把窗口 / 方向变化接到它的壳代码
class TileLayerViews { sync(world, viewW, viewH): { layers; tiles }  pooled  texturedTiles  reset() }   // TileLayer 实体 → 按相机范围画瓦片（精灵池）
// tileset.image 指向的纹理已上传 → 贴图瓦片：键 = 文件名去扩展名（terrain.png → terrain，整张精灵表按 tileSourceRect 切）或 terrain_<本地 id>（sliceSheet 的帧）；
// 都没有 → 调色板纯色（DEFAULT_TILE_PALETTE / TilePalette）。纹理晚到时 PixiRenderer.refresh() 会让它重新布局
// PixiRenderer：活动相机的中心 / 缩放应用到世界层（屏幕层不动）；多相机视口合成未实现
```

## content 内容层 @neg/content

```ts
type SchemaMap = Record<string, ZodType>
parseYaml(text)  dataKey(filePath, dataDir)  formatZodError(key, err)  validateData(key, value, schemas)（先完整 key 再文件名；无 schema 放行；失败抛带路径错误）
loadDataFile(file, dataDir, schemas)（.json 直接解析）  loadYamlFile(...)  loadDataDir(dataDir, schemas)（递归读 yaml + json、排序；缺目录 → {}）
// @neg/content/vite
negContent({ schemas? | schemasFor?(file), dataDir? }): Plugin   // *.yaml → 已校验 JSON；热重载事件 neg:content / neg:content-error
// data 下有 schema 的 *.json（如 levels/peak01.json）同样校验 + 热重载（改写成虚拟模块，绕开 vite:json 的二次解析）；没有 schema 的 JSON 交给 vite
```

## core-api 操作层 @neg/core-api

```ts
loadProject(dir): Promise<Project>   reloadProject(p)   getScene(p, name)   defaultSceneKey(p)
// 配置：package.json#neg → neg.json → 默认（demo.ts / src/scenes/index.ts / src/bots/index.ts / src/content.ts / design/constraints.ts / forge.ts / data）
interface Project { dir; name; kind:'demo'|'game'; config; scenes; bots; content; schemas; constraints; forge: { images; audio } | null（forge.ts 的 generators / audioGenerators）; demo; version }
runHeadless({ scene, seed?, ticks, bot?, hashEvery?, record?, stopWhen?, eventTail?, data?, onWorld? }): RunResult
replayRecord(scene, record, { stopAtDivergence?, data? }): ReplayResult
interface Bot { name; skill?; selfTag?; decide(world, self, ctx): PartialInput; reset? }   // PartialInput 合并语义：省略的字段保持上一次；给了字段就一定应用（false / 0 是指令）—— isEmptyInput 只看有没有字段，isIdleInput 才看有没有按住
generateAssets(project, { outDir?; reviewDir?; force? }): GenResult   // runForge（loadFile 读 raw/）→ 来源政策（file 资产必须 license）→ 延续门禁（keepFrames）→ 写 PNG / WAV / manifest.json / 联系表与波形图；有问题默认不写
checkAssets(project, { outDir? }): CheckResult   // 读文件解码 → 对清单哈希 → 重跑生成器对文件 → 预算；多余文件也列出；raw 源变了会点名
importAsset(project, { src; key; w?; h?; frames?; labels?; scale?; quantize?; keyColor?; trim?; seconds?; loop?; trimDb?; normalize?; fade?; author?; license }): ImportResult
//   源文件 → raw/<key>.<ext> + data/forge.yaml 条目（新增或替换同 key；保留注释 / 旧 budget / keepFrames）；不碰 assets/（之后 gen）
writeAssetBrief(project, { outDir }): BriefResult   // 给美术 / 音效师的交付合同：<key>.md + <key>.reference.png + README.md 索引
simulate({ scene, bots, botNames, runs?, ticks?, seedStart?, data?, metrics? }): SimulateResult   summarize(runs, metrics?)
// metrics = 公开 blackboard 键的白名单（ticks 总是有）：报告只聚合这些列（swarm-arena 180+ 列 → 56 列）；约束用到白名单外的指标 → validate 报 actual null
defineConstraints(name, c => ...)   validateConstraints(constraints, result): ValidationResult（含 unfalsifiable）
// unfalsifiable：ticks_* 的阈值落在 maxTicks 之外；*_rate 的阈值整个落在 [0, 1] 之外（比例恒在 0–1）
// ── 平衡闸门（裁决是要提交的文件）────────────────────────────────────────────
constraintsFingerprint(constraints)   contentFingerprint(content)       // 规则（含 note）/ world.data 的稳定哈希
buildValidationGate(v, result, { constraints; content; report }): ValidationGate
checkValidationGate(gate | null, { constraints; content; result; standard: { ticks; runs } }): string[]   // 问题列表，空 = 通过
// ValidationGate = { demo; report; maxTicks; runsPerBot; pass; unfalsifiable; constraints; content; results[]; runs: { bot: 前 2 局终局哈希 } }
// neg validate --write-gate 把它写成 <project>/design/validate.json；vitest 对账：pass、两个指纹、按标准参数现场跑 2 局的哈希
// —— 改区间 / note / yaml / 逻辑 / bot 行为，任何一处都会红，必须重跑 neg simulate + neg validate --write-gate
// 规则带 bot = 只看该序列；不带 bot = 对该指标的每个 bot 序列都必须成立（场景级不变量）；没有该指标的序列不参与
Probe.inputs: readonly ScriptedInput[] | ((world) => readonly ScriptedInput[])   // 函数 = setup 之后按世界求值（格子中心要从 tuning / 关卡算时用）；setup 或函数抛错 → errors['setup: …']
runDemoProbes(demo, { data?, seed?, components? })   DemoDef { id; title; modules; includes?; components?; scene; view?; bots?; probes?; constraints?; simulate?: { ticks; runs; bots; metrics?: string[] }; screenshot?: { tick; bot?; seed?; budget?: { maxBatches?; minVisible?; maxVisible?; minColors? } };
                        stress?: { level?; seconds?; soak?; bot?; budget?: { maxP95Ms?; maxP99Ms?; maxWorkP50Ms?; maxWorkP95Ms?; maxOver33?; maxMemoryGrowthPct?; maxNodeGrowth? } }; viewSize?; background?;   // stress = T4 标准参数；预算默认 34 / 50 / 8 / 17 / 0 / 30% / 0
listDemos(root)   listGames(root)   // games/<name>/demo.ts（pnpm new 脚手架产出；与 demo 同一份 DemoDef 契约，modules 为 []）
                        guide?: { shouldSee: string[]; try: Array<{ do; expect }>; notes? } }   // 页面验收指南：壳渲染成面板；功能验收 = probes 在页面里一键跑（runProbeTwice）
// loadProject 对 demo：schemas 取 content.ts；constraints 取 design/constraints.ts（demo.ts 不 import 它）；数据套 zod 校验
listProject(p, kind, scene?)   listDemos(root)   // 运行时 barrel 校验：packages/core-api/test/barrels.test.ts（Object.keys = 静态 value 导出）
computeCoverage(root, { ignoreFile?, planFile?, today? })  listExports(barrel, options)  scanUsage(files)  readDemoMeta(file)  readPlan(file)
writeApiJson(result)  writeReadmeTables(result)  formatApiTable(demo)  formatCoverage(result)
// 计划符合性：docs/api.plan.json 承诺的导出必须存在（或写 renamed / notes）；有 bots 的 demo 必须有 design/constraints.ts（constraintsExempt 可带理由豁免）
```

## CLI neg

```
neg list <kind> [--demo|--project]        kind: scenes|bots|components|systems|stages|data|constraints|templates|probes|demos
neg run [--scene] [--seed] [--ticks] [--bot] [--hash-every] [--event-tail] [--record [file]]
neg inspect [--scene] [--seed] [--tick] [--query "Position & Tag"] [--limit] [--bot]
neg replay --file record.json
neg probe [--demo <id> | --all]
neg simulate [--demo] [--bots a,b] [--runs] [--ticks] [--seed-start]   默认 = demo.simulate；→ reports/<demo>-<stamp>.simulate.{json,md}
neg simulate --all                                                   每个 demo 按各自的 demo.simulate 跑（批次闸门用）
neg validate [--demo] [--report file] [--write-gate]                  退出码 1 = 不通过或有不可证伪阈值；--write-gate：通过的裁决写成 design/validate.json（闸门）
neg validate --all [--write-gate]                                   每个有 constraints 的 demo 对最新报告验证；缺报告也算失败
neg coverage [--write]                                               退出码 1 = 未达 100% / 计划缺项 / 有 bots 无 constraints；--write 同时写 api.json 与 README 的 API 覆盖表
neg screenshot [--demo <id> | --all] [--tick] [--bot] [--seed] [--out]   健康：无 JS 错误、色数 ≥ 8 且墨水比 ≥ 0.5%、demo.screenshot.budget（Pixi batches / visible）；不健康退出码 1
neg visual-diff --demo <id> [--update] [--baseline-dir <dir>]   先过健康检查再比对基线（默认 <reportsDir>/baseline；--baseline-dir 另指定一套：CI 的 Linux 基线与开发机不混用）
neg assets gen [--demo|--project] [--out dir] [--review-dir dir] [--no-review] [--force]   data/forge.yaml → assets/*.png|wav + manifest.json；目检图默认 reports/assets/<id>/；有问题退出码 1 且不写
neg assets check [--demo|--project] [--out dir]                 文件 ↔ 清单 ↔ 生成器；exit 1 = 被改过 / 没重新 gen / 预算回归 / 缺 license
neg assets import <src.png|wav> --as <key> [--demo|--project] [--w --h --frames --labels] [--no-scale] [--quantize n] [--key 0xRRGGBB] [--trim] [--seconds --loop --trim-db --normalize --fade] --author --license
                                                            登记人 / 生图模型交付的源文件：复制到 raw/ + 改 forge.yaml（游戏代码只认 key）
neg assets brief [--demo|--project] [--out dir]                交付合同（尺寸 / 帧序 / 预算 / 来源 / 参考图），默认 reports/assets/<id>/brief
neg init <dir> "<title>"                                  仓库外的独立项目：pnpm new 同一套模板 + package.json（@neg/* 用 pnpm link: 指回引擎仓库，依赖钉版本）+ vite.config.ts + tsconfig ×3 + vitest / eslint 配置 + 闸门对账测试；之后在 <dir> 里 pnpm install → pnpm validate → pnpm check
--project <dir>                                         任何命令：任意项目目录（仓库内 demos|games/<id> 按多页项目处理；仓库外用目录自己的 vite.config.ts，页面 index.html，报告落 <dir>/reports）。screenshot / visual-diff / stress / ship / dev 都认
neg font bake --font "SimSun" --size 12 --chars "中文得分" --as zh12 [--demo <id>]   # 无头 Chromium 从系统字体烘焙像素字模 → data/fonts.yaml（rows）；空字形退出 1
neg font import <file.fnt> --as <name> --license <许可> [--demo <id>]                   # BMFont（.fnt 文本）→ 图集字体（fonts.yaml 的 atlas）+ 页图片走资产管线（raw/ + forge.yaml → neg assets gen）；neg font list
neg new <name> "<title>"                                  脚手架 games/<name>（demo / bots / probes / view / content / forge / constraints / web / tests / FRICTION.md）
neg list games                                             用引擎做的游戏
neg dev [--games] [--port]                                 demos（5173）或 games（5174）的 vite dev server
neg stress [--demo <id> | --all] [--games] [--level n] [--seconds s] [--soak s] [--bot name]
                                                            T4（demo.stress 给标准参数；?stress=L 放大负载）。门禁看**每帧成本**（Game.work + gl.finish：固定步进 + 同步 + 软件光栅化）
                                                            p50 ≤ 8 / p95 ≤ 17 ms、成本 > 40 ms 的帧数 ≤ maxOver33；**帧节奏**（rAF）先量环境基线（同一浏览器里的空画布），只要求
                                                            p95 / p99 ≤ max(预算, 基线 × 2)。--soak：强制 GC 后的堆 + 场景树增长（前 / 后半段：池填满 ≠ 泄漏）。
                                                            软件光栅化的成本是真机上界，节奏不是 60 fps 证据。退出码 1 = 超预算 / JS 错误
neg ship [--demo <id> | --all] [--games] [--out dir] [--max-kb n] [--no-build] [--no-smoke]
                                                            T5：vite 生产构建 → 每个入口首屏字节（html + 入口脚本静态 import + modulepreload + css）→ 用 Chromium 加载构建产物
                                                            （0 JS 错误 / 0 加载失败 / 与无头哈希对照）→ 打印真机清单。退出码 1 = 超预算 / 冒烟失败
--game <id> / --games（全局）                              对 games/<id> 而不是 demos/<id>：probe / simulate / validate / screenshot / visual-diff / stress / ship / assets 都认
                                                            （--games 须与 --all 连用：单独给会报 "provide --demo <id> / --game <id> or --all"；单个游戏用 --game <id>）
neg dev [--port]
```

## MCP 工具 neg_*

```
neg_list(kind, demo?, project?, scene?)      neg_docs(topic?)
neg_run(demo|project, ticks, seed?, bot?, record?)   neg_inspect(sessionId | demo|project, tick, query, bot?)
neg_replay(record | file)   neg_probe(demo | "all")   neg_simulate(bots, runs, ticks)   neg_validate(report?)
neg_coverage(write?)   neg_screenshot(demo, tick?, bot?, seed?) → PNG   neg_visual_diff(demo, update?)
neg_assets(action: gen | check, demo | project, force?)   // gen 返回 JSON 摘要 + 联系表 / 波形图（image）：先读 issues，ok 才看图
neg_stress(demo, level?, seconds?, soak?)                // T4：每帧成本 p50/p95/p99 + 帧节奏（含环境基线 floor）+ 掉帧 / 卡顿 + soak；ok=false 列出超预算项
                                                            // @neg/tools 另导出纯函数 stressProblems({ perf, work, floor, budget, soak })（门禁规则，可不开浏览器单测）与 measureFloor(browser, w, h)
neg_ship(demo?, games?, maxKb?)                           // T5：生产构建 + 首屏字节 + 构建产物冒烟 + 真机清单
// 所有带 demo 的工具也接受 game（games/<id>）；neg_list(kind="games")
neg_session_open(seed?, bot?) → sessionId   neg_session_step(ticks)   neg_session_input(buttons?, axes?, pointers?)
neg_session_snapshot   neg_session_restore   neg_session_close
```
