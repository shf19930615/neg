import { Position, Text, Visual, Animator, animationSystem, playAnimator, defineScene, defineSystem, type EntityId, type World } from '@neg/engine'
import type { DemoDef } from '@neg/core-api'
import { findTagged, wrap } from '../_shared/kit'
import { bots } from './bots'
import { probes } from './probes'
import { view } from './view'
import type { AnimationsData, TuningData } from './content'

/**
 * 11-animation —— 四个角色：hero（按 x/y/start 切 walk/spin/idle，b 切 speedScale）、walkNpc、spinNpc、hitDummy（a 触发非循环 hit，播完 1 s 自动重播）。
 * 每个角色下方一排"帧槽"：当前帧高亮 —— 帧索引在无头侧可精确断言，页面上一眼可见。
 * anim:end 用边沿计数镜像进 blackboard（闭包不进哈希）。
 */

export function tuning(world: World): TuningData {
  return world.data.get<TuningData>('tuning')
}

interface AnimState {
  hitEnds: number
  replays: number
  doneTick: number | null
  hitDonePrev: boolean
}

function state(world: World): AnimState {
  let s = world.blackboard.get('_animState') as AnimState | undefined
  if (!s) world.blackboard.set('_animState', (s = { hitEnds: 0, replays: 0, doneTick: null, hitDonePrev: false }))
  return s
}

const CHARACTERS = ['hero', 'walkNpc', 'spinNpc', 'hitDummy'] as const

export const scene = defineScene({
  name: '11-animation',
  systems: [
    animationSystem(),
    defineSystem('sim', 'animView', (world, dt) => {
      const t = tuning(world)
      const clips = world.data.get<AnimationsData>('animations')
      const st = state(world)
      const slots = world.blackboard.get('_slots') as Map<EntityId, EntityId[]>
      const hero = findTagged(world, 'hero')
      const dummy = findTagged(world, 'hitDummy')
      const ha = world.get(hero, Animator)!
      const da = world.get(dummy, Animator)!
      const hp = world.get(hero, Position)!
      // 输入：x / y / start 切 hero 的 clip，b 切 speedScale，a 让木桩播 hit
      if (world.input.pressed.a) playAnimator(da, 'hit')
      if (world.input.pressed.b) {
        const speeds = t.demo.speeds
        ha.speed = speeds[(speeds.indexOf(ha.speed) + 1) % speeds.length] ?? 1
      }
      if (world.input.pressed.x) playAnimator(ha, 'walk')
      if (world.input.pressed.y) playAnimator(ha, 'spin')
      if (world.input.pressed.start) playAnimator(ha, 'idle')
      // walk 时水平移动并环绕
      if (ha.clip === 'walk' && ha.playing) hp.x = wrap(hp.x + t.demo.walkSpeed * dt, t.view.w)
      // 角色随帧微动 + 帧槽高亮（clip 换了 → 重建该角色的帧槽行）+ 标签
      const clipOf = world.blackboard.get('_clipOf') as Map<EntityId, string>
      for (const tag of CHARACTERS) {
        const id = findTagged(world, tag)
        const a = world.get(id, Animator)
        const v = world.get(id, Visual)
        if (!a || !v) continue
        const frames = clips[a.clip]?.frames ?? 1
        v.rotation = a.clip === 'spin' ? (a.frame / frames) * Math.PI * 2 : 0
        v.scale = 1 + 0.1 * (a.frame / Math.max(1, frames - 1))
        if (clipOf.get(id) !== a.clip) {
          const pos = world.get(id, Position)!
          for (const sid of slots.get(id) ?? []) world.despawn(sid)
          slots.set(id, spawnSlots(world, pos.x, pos.y + 24, frames))
          clipOf.set(id, a.clip)
        }
        const row = slots.get(id)!
        for (let i = 0; i < row.length; i++) {
          const sv = world.get(row[i]!, Visual)
          if (sv) sv.key = i === a.frame ? 'slotOn' : 'slotOff'
        }
      }
      const heroLabel = world.get(findTagged(world, 'heroLabel'), Text)
      if (heroLabel) heroLabel.text = `${ha.clip} ×${ha.speed}`
      // hit 结束边沿 → 计数；播完 replayAfter tick 后自动重播
      if (da.done && !st.hitDonePrev) {
        st.hitEnds++
        st.doneTick = world.tick
      }
      st.hitDonePrev = da.done
      if (da.done && st.doneTick !== null && world.tick - st.doneTick >= t.demo.replayAfter) {
        playAnimator(da, 'hit')
        st.replays++
        st.doneTick = null
      }
      // HUD 镜像（公开键进哈希）
      world.blackboard.set('heroClip', ha.clip)
      world.blackboard.set('heroFrame', ha.frame)
      world.blackboard.set('heroSpeed', ha.speed)
      world.blackboard.set('heroX', Math.round(hp.x))
      world.blackboard.set('hitFrame', da.frame)
      world.blackboard.set('hitDone', da.done)
      world.blackboard.set('hitEnds', st.hitEnds)
      world.blackboard.set('replays', st.replays)
      const trace = world.blackboard.get('_trace') as number[] | undefined
      if (trace) trace.push(ha.frame)
    }),
  ],
  setup(world) {
    const t = tuning(world)
    const clips = world.data.get<AnimationsData>('animations')
    const slots = new Map<EntityId, EntityId[]>()
    const clipOf = new Map<EntityId, string>()
    for (const tag of CHARACTERS) {
      const pos = t.layout[tag]
      const id = world.spawnFrom(tag, { Position: { x: pos.x, y: pos.y } })
      const a = world.get(id, Animator)!
      slots.set(id, spawnSlots(world, pos.x, pos.y + 24, clips[a.clip]!.frames))
      clipOf.set(id, a.clip)
      world.spawnFrom('label', {
        Position: { x: pos.x, y: pos.y - 26 },
        Text: { text: tag === 'hero' ? 'idle' : a.clip, size: 10, color: 0xcbd5e1, dx: 0, dy: 0 },
        Tag: { value: `${tag}Label` },
      })
    }
    world.blackboard.set('_slots', slots)
    world.blackboard.set('_clipOf', clipOf)
    world.blackboard.set('_trace', [])
    world.blackboard.set('clipCount', Object.keys(clips).length)
    // 木桩初始 done=true（等玩家触发）：初始边沿不计数
    const dummy = findTagged(world, 'hitDummy')
    world.blackboard.set('_animState', { hitEnds: 0, replays: 0, doneTick: null, hitDonePrev: world.get(dummy, Animator)!.done } satisfies AnimState)
  },
})

