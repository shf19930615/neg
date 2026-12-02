import type { SchemaMap } from '@neg/content'
import { schemas as smoke } from '../00-smoke/content'

/** 每个 demo 的数据 schema（vite 插件按 demo 目录选取）。新增 demo 在这里登记一行。 */
export const schemasByDemo: Record<string, SchemaMap> = {
  '00-smoke': smoke,
}
