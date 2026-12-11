import {
  cloneLayout,
  describeSpin,
  getCueBall,
  getLowestObjectBall,
  getSortedObjectBalls,
  type Layout,
  type Point,
} from '../table/model'
import { simulate } from '../physics'
import { recommendBallInHand } from './ballInHand'
import { searchOneRailBank } from './banks'
import { buildPostShotLayout, searchDirectPots, type DirectPotCandidate } from './directPot'
import { canCueReachTargetDirectly, dist, pocketLabel } from './geometry'
import { searchOneRailKick, searchSimpleLegalHit, searchTwoRailKick } from './kicks'
import { planRunout } from './lookahead'
import {
  buildBankReason,
  buildDirectPotReason,
  buildKickReason,
  buildLegalHitReason,
} from './reason'
import type { AlternativeRunout, LookaheadStep, RecommendOptions, ShotRecommendation } from './types'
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
      // Pick up to 3 spatially diverse Shot-1 finalists (different pockets or cue stops >= 15 cm apart)
      // so beam search compares genuinely different routes (e.g. follow vs draw vs 1-rail)!
      const remainingAfterFirst = Math.max(0, sortedObjs.length - 1)
      const topCandidates: DirectPotCandidate[] = []
      const maxFinalists = isLastBall ? 1 : 3
      for (const c of directCandidates) {
        if (topCandidates.length >= maxFinalists) break
        const cStop = c.sim.finalPositions['cue']
        const isDistinct =
          topCandidates.length === 0 ||
          topCandidates.every((prev) => {
            const pStop = prev.sim.finalPositions['cue']
            if (prev.pocketGeom.pocket.id !== c.pocketGeom.pocket.id) return true
            if (!cStop || !pStop) return true
            return dist(cStop, pStop) >= 0.15
          })
        if (isDistinct) topCandidates.push(c)
      }

      const scoreWithRunout = (
        baseScore: number,
        stepsCount: number,
        stalledAtBallId: number | null,
        sequenceScore: number,
      ): number => {
        const clearedWholeTable = stalledAtBallId === null && remainingAfterFirst > 0
        // Tie-break smoothly by cumulative route difficulty (scaled mildly so Shot 1 safety still leads)
        const seqContribution = stepsCount > 0 ? (sequenceScore / stepsCount) * 0.25 : 0
        return (
          baseScore +
          seqContribution +
          (stepsCount >= 2 ? SHOT_WEIGHTS.lookaheadSecondBallBonus : 0) +
          stepsCount * SHOT_WEIGHTS.lookaheadPerBallBonus +
          (clearedWholeTable ? SHOT_WEIGHTS.lookaheadFullClearBonus : 0)
        )
      }

      const evaluated = topCandidates.map((cand) => {
        const runout = isLastBall
          ? { steps: [] as LookaheadStep[], stalledAtBallId: null, sequenceScore: 0 }
          : planRunout(buildPostShotLayout(layout, cand.sim), remainingAfterFirst, {
              beamWidth: remainingAfterFirst >= 4 ? 2 : 3,
              budgetMs: 650,
            })
        const combinedScore = scoreWithRunout(
          cand.finalScore,
          runout.steps.length,
          runout.stalledAtBallId,
          runout.sequenceScore,
        )
        return { cand, runout, combinedScore }
      })

      evaluated.sort((a, b) => a.combinedScore - b.combinedScore)
      const bestEntry = evaluated[0]!
      const winner = bestEntry.cand
      const winnerRunout = bestEntry.runout

      const hydrateFirstStep = (
        cand: DirectPotCandidate,
        avoidedScratch: boolean,
        computeCloud: boolean,
      ) => {
        const fullSim = simulate(layout, cand.strike, cand.aimAngle, {
          recordPaths: true,
          maxTimeSeconds: 12,
        })
        const cueStop = fullSim.finalPositions['cue']
        const landing =
          computeCloud && cueStop
            ? computeLandingZone(layout, cand.strike, cand.aimAngle, cueStop)
            : undefined
        const reason = buildDirectPotReason({
          targetBallId: lowestBall.id,
          pocketId: cand.pocketGeom.pocket.id,
          nextBallId,
          hasNextDirectPot: cand.hasNextDirectPot,
          cueRailContacts: fullSim.cueBallRailContacts,
          strike: cand.strike,
          isLastBall,
          avoidedScratch,
        })
        const step: LookaheadStep = {
          ballId: lowestBall.id,
          pocketId: cand.pocketGeom.pocket.id,
          strike: cand.strike,
          aimAngle: cand.aimAngle,
          cuePath: fullSim.paths['cue'] ?? [],
          objectPath: fullSim.paths[String(lowestBall.id)] ?? [],
          ghostBall: cand.pocketGeom.ghostBall,
          finalCuePosition: cueStop,
          landingZone: landing?.polygon,
          layoutBefore: cloneLayout(layout),
          layoutAfter: buildPostShotLayout(layout, fullSim),
          reason,
          cueBallRailContacts: fullSim.cueBallRailContacts,
          isPot: true,
        }
        return { fullSim, landing, reason, step }
      }

      const avoidedScratch =
        directCandidates.some((c) => c.scratchRiskCount > 0) && winner.scratchRiskCount === 0
      const mainHydrated = hydrateFirstStep(winner, avoidedScratch, true)
      const fullPlan: LookaheadStep[] = [mainHydrated.step, ...winnerRunout.steps]

      // Build optional Plan B (Alternative route) if a genuinely distinct second candidate is reasonable
      let alternativePlan: AlternativeRunout | null = null
      const runnerUp = evaluated[1]
      if (!isLastBall && runnerUp && runnerUp.cand.scratchRiskCount === 0) {
        const altHydrated = hydrateFirstStep(runnerUp.cand, false, false)
        const spinLabel = describeSpin(runnerUp.cand.strike.tipsRight, runnerUp.cand.strike.tipsHigh)
        const railLabel =
          altHydrated.fullSim.cueBallRailContacts === 0
            ? 'no rails'
            : `${altHydrated.fullSim.cueBallRailContacts} rail${altHydrated.fullSim.cueBallRailContacts > 1 ? 's' : ''}`
        alternativePlan = {
          summary: `${spinLabel}, ${railLabel}`,
          fullPlan: [altHydrated.step, ...runnerUp.runout.steps],
          stalledAtBallId: runnerUp.runout.stalledAtBallId,
          totalScore: runnerUp.combinedScore,
        }
      }

      return {
        kind: 'direct-pot',
        label: `Pot the ${lowestBall.id}-ball into the ${pocketLabel(winner.pocketGeom.pocket.id)}`,
        reason: mainHydrated.reason,
        isApproximate: true,
        targetBallId: lowestBall.id,
        targetPocketId: winner.pocketGeom.pocket.id,
        strike: winner.strike,
        aimAngle: winner.aimAngle,
        ghostBall: winner.pocketGeom.ghostBall,
        simulation: mainHydrated.fullSim,
        landingZone: mainHydrated.landing?.polygon,
        nextTwoBalls: winnerRunout.steps.slice(0, 2),
        fullPlan,
        stalledAtBallId: winnerRunout.stalledAtBallId,
        alternativePlan,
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
