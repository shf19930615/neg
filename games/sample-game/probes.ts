import { Position, Tag, defineProbe, type Probe, type World } from '@neg/engine'
import { tuning } from './demo'

interface S {
  x: number
}

const setup = (world: World): S => {
  let x = 0
  world.query(Position, Tag, (_id, p, tag) => {
    if (tag.value === 'player') x = p.x
  })
  return { x }
}

const key = (f: number, button: 'right' | 'a', phase: 'down' | 'up') => ({ f, type: 'key' as const, button, phase })

export const probes: Probe<S>[] = [
  defineProbe({
    id: 'moves_right',
    ticks: 120,
    inputs: [key(1, 'right', 'down')],
    setup,
    expect: (s, t) => {
      const speed = tuning(t.world).player.speed
      t.near(Number(t.world.blackboard.get('x')), Math.min(s.x + speed * 2, 388), 1.5, '按住 → 2 s：x ≈ 起点 + speed × 2（钳在右墙）')
    },
  }),
  defineProbe({
    id: 'coin_pickup',
    ticks: 600,
    inputs: [key(1, 'right', 'down')],
    setup,
    expect: (_s, t) => {
      t.eq(t.world.blackboard.get('score'), 3, '一直往右走吃完 3 枚金币（isOver：第 143 tick 结束）')
      t.eq((t.world.blackboard.get('_coinIds') as number[]).filter((id) => t.world.alive(id)).length, 0, '金币全部 despawn')
      t.world.step() // 最后一次拾取的请求还在队列里：audioSystem 下一个 tick 才交付
      t.eq(Number(t.world.blackboard.get('audioPlayed')), 3, '每次拾取播放一次 pickup（首次按键解锁）')
    },
  }),
  defineProbe({
    id: 'snapshot_rollback',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      const w = t.world
      const snap = w.snapshot()
      const h0 = w.hash()
      w.setInput({ axes: { x: 1 } })
      w.step()
      w.step()
      t.truthy(w.hash() !== h0, '往前走了两步：哈希变了')
      w.restore(snap)
      t.eq(w.hash(), h0, 'restore 后哈希回到快照值')
    },
  }),
  defineProbe({
    id: 'forge_budget',
    ticks: 1,
    setup,
    expect: (_s, t) => {
      t.eq(t.world.blackboard.get('forgeIssues'), 0, 'forge.yaml 的资产预算全过')
      t.eq(t.world.blackboard.get('forgeAssets'), 3, 'player / coin 两张图 + pickup 一个音效')
    },
  }),
]
