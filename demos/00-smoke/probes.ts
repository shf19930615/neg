import { Visual, defineProbe, type Probe, type World } from '@neg/engine'
import { findTagged } from '../_shared/kit'
import type { TuningData } from './content'
import { tuning } from './demo'

interface S {
  rectId: number
  t: TuningData
}

const setup = (world: World): S => ({ rectId: findTagged(world, 'rect'), t: tuning(world) })

/** 无头验收：自转累计正确、位移按速度、方向键经轴映射让 bot 两倍速、模板生成、无异常。 */
export const probes: Probe<S>[] = [
  defineProbe({
    id: 'spin_and_move',
    ticks: 60,
    setup,
    expect: (s, t) => {
      t.gt(s.rectId, 0, '模板 rect 已生成')
      t.near(t.world.get(s.rectId, Visual)?.rotation ?? 0, s.t.rect.spin, 1e-6, '60 tick 自转 = spin 弧度')
      t.eq(t.world.blackboard.get('rectX'), 120, '60 tick 后 rectX = speed（120/s × 1s）')
      t.eq(t.world.stats().entities, 4, 'rect + circle + badge + mini 位图文字')
      t.noErrors()
    },
  }),
  defineProbe({
    id: 'direction_key_maps_to_axis',
    ticks: 60,
    inputs: [{ f: 1, type: 'key', button: 'right', phase: 'down' }],
    setup,
    expect: (_s, t) => {
      t.eq(t.world.blackboard.get('rectX'), 240, '按住右键：轴 x=1 → 两倍速 → 240')
      t.eq(t.world.input.axes.x, 1, 'right 按钮映射到轴 x=1（与 WebPlatform 键盘映射一致）')
    },
  }),
]
