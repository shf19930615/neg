/**
 * @neg/engine/core —— 最底层：数学、种子随机、哈希、事件、固定步长、层掩码。
 * 硬约束：无 DOM、无 Node、无定时器、无非确定性来源（由 tsconfig lib/types + eslint + 反证强制）。
 */
export * from './math'
export * from './rng'
export * from './hash'
export * from './events'
export * from './time'
export * from './layers'
