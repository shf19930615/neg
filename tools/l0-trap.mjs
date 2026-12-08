/**
 * L0 运行时陷阱（vitest 的 setupFiles，只挂在 l0 测试工程上，见 vitest.config.ts）。
 *
 * eslint 与 tsc 认的是"写法"：字面拼写，加上已知的间接写法（globalThis / 别名 / 逗号运算符 / eval / async…）。
 * 字符串拼接出来的动态访问（obj['rand' + 'om']()）仍然拦不住 —— 这里兜住"真的被执行到"的那一部分：
 * 测试进程里 Math.random() / Date.now() / 无参 new Date() 一旦是从模拟层源码调进来的（packages/engine/src、
 * packages/content/src、demos 与 games 的逻辑文件），当前用例判失败并给出调用位置。
 *
 * 不改变这些函数的行为（记录之后照常调用原实现）：vitest、依赖库、工具层自己用墙钟不受影响，只看调用栈的归属。
 * 诚实边界：只覆盖测试跑到的路径；没被测到的间接写法仍然只能靠 review。
 */
import { afterAll, afterEach, beforeEach } from 'vitest'

/** 这条路径是不是"模拟层源码"（逻辑代码，不是 web 入口 / 测试 / vite 配置 / design / 依赖） */
export function isSimSource(path) {
  const p = String(path).replace(/\\/g, '/')
  if (p.includes('/node_modules/')) return false
  if (p.includes('/packages/engine/src/') || p.includes('/packages/content/src/')) return true
  const m = /\/(demos|games)\/(.*)$/.exec(p)
  if (!m) return false
  const rest = m[2]
  return !/(^|\/)web\//.test(rest) && !/(^|\/)test\//.test(rest) && !/\.test\.ts$/.test(rest) && !/(^|\/)vite\.config\.ts$/.test(rest)
}

/** 从一段调用栈里找出第一帧落在模拟层源码上的位置（没有 → null）。栈帧行形如
 *    at fn (D:\a\b\x.ts:10:5) / at fn (file:///D:/a/b/x.ts:10:5) / at /home/x/a/b/x.ts:10:5 / at async fn (...) */
export function simFrameOf(stack) {
  for (const line of String(stack).split('\n')) {
    const norm = line.replace(/\\/g, '/')
    // Windows 盘符路径，或 POSIX 路径（可带 file://）。曾只认 [A-Za-z]:/ —— Linux CI 上整行被当成路径，
    // demos/_shared/coverage.test.ts 自己的 new Date() 也被判成模拟层代码（测试文件名后面跟着 :62:19，排除规则对不上）
    const win = /(?<![A-Za-z])(?:file:\/\/\/)?[A-Za-z]:\/[^:\s()]+?:\d+:\d+/.exec(norm)
    const hit = win ?? /(?:file:\/\/)?\/[^:\s()]+?:\d+:\d+/.exec(norm)
    // Windows 的 file URL 是 file:///D:/…（去掉 file:/// 就是盘符路径）；POSIX 的是 file:///home/…（只能去掉 file://，留下 /home/…）
    const path = hit ? hit[0].replace(win ? /^file:\/\/\// : /^file:\/\//, '').replace(/:\d+:\d+$/, '') : norm.trim()
    if (isSimSource(path)) return path
  }
  return null
}

if (!globalThis.__negL0Trap) {
  globalThis.__negL0Trap = true
  const violations = []
  const record = (what) => {
    const where = simFrameOf(new Error().stack)
    if (where) violations.push(`${what} ← ${where}`)
  }
  const wrap = (target, key, what) => {
    const orig = target[key]
    target[key] = function (...args) {
      record(what)
      return orig.apply(this, args)
    }
  }
  wrap(Math, 'random', 'Math.random()')
  wrap(Date, 'now', 'Date.now()')
  // 无参 new Date() / Date() = 系统时钟 → 记录；带参（解析某个时间戳）不记录。参数原样传给原生 Date（行为完全一致：
  // 实例的原型、instanceof、返回的当前时间都不变 —— 曾把无参调用换成 [0]：测试进程里的"现在"变成 1970 年）
  const RealDate = Date
  globalThis.Date = new Proxy(RealDate, {
    construct(target, args) {
      if (args.length === 0) record('new Date()')
      return Reflect.construct(target, args, target)
    },
    apply(target, thisArg, args) {
      if (args.length === 0) record('Date()')
      return Reflect.apply(target, thisArg, args)
    },
  })
  const report = () => {
    const v = violations.splice(0)
    if (v.length) throw new Error([`模拟层代码调用了墙钟 / 非种子随机（lint 认写法，这里抓的是真的被执行到的那一次）：`, ...v.slice(0, 5).map((x) => `    ${x}`), `  时间用 world.tick，随机用 world.rng.stream(name)。`].join('\n'))
  }
  beforeEach(() => {
    violations.length = 0
  })
  afterEach(report)
  afterAll(report)
}
