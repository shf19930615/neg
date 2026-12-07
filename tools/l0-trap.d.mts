/** tools/l0-trap.mjs 的类型声明（vitest setupFiles 加载的是 mjs 本体；测试从 TS 导入这两个纯函数） */

/** 这条路径是不是"模拟层源码"（逻辑代码，不是 web 入口 / 测试 / vite 配置 / 依赖） */
export function isSimSource(path: string): boolean
/** 从一段调用栈里找出第一帧落在模拟层源码上的文件路径（没有 → null） */
export function simFrameOf(stack: string): string | null
