import type { CueStrike, ObjectBallId, PocketId } from '../table/model'
import { pocketLabel } from './geometry'

export interface DirectPotReasonContext {
  targetBallId: ObjectBallId
  pocketId: PocketId
  nextBallId: ObjectBallId | null
  hasNextDirectPot: boolean
  cueRailContacts: number
  strike: CueStrike
  isLastBall: boolean
  avoidedScratch: boolean
}

/**
 * Template-based single-sentence shot explanation (no AI model).
 */
export function buildDirectPotReason(ctx: DirectPotReasonContext): string {
  const pocket = pocketLabel(ctx.pocketId)
  const spinPhrase =
    ctx.strike.tipsHigh >= 1
      ? 'with natural follow'
      : ctx.strike.tipsHigh <= -1
        ? 'with controlled draw'
        : Math.abs(ctx.strike.tipsRight) >= 0.5
          ? 'with light side spin'
          : 'with a simple centre stroke'

  const railPhrase =
    ctx.cueRailContacts === 0
      ? 'staying off the rails'
      : ctx.cueRailContacts === 1
        ? 'using one rail'
        : `using ${ctx.cueRailContacts} rails`

  if (ctx.isLastBall) {
    if (ctx.avoidedScratch) {
      return `Safest pot on the ${ctx.targetBallId}-ball into the ${pocket} while keeping the cue ball away from a scratch.`
    }
    return `Cleanest, lowest-risk pot on the final ${ctx.targetBallId}-ball into the ${pocket} ${spinPhrase}.`
  }

  if (ctx.nextBallId !== null && ctx.hasNextDirectPot) {
    if (ctx.avoidedScratch) {
      return `Pots the ${ctx.targetBallId}-ball into the ${pocket} safely off the scratch line and leaves an open shot on the ${ctx.nextBallId}-ball.`
    }
    return `Pots the ${ctx.targetBallId}-ball into the ${pocket} ${spinPhrase}, ${railPhrase} for a makeable shot on the ${ctx.nextBallId}-ball.`
  }

  return `Easiest pot on the ${ctx.targetBallId}-ball into the ${pocket} ${spinPhrase} with low risk.`
}

export function buildKickReason(
  targetBallId: ObjectBallId,
  rails: 1 | 2,
  pottedTarget: boolean,
): string {
  const railWords = rails === 1 ? 'one-rail' : 'two-rail'
  if (pottedTarget) {
    return `Direct path to the ${targetBallId}-ball is blocked; this approximate ${railWords} kick hits it legally and can even drop it.`
  }
  return `Direct path to the ${targetBallId}-ball is blocked; this approximate ${railWords} kick gives the cleanest legal contact and rail.`
}

export function buildLegalHitReason(targetBallId: ObjectBallId): string {
  return `No clean direct pot on the ${targetBallId}-ball is available; showing the simplest legal contact that drives a ball to a rail.`
}
