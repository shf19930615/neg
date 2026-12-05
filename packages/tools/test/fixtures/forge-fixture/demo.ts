import { defineScene, runForge, type ForgeSpec } from '@neg/engine'
import type { SchemaMap } from '@neg/content'
import type { DemoDef } from '@neg/core-api'

/** 测试夹具：data/forge.yaml 的预算故意不过 → neg assets gen 必须红且不落盘（见 test/assets.test.ts） */
export const schemas = { forge: { safeParse: (v: unknown) => ({ success: true, data: v }) } } as unknown as SchemaMap

export const scene = defineScene({
  name: 'forge-fixture',
  systems: [],
  setup(world) {
    const r = runForge(world.data.get<ForgeSpec>('forge')!)
    world.blackboard.set('forgeOk', r.ok)
    world.blackboard.set('forgeIssues', r.issues.length)
  },
})

export const demo: DemoDef = { id: 'forge-fixture', title: 'Forge fixture', modules: ['assets'], scene }