/** 一排居中的帧槽（n 个） */
function spawnSlots(world: World, cx: number, y: number, n: number): EntityId[] {
  const t = tuning(world)
  const step = t.demo.slotSize + t.demo.slotGap
  const row: EntityId[] = []
  for (let i = 0; i < n; i++) row.push(world.spawnFrom('slot', { Position: { x: cx - ((n - 1) * step) / 2 + i * step, y } }))
  return row
}

export const components = [Animator]

export const demo: DemoDef = {
  id: '11-animation',
  title: 'Animation：帧索引 / clip 切换 / speedScale / 非循环',
  modules: ['animation'],
  components,
  scene,
  view,
  viewSize: { w: 400, h: 300 },
  background: 0x0f1115,
  bots,
  probes,
  // 平衡闭环标准参数：design/constraints.ts 的区间以 runs 5 × 600 tick 的报告为依据
  // 页面验收指南（壳渲染"应看到 / 试一试"，功能验收一键跑 probes）
  guide: {
    shouldSee: ['四个角色各播一个 clip，下方一排帧槽，黄色 = 当前帧', 'hero 标签显示当前 clip 与 speedScale', 'HUD：heroFrame / heroSpeed / hitEnds / replays'],
    try: [
      {
        do: 'C / V / P（按钮 x / y / start）',
        expect: 'hero 切 walk（走动）/ spin（旋转）/ idle',
      },
      {
        do: 'X（按钮 b）',
        expect: 'speedScale 0.5 → 1 → 2，帧槽走动变快',
      },
      {
        do: '空格（按钮 a）',
        expect: '木桩播 hit（非循环）：停在末帧，1 s 后自动重播（hitEnds / replays +1）',
      },
    ],
  },
  simulate: { ticks: 600, runs: 5 },
  screenshot: { tick: 40, bot: 'walker', seed: 1 },
}
