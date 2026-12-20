import { describeSpin, getCueBall, type CueStrike } from '../table/model'
import { dist, pocketLabel } from './geometry'
import type { LookaheadStep } from './types'

export type SpinFamily = 'draw' | 'centre' | 'follow'

export function getSpinFamily(strike: CueStrike): SpinFamily {
  if (strike.tipsHigh <= -0.75) return 'draw'
  if (strike.tipsHigh >= 0.75) return 'follow'
  return 'centre'
}

/**
 * Determine whether a runner-up run-out route is genuinely distinct from Plan 1
 * (so we never display two nearly identical Plan 1 / Plan 2 cards differing only by 1 speed notch).
 */
export function isMeaningfullyDifferentRoute(
  primary: LookaheadStep,
  alt: LookaheadStep,
  isBallInHand = false,
): boolean {
  // 1. Different target pocket on Shot 1 -> always a real alternative!
  if (primary.pocketId && alt.pocketId && primary.pocketId !== alt.pocketId) {
    return true
  }

  // 2. Different rail count on the cue ball route (e.g. 0 rails vs 1 rail)
  if (primary.cueBallRailContacts !== alt.cueBallRailContacts) {
    return true
  }

  // 3. Different spin family (e.g. follow vs stun/centre vs draw) or significant spin shift
  if (getSpinFamily(primary.strike) !== getSpinFamily(alt.strike)) {
    return true
  }
  if (Math.abs(primary.strike.tipsHigh - alt.strike.tipsHigh) >= 1.5) {
    return true
  }
  if (Math.abs(primary.strike.tipsRight - alt.strike.tipsRight) >= 1.0) {
    return true
  }

  // 4. Significantly different Ball-in-Hand cue placement (>= 25 cm apart)
  if (isBallInHand) {
    const pCue = getCueBall(primary.layoutBefore)?.position
    const aCue = getCueBall(alt.layoutBefore)?.position
    if (pCue && aCue && dist(pCue, aCue) >= 0.25) {
      return true
    }
  }

  // 5. Noticeably different power (>= 2 notches) AND visibly different cue-ball landing zone (>= 28 cm)
  const powerDiff = Math.abs(Math.round(primary.strike.power) - Math.round(alt.strike.power))
  if (
    powerDiff >= 2 &&
    primary.finalCuePosition &&
    alt.finalCuePosition &&
    dist(primary.finalCuePosition, alt.finalCuePosition) >= 0.28
  ) {
    return true
  }

  return false
}

/**
 * Build a concise, differentiated route summary for Plan 1 / Plan 2 switcher buttons.
 * Always includes spin, power, and rails — plus pocket name when Plan 1 & Plan 2 shoot different pockets.
 */
export function formatRouteSummary(
  step: LookaheadStep,
  compareStep?: LookaheadStep | null,
): string {
  const parts: string[] = []

  if (
    step.pocketId &&
    compareStep?.pocketId &&
    step.pocketId !== compareStep.pocketId
  ) {
    parts.push(pocketLabel(step.pocketId))
  }

  const spin = describeSpin(step.strike.tipsRight, step.strike.tipsHigh)
  const power = `${Math.round(step.strike.power)}/10`
  const rails =
    step.cueBallRailContacts === 0
      ? 'no rails'
      : `${step.cueBallRailContacts} rail${step.cueBallRailContacts > 1 ? 's' : ''}`

  parts.push(spin, power, rails)
  return parts.join(' · ')
}
