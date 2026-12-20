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

export function buildSafetyReason(
  targetBallId: ObjectBallId,
  opponentSnookered: boolean,
  opponentHasDirectPot: boolean,
  separationM: number,
): string {
  if (opponentSnookered) {
    return `Plays a controlled safety on the ${targetBallId}-ball, hooking the opponent behind another ball with no direct line.`
  }
  if (!opponentHasDirectPot && separationM >= 1.3) {
    return `Plays a distance safety on the ${targetBallId}-ball, separating cue ball and object ball to opposite ends with no direct pot.`
  }
  if (!opponentHasDirectPot) {
    return `Plays a controlled safety on the ${targetBallId}-ball, leaving the opponent with no clean direct pot.`
  }
  if (separationM >= 1.25) {
    return `Plays a simple safety on the ${targetBallId}-ball, sending the cue ball and object ball toward opposite ends to leave a tough long shot.`
  }
  return `Plays a controlled safety on the ${targetBallId}-ball, driving a ball to a rail while keeping the cue ball out of trouble.`
}

export function buildBankReason(
  targetBallId: ObjectBallId,
  pocketId: PocketId,
  nextBallId: ObjectBallId | null,
  hasNextDirectPot: boolean,
): string {
  const pocket = pocketLabel(pocketId)
  if (nextBallId !== null && hasNextDirectPot) {
    return `No clean direct pot is available; this approximate one-rail bank sends the ${targetBallId}-ball into the ${pocket} clear of a double kiss and leaves a shot on the ${nextBallId}-ball.`
  }
  return `No clean direct pot is available; this approximate one-rail bank sends the ${targetBallId}-ball into the ${pocket} cleanly without a double kiss.`
}

export function buildBallInHandReason(
  targetBallId: ObjectBallId,
  pocketId: PocketId,
  nextBallId: ObjectBallId | null,
  isLastBall: boolean,
): string {
  const pocket = pocketLabel(pocketId)
  if (isLastBall) {
    return `Ball in hand: place the cue ball at the highlighted spot for a comfortable, low-risk pot on the final ${targetBallId}-ball into the ${pocket}.`
  }
  if (nextBallId !== null) {
    return `Ball in hand: placing the cue ball here gives an easy pot on the ${targetBallId}-ball into the ${pocket} with a natural line to the ${nextBallId}-ball.`
  }
  return `Ball in hand: placing the cue ball here gives the cleanest pot on the ${targetBallId}-ball into the ${pocket}.`
}

export function buildComboReason(
  firstBallId: ObjectBallId,
  secondBallId: ObjectBallId,
  pocketId: PocketId,
  isEarlyNineWin: boolean,
): string {
  const pocket = pocketLabel(pocketId)
  if (isEarlyNineWin) {
    return `Early 9-ball win: hit the ${firstBallId}-ball into the wired 9-ball to drop the 9-ball cleanly into the ${pocket} with solid margin.`
  }
  return `Wired 2-ball combo: contact the ${firstBallId}-ball first to drive the ${secondBallId}-ball cleanly into the ${pocket}.`
}
