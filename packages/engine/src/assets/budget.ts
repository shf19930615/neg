import type { AudioAnalysis } from './assets'

/**
 * 音频预算（ege audio-asset-forge 的验收阈值表，原样移植）：探针先行 —— 预算不过不画波形图。
 */
export interface AudioBudget {
  /** 峰值上限（默认 0.98：削波爆音） */
  peakMax?: number
  /** rms 分贝区间：sfx −18 ~ −6；bgm −23 ~ −12 */
  rmsDbMin?: number
  rmsDbMax?: number
  /** 静音样本占比上限：sfx 0.30；bgm 0.10 */
  silenceMax?: number
  /** 循环回绕跳变上限（bgm 0.1；sfx 不限） */
  loopSeamMax?: number
  /** 期望时长（秒）与容差比例：sfx ±20%；bgm ±10% */
  seconds?: number
  secondsTol?: number
  /** WAV 字节数上限 */
  maxBytes?: number
}

export const AUDIO_BUDGETS: { sfx: AudioBudget; bgm: AudioBudget } = {
  sfx: { peakMax: 0.98, rmsDbMin: -18, rmsDbMax: -6, silenceMax: 0.3, secondsTol: 0.2 },
  bgm: { peakMax: 0.98, rmsDbMin: -23, rmsDbMax: -12, silenceMax: 0.1, loopSeamMax: 0.1, secondsTol: 0.1 },
}

export function mergeAudioBudget(base: AudioBudget, override: AudioBudget = {}): AudioBudget {
  return { ...base, ...Object.fromEntries(Object.entries(override).filter(([, v]) => v !== undefined)) }
}

/** 预算检查：返回问题列表（空 = 通过） */
export function checkAudioBudget(a: AudioAnalysis, budget: AudioBudget = AUDIO_BUDGETS.sfx, bytes?: number): string[] {
  const issues: string[] = []
  const peakMax = budget.peakMax ?? 0.98
  if (a.clipped > 0) issues.push(`clipped ${a.clipped} 个样本 ≥ 1.0（削波）`)
  if (a.peak > peakMax) issues.push(`peak ${a.peak.toFixed(3)} > ${peakMax}`)
  if (budget.rmsDbMin !== undefined && a.rmsDb < budget.rmsDbMin) issues.push(`rmsDb ${a.rmsDb.toFixed(1)} < ${budget.rmsDbMin}（太轻）`)
  if (budget.rmsDbMax !== undefined && a.rmsDb > budget.rmsDbMax) issues.push(`rmsDb ${a.rmsDb.toFixed(1)} > ${budget.rmsDbMax}（太响 / 爆音）`)
  if (budget.silenceMax !== undefined && a.silenceRatio > budget.silenceMax) issues.push(`silenceRatio ${a.silenceRatio.toFixed(3)} > ${budget.silenceMax}（静音充时长）`)
  if (budget.loopSeamMax !== undefined && a.loopSeamJump > budget.loopSeamMax) issues.push(`loopSeamJump ${a.loopSeamJump.toFixed(3)} > ${budget.loopSeamMax}（循环有咔哒声）`)
  if (budget.seconds !== undefined) {
    const tol = budget.secondsTol ?? 0.2
    if (Math.abs(a.seconds - budget.seconds) > budget.seconds * tol) issues.push(`duration ${a.seconds.toFixed(3)}s 超出 ${budget.seconds}s ±${Math.round(tol * 100)}%`)
  }
  if (budget.maxBytes !== undefined && bytes !== undefined && bytes > budget.maxBytes) issues.push(`wav ${bytes} B > maxBytes ${budget.maxBytes}`)
  return issues
}
