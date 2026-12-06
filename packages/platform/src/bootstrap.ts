import { Rng, Tag, createWorld, hashString, isEmptyInput, type EntityId } from '@neg/engine'
import { FixedStepLoop } from './loop'
import { FrameTimes } from './perf'
import type { Game, GameOptions } from './types'

/**
 * startGame：World + 固定步长循环 + 渲染器 + 可选 bot。
 * - 非确定性模式：ready 后启动 rAF 循环
 * - deterministic：不启动循环，只允许 stepTo(tick)（截图 / 视觉回归）
 * bot 的随机来自独立流（name ^ seed），与无头运行器一致 → 浏览器截图与 Node 运行哈希一致（同一 V8）。
 */
export function startGame(opts: GameOptions): Game {
  const world = createWorld(opts.scene, { seed: opts.seed, data: opts.data })
  const bot = opts.bot ?? null
  const botRng = bot ? new Rng((hashString(bot.name) ^ world.seed ^ 0x9e3779b9) >>> 0) : null
  let over = false
  let frames = 0
  const frameTimes = new FrameTimes()
  // 每帧主线程耗时（模拟 + 渲染器 sync）。帧节奏（rAF 间隔）由浏览器合成器决定 —— 无头软件合成下连一张 2D 画布 fillRect
  // 都只有 30 fps（T3 适合度测试时误当成游戏的问题查了半天）；每帧成本才是引擎 / 游戏能负责的数字
  const workTimes = new FrameTimes()

  const findSelf = (tag: string): EntityId | null => {
    let found: EntityId | null = null
    world.query(Tag, (id, t) => {
      if (found === null && t.value === tag) found = id
    })
    return found
  }

  const step = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      if (bot && botRng) {
        const p = bot.decide(world, findSelf(bot.selfTag ?? 'player'), { rng: botRng, tick: world.tick })
        if (!isEmptyInput(p)) world.setInput(p)
      }
      world.step()
    }
    if (!over && opts.scene.isOver?.(world)) over = true
  }

  const render = (alpha: number): void => opts.renderer.sync(world, alpha)
  const loop = new FixedStepLoop(
    opts.platform,
    (steps, alpha, dt) => {
      frameTimes.push(dt)
      const t0 = opts.platform.now()
      if (steps > 0) {
        // 人类输入：没有 bot 驱动时，每个渲染帧采样一次平台输入（released 指针是一次性的，不能在 steps=0 的帧采样）
        // 曾漏掉这一步：WebInput 监听了键盘 / 指针却没人读 —— 所有 demo 对真人都没反应，而 bot / 脚本输入的检查全部绿
        if (!bot) world.setInput(opts.platform.input.sample())
        step(steps)
      }
      render(alpha)
      frames++
      opts.onFrame?.(game, dt)
      workTimes.pushMs(opts.platform.now() - t0)
    },
    world.fixedDt,
    opts.maxCatchUp ?? 5,
  )

  const ready = (async (): Promise<void> => {
    await opts.renderer.init(opts.canvas)
    // 首帧前让项目上传纹理：曾在 ready 之后才上传 → 每次加载首帧必是品红占位 + texture missing 警告（适合度测试 lights-out 会话）
    opts.beforeFirstRender?.(world)
    render(0)
  })()

  const game: Game = {
    world,
    get over() {
      return over
    },
    ready,
    get frames() {
      return frames
    },
    get running() {
      return loop.running
    },
    step,
    stepTo(tick) {
      loop.stop()
      while (world.tick < tick) step(1)
      render(1)
      return { tick: world.tick, hash: world.hash() }
    },
    render,
    start() {
      loop.start()
    },
    stop() {
      loop.stop()
    },
    reload(data) {
      world.reload(data)
    },
    reloadKey(key, value) {
      world.reload({ ...world.data.toJSON(), [key]: value })
    },
    data() {
      return world.data.toJSON()
    },
    perf: () => frameTimes.stats(),
    work: () => workTimes.stats(),
    perfReset: () => {
      frameTimes.reset()
      workTimes.reset()
    },
  }

  if (!opts.deterministic) void ready.then(() => loop.start())
  return game
}
