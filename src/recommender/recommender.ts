import {
  cloneLayout,
  getCueBall,
  getLowestObjectBall,
  getSortedObjectBalls,
  type Layout,
  type Point,
} from '../table/model'
import { simulate } from '../physics'
import { recommendBallInHand } from './ballInHand'
import { searchOneRailBank } from './banks'
import { buildPostShotLayout, searchDirectPots } from './directPot'
import { canCueReachTargetDirectly, pocketLabel } from './geometry'
import { searchOneRailKick, searchSimpleLegalHit, searchTwoRailKick } from './kicks'
import { planRunout } from './lookahead'
import {
  buildBankReason,
  buildDirectPotReason,
  buildKickReason,
  buildLegalHitReason,
} from './reason'
import type { LookaheadStep, RecommendOptions, ShotRecommendation } from './types'
import { computeLandingZone } from './uncertainty'
import { SHOT_WEIGHTS } from './weights'

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

/**
 * Compute ghost ball contact point for a given simulation (the cue ball's exact position at first contact).
 */
function findGhostBallFromPath(
  cuePath: readonly Point[],
  objStart: Point,
): Point | undefined {
  if (cuePath.length === 0) return undefined
  let best = cuePath[0]!
  let bestD = Math.hypot(best.x - objStart.x, best.y - objStart.y)
  for (let i = 1; i < cuePath.length; i++) {
    const p = cuePath[i]!
    const d = Math.hypot(p.x - objStart.x, p.y - objStart.y)
    if (d < bestD) {
      bestD = d
      best = p
    }
  }
  return best
}

/**
 * Main shot recommender entry point (Section 4.3).
 * Every returned path comes strictly from the physics simulation.
 */
