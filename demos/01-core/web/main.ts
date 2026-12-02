import { Accumulator, FIXED_DT, HashState, approxEq, clamp, hashString64, lerp, sign, stableStringify, tickToSec, Position } from '@neg/engine'
import { mountDemo, type HudRow, type Shell } from '../../_shared/web/shell'
import { findTagged, round3 } from '../../_shared/kit'
import api from '../api.json'
import { demo, tuning } from '../demo'
import { view } from '../view'
import entitiesJson from '../data/entities.yaml'
import tuningJson from '../data/tuning.yaml'

const shell: Shell = mountDemo(demo, view, {
  data: { tuning: tuningJson, entities: entitiesJson },
  api,
  hud: (world): HudRow[] => {
    const t = tuning(world)
    const fid = findTagged(world, 'follower')
    const fp = world.get(fid, Position)
    const h = new HashState().update(world.tick).digest()
    return [
      ['seconds', round3(tickToSec(world.tick))],
      ['pulse every', `${t.pulseEverySec}s`],
      ['pulses / manual', `${world.blackboard.get('pulses') ?? 0} / ${world.blackboard.get('manual') ?? 0}`],
      ['follower dist', Number(world.blackboard.get('followerDist') ?? 0)],
      ['near / inside', `${world.blackboard.get('near')} / ${world.blackboard.get('inside')}`],
      ['hash(follower)', String(world.blackboard.get('hashOfSample'))],
      ['stableStringify', stableStringify({ tick: world.tick % 10, fp: fp ? [round3(fp.x), round3(fp.y)] : null })],
      ['HashState(tick)', h],
      ['hashString64', hashString64(String(world.tick))],
      ['lerp(0,100,phase%)', round3(lerp(0, 100, (world.tick % 60) / 60))],
      ['clamp(tick,0,300)', clamp(world.tick, 0, 300)],
      ['sign(vx)', sign(world.get(fid, { name: 'Velocity' }) ? (world.get(fid, { name: 'Velocity' }) as { vx: number }).vx : 0)],
      ['approxEq(FIXED_DT·60,1)', String(approxEq(FIXED_DT * 60, 1))],
      ['HUD accumulator α', hudAcc.alpha.toFixed(2)],
    ]
  },
})

/** HUD 自己的累加器：展示 Accumulator 的 alpha（不进模拟） */
const hudAcc = new Accumulator(FIXED_DT, 5)
let last = 0
const frame = (ts: number): void => {
  hudAcc.push(last ? (ts - last) / 1000 : 0)
  last = ts
  shell.platform.requestAnimationFrame(frame)
}
shell.platform.requestAnimationFrame(frame)
void hudAcc