export function recommendShot(
  layout: Layout,
  options: RecommendOptions = {},
): ShotRecommendation {
  const start = nowMs()

  if (options.ballInHand) {
    return recommendBallInHand(layout, start)
  }

  const cueBall = getCueBall(layout)
  const lowestBall = getLowestObjectBall(layout)

  if (!cueBall || !lowestBall) {
    return {
      kind: 'no-shot',
      label: 'Place the cue ball and at least one object ball',
      reason: 'Add a cue ball and an object ball on the table to get a shot suggestion.',
      isApproximate: true,
      targetBallId: null,
      computeTimeMs: nowMs() - start,
    }
  }

  const sortedObjs = getSortedObjectBalls(layout)
  const isLastBall = sortedObjs.length === 1
  const nextBallId = sortedObjs.length > 1 ? sortedObjs[1]!.id : null

  // Step 1: check whether the cue ball can reach the lowest-numbered ball directly
  const reachability = canCueReachTargetDirectly(
    cueBall.position,
    lowestBall.position,
    lowestBall.id,
    layout,
  )

  // Step 2a: directly reachable -> search direct pots
  if (reachability.reachable) {
    const directCandidates = searchDirectPots(layout, cueBall.position, lowestBall)

    if (directCandidates.length > 0) {
      // Run full-table lookahead (up to all remaining balls) on the top 3 Shot-1 candidates
      // so we avoid lines that get snookered halfway through the rack!
      const remainingAfterFirst = Math.max(0, sortedObjs.length - 1)
      const topCandidates = directCandidates.slice(0, isLastBall ? 1 : 3)

      const scoreWithRunout = (
        baseScore: number,
        stepsCount: number,
        stalledAtBallId: number | null,
      ): number => {
        const clearedWholeTable = stalledAtBallId === null && remainingAfterFirst > 0
        return (
          baseScore +
          (stepsCount >= 2 ? SHOT_WEIGHTS.lookaheadSecondBallBonus : 0) +
          stepsCount * SHOT_WEIGHTS.lookaheadPerBallBonus +
          (clearedWholeTable ? SHOT_WEIGHTS.lookaheadFullClearBonus : 0)
        )
      }

      let winner = topCandidates[0]!
      let winnerRunout = isLastBall
        ? { steps: [] as LookaheadStep[], stalledAtBallId: null }
        : planRunout(buildPostShotLayout(layout, winner.sim), remainingAfterFirst)
      let bestCombinedScore = scoreWithRunout(
        winner.finalScore,
        winnerRunout.steps.length,
        winnerRunout.stalledAtBallId,
      )

      if (!isLastBall && topCandidates.length > 1) {
        for (let i = 1; i < topCandidates.length; i++) {
          const cand = topCandidates[i]!
          const runout = planRunout(buildPostShotLayout(layout, cand.sim), remainingAfterFirst)
          const combined = scoreWithRunout(
            cand.finalScore,
            runout.steps.length,
            runout.stalledAtBallId,
          )
          if (combined < bestCombinedScore) {
            bestCombinedScore = combined
            winner = cand
            winnerRunout = runout
          }
        }
      }

      // Re-simulate the winning shot with full high-res paths
      const fullSim = simulate(layout, winner.strike, winner.aimAngle, {
        recordPaths: true,
        maxTimeSeconds: 12,
      })
      const cueStop = fullSim.finalPositions['cue']
      const landing = cueStop
        ? computeLandingZone(layout, winner.strike, winner.aimAngle, cueStop)
        : undefined

      const avoidedScratch =
        directCandidates.some((c) => c.scratchRiskCount > 0) && winner.scratchRiskCount === 0
      const mainReason = buildDirectPotReason({
        targetBallId: lowestBall.id,
        pocketId: winner.pocketGeom.pocket.id,
        nextBallId,
        hasNextDirectPot: winner.hasNextDirectPot,
        cueRailContacts: fullSim.cueBallRailContacts,
        strike: winner.strike,
        isLastBall,
        avoidedScratch,
      })

      const firstStep: LookaheadStep = {
        ballId: lowestBall.id,
        pocketId: winner.pocketGeom.pocket.id,
        strike: winner.strike,
        aimAngle: winner.aimAngle,
        cuePath: fullSim.paths['cue'] ?? [],
        objectPath: fullSim.paths[String(lowestBall.id)] ?? [],
        ghostBall: winner.pocketGeom.ghostBall,
        finalCuePosition: cueStop,
        landingZone: landing?.polygon,
        layoutBefore: cloneLayout(layout),
        layoutAfter: buildPostShotLayout(layout, fullSim),
        reason: mainReason,
        cueBallRailContacts: fullSim.cueBallRailContacts,
        isPot: true,
      }

      const fullPlan: LookaheadStep[] = [firstStep, ...winnerRunout.steps]

      return {
        kind: 'direct-pot',
        label: `Pot the ${lowestBall.id}-ball into the ${pocketLabel(winner.pocketGeom.pocket.id)}`,
        reason: mainReason,
        isApproximate: true,
        targetBallId: lowestBall.id,
        targetPocketId: winner.pocketGeom.pocket.id,
        strike: winner.strike,
        aimAngle: winner.aimAngle,
        ghostBall: winner.pocketGeom.ghostBall,
        simulation: fullSim,
        landingZone: landing?.polygon,
        nextTwoBalls: winnerRunout.steps.slice(0, 2),
        fullPlan,
        stalledAtBallId: winnerRunout.stalledAtBallId,
        computeTimeMs: nowMs() - start,
      }
    }

    // Step 2b-bank: directly reachable with no clean direct pot -> check for a sensible, kiss-free 1-rail bank
    const bank = searchOneRailBank(layout, cueBall.position, lowestBall)
    if (bank) {
      const fullSim = simulate(layout, bank.strike, bank.aimAngle, {
        recordPaths: true,
        maxTimeSeconds: 12,
      })
      const cueStop = fullSim.finalPositions['cue']
      const landing = cueStop
        ? computeLandingZone(layout, bank.strike, bank.aimAngle, cueStop)
        : undefined
      const remainingAfterFirst = Math.max(0, sortedObjs.length - 1)
      const runout = isLastBall
        ? { steps: [] as LookaheadStep[], stalledAtBallId: null }
        : planRunout(buildPostShotLayout(layout, fullSim), remainingAfterFirst)

      const mainReason = buildBankReason(
        lowestBall.id,
        bank.pocketId,
        nextBallId,
        bank.hasNextDirectPot,
      )
      const firstStep: LookaheadStep = {
        ballId: lowestBall.id,
        pocketId: bank.pocketId,
        strike: bank.strike,
        aimAngle: bank.aimAngle,
        cuePath: fullSim.paths['cue'] ?? [],
        objectPath: fullSim.paths[String(lowestBall.id)] ?? [],
        ghostBall: bank.ghostBall,
        finalCuePosition: cueStop,
        landingZone: landing?.polygon,
        layoutBefore: cloneLayout(layout),
        layoutAfter: buildPostShotLayout(layout, fullSim),
        reason: mainReason,
        cueBallRailContacts: fullSim.cueBallRailContacts,
        isPot: true,
      }

      return {
        kind: 'bank-1-rail',
        label: `1-rail bank on the ${lowestBall.id}-ball into the ${pocketLabel(bank.pocketId)} (approximate)`,
        reason: mainReason,
        isApproximate: true,
        targetBallId: lowestBall.id,
        targetPocketId: bank.pocketId,
        strike: bank.strike,
        aimAngle: bank.aimAngle,
        ghostBall: bank.ghostBall,
        simulation: fullSim,
        landingZone: landing?.polygon,
        nextTwoBalls: runout.steps.slice(0, 2),
        fullPlan: [firstStep, ...runout.steps],
        stalledAtBallId: runout.stalledAtBallId,
        computeTimeMs: nowMs() - start,
      }
    }

    // Step 2c: directly reachable, no clean direct pot or kiss-free bank -> simplest legal hit only
    const legalHit = searchSimpleLegalHit(
      layout,
      cueBall.position,
      lowestBall.position,
      lowestBall.id,
      reachability.clearAimAngles,
    )

    if (legalHit) {
      const fullSim = simulate(layout, legalHit.strike, legalHit.aimAngle, {
        recordPaths: true,
        maxTimeSeconds: 12,
      })
      const cueStop = fullSim.finalPositions['cue']
      const landing = cueStop
        ? computeLandingZone(layout, legalHit.strike, legalHit.aimAngle, cueStop)
        : undefined
      const ghostBall = findGhostBallFromPath(fullSim.paths['cue'] ?? [], lowestBall.position)

      return {
        kind: 'legal-hit-only',
        label: `No good pot found — legal hit only on the ${lowestBall.id}-ball`,
        reason: buildLegalHitReason(lowestBall.id),
        isApproximate: true,
        targetBallId: lowestBall.id,
        strike: legalHit.strike,
        aimAngle: legalHit.aimAngle,
        ghostBall,
        simulation: fullSim,
        landingZone: landing?.polygon,
        nextTwoBalls: [],
        computeTimeMs: nowMs() - start,
      }
    }

    return {
      kind: 'no-shot',
      label: 'No good pot found',
      reason: `No clean direct pot or simple legal hit could be found on the ${lowestBall.id}-ball.`,
      isApproximate: true,
      targetBallId: lowestBall.id,
      computeTimeMs: nowMs() - start,
    }
  }

  // Step 2b: snookered -> try 1-rail kick, then 2-rail kick
  const kick1 = searchOneRailKick(layout, cueBall.position, lowestBall.position, lowestBall.id)
  if (kick1) {
    const fullSim = simulate(layout, kick1.strike, kick1.aimAngle, {
      recordPaths: true,
      maxTimeSeconds: 12,
    })
    const cueStop = fullSim.finalPositions['cue']
    const landing = cueStop
      ? computeLandingZone(layout, kick1.strike, kick1.aimAngle, cueStop)
      : undefined
    const ghostBall = findGhostBallFromPath(fullSim.paths['cue'] ?? [], lowestBall.position)

    return {
      kind: 'kick-1-rail',
      label: `1-rail kick at the ${lowestBall.id}-ball (approximate)`,
      reason: buildKickReason(lowestBall.id, 1, kick1.pottedTarget),
      isApproximate: true,
      targetBallId: lowestBall.id,
      strike: kick1.strike,
      aimAngle: kick1.aimAngle,
      ghostBall,
      simulation: fullSim,
      landingZone: landing?.polygon,
      nextTwoBalls: [],
      computeTimeMs: nowMs() - start,
    }
  }

  const kick2 = searchTwoRailKick(layout, cueBall.position, lowestBall.position, lowestBall.id)
  if (kick2) {
    const fullSim = simulate(layout, kick2.strike, kick2.aimAngle, {
      recordPaths: true,
      maxTimeSeconds: 12,
    })
    const cueStop = fullSim.finalPositions['cue']
    const landing = cueStop
      ? computeLandingZone(layout, kick2.strike, kick2.aimAngle, cueStop)
      : undefined
    const ghostBall = findGhostBallFromPath(fullSim.paths['cue'] ?? [], lowestBall.position)

    return {
      kind: 'kick-2-rail',
      label: `2-rail kick at the ${lowestBall.id}-ball (approximate)`,
      reason: buildKickReason(lowestBall.id, 2, kick2.pottedTarget),
      isApproximate: true,
      targetBallId: lowestBall.id,
      strike: kick2.strike,
      aimAngle: kick2.aimAngle,
      ghostBall,
      simulation: fullSim,
      landingZone: landing?.polygon,
      nextTwoBalls: [],
      computeTimeMs: nowMs() - start,
    }
  }

  return {
    kind: 'no-shot',
    label: `No valid kick found for the ${lowestBall.id}-ball`,
    reason: `The ${lowestBall.id}-ball is snookered and no reliable 1-rail or 2-rail kick was found.`,
    isApproximate: true,
    targetBallId: lowestBall.id,
    computeTimeMs: nowMs() - start,
  }
}
