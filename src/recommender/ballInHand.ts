import {
  BALL_RADIUS,
  HALF_LENGTH,
  HALF_WIDTH,
  POCKETS,
  POCKET_AIM_TARGETS,
  cloneLayout,
  getSortedObjectBalls,
  isInsidePlayingSurface,
  overlapsAny,
  type BallPlacement,
  type CueStrike,
  type Layout,
  type ObjectBallId,
  type PocketId,
  type Point,
} from '../table/model'
import { simulate, type SimulationResult } from '../physics'
import { searchOneRailBank } from './banks'
import { buildPostShotLayout, isCleanDirectPot } from './directPot'
import {
  angleDiffRad,
  computeGhostBall,
  dist,
  evaluateNextBallPosition,
  isCorridorClear,
  pocketLabel,
} from './geometry'
import { planRunout } from './lookahead'
import { formatRouteSummary, getSpinFamily, isMeaningfullyDifferentRoute } from './planSummary'
import { buildBallInHandReason, buildBankReason } from './reason'
import type { AlternativeRunout, LookaheadStep, ShotRecommendation } from './types'
import { computeLandingZone } from './uncertainty'
import { SEARCH_LIMITS, SHOT_WEIGHTS } from './weights'

interface PlacementSeed {
  cuePos: Point
  pocketId: PocketId
  ghostBall: Point
  aimAngle: number
  cutDeg: number
  cueToGhostDist: number
  objToPocketDist: number
  railBridgePenalty: number
  priorityScore: number
}

interface BihFinalist {
  seed: PlacementSeed
  layoutWithCue: Layout
  strike: CueStrike
  aimAngle: number
  sim: SimulationResult
  preliminaryScore: number
  finalScore: number
  scratchRiskCount: number
}

/**
 * Generate natural, comfortable Ball-in-Hand cue ball placements around `targetBall`
 * for all geometrically open pockets.
 */
function generateBallInHandPlacements(
  objectBalls: readonly BallPlacement[],
  targetBall: BallPlacement & { id: ObjectBallId },
  isLastBall: boolean,
): PlacementSeed[] {
  const seeds: PlacementSeed[] = []
  const cutAnglesDeg = isLastBall ? [0, 12, -12] : [0, 14, -14, 28, -28]
  const distancesM = isLastBall ? [0.28, 0.45] : [0.26, 0.46]

  for (const pocket of POCKETS) {
    const pocketTarget = POCKET_AIM_TARGETS[pocket.id]
    if (!isCorridorClear(targetBall.position, pocketTarget, objectBalls, [targetBall.id], 0)) {
      continue
    }

    const objToPocketAngle = Math.atan2(
      pocketTarget.y - targetBall.position.y,
      pocketTarget.x - targetBall.position.x,
    )
    if (!pocket.isCorner) {
      const normalAngle = pocket.id === 'top-middle' ? Math.PI / 2 : -Math.PI / 2
      const sideAngleDeg = (angleDiffRad(objToPocketAngle, normalAngle) * 180) / Math.PI
      if (sideAngleDeg > SEARCH_LIMITS.maxSidePocketAngleFromNormalDeg) continue
    }

    const ghostBall = computeGhostBall(targetBall.position, pocketTarget)
    if (!isInsidePlayingSurface(ghostBall)) continue

    const backAngle = objToPocketAngle + Math.PI
    const objToPocketDist = dist(targetBall.position, pocketTarget)

    for (const cutDeg of cutAnglesDeg) {
      const rayAngle = backAngle + (cutDeg * Math.PI) / 180
      for (const d of distancesM) {
        const cuePos: Point = {
          x: ghostBall.x + Math.cos(rayAngle) * d,
          y: ghostBall.y + Math.sin(rayAngle) * d,
        }
        if (!isInsidePlayingSurface(cuePos)) continue
        if (overlapsAny(cuePos, objectBalls, 0.004)) continue
        if (!isCorridorClear(cuePos, ghostBall, objectBalls, [targetBall.id], 0.002)) continue

        const aimAngle = Math.atan2(ghostBall.y - cuePos.y, ghostBall.x - cuePos.x)
        const railMargin = Math.min(
          HALF_LENGTH - BALL_RADIUS - Math.abs(cuePos.x),
          HALF_WIDTH - BALL_RADIUS - Math.abs(cuePos.y),
        )
        // Prefer placing cue ball comfortably off the rails so player has an easy bridge
        const railBridgePenalty = railMargin < 0.06 ? 12 : railMargin < 0.12 ? 4 : 0
        const absCut = Math.abs(cutDeg)

        const priorityScore =
          absCut * 0.6 + objToPocketDist * 14 + d * 8 + railBridgePenalty

        seeds.push({
          cuePos,
          pocketId: pocket.id,
          ghostBall,
          aimAngle,
          cutDeg: absCut,
          cueToGhostDist: d,
          objToPocketDist,
          railBridgePenalty,
          priorityScore,
        })
      }
    }
  }

  seeds.sort((a, b) => a.priorityScore - b.priorityScore)
  return seeds.slice(0, isLastBall ? 8 : 16)
}

/**
 * Recommend the optimal cue-ball placement AND full-table run-out with Ball in Hand.
 */
export function recommendBallInHand(layout: Layout, startTimeMs: number): ShotRecommendation {
  const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

  const objectBalls = layout.balls.filter((b) => b.id !== 'cue')
  const sortedObjs = getSortedObjectBalls({ balls: objectBalls })
  const lowestBall = sortedObjs[0]

  if (!lowestBall) {
    return {
      kind: 'no-shot',
      label: 'Place at least one object ball',
      reason: 'Add at least one object ball on the table to plan a Ball-in-Hand run-out.',
      isApproximate: true,
      targetBallId: null,
      isBallInHand: true,
      computeTimeMs: nowMs() - startTimeMs,
    }
  }

  const isLastBall = sortedObjs.length === 1
  const nextBallObj = sortedObjs.length > 1 ? sortedObjs[1]! : null
  const ballAfterNextObj = sortedObjs.length > 2 ? sortedObjs[2]! : null
  const remainingAfterFirst = Math.max(0, sortedObjs.length - 1)

  const seeds = generateBallInHandPlacements(objectBalls, lowestBall, isLastBall)

  const strikes: CueStrike[] = isLastBall
    ? [
        { power: 3, tipsHigh: 0, tipsRight: 0 },
        { power: 4, tipsHigh: 0, tipsRight: 0 },
        { power: 4, tipsHigh: -1, tipsRight: 0 },
      ]
    : [
        { power: 3, tipsHigh: 0, tipsRight: 0 },
        { power: 4, tipsHigh: 0, tipsRight: 0 },
        { power: 4, tipsHigh: 1.5, tipsRight: 0 },
        { power: 5, tipsHigh: 1.5, tipsRight: 0 },
        { power: 4, tipsHigh: -1.5, tipsRight: 0 },
        { power: 5, tipsHigh: -2, tipsRight: 0 },
      ]

  const candidates: BihFinalist[] = []

  for (const seed of seeds) {
    const layoutWithCue: Layout = {
      balls: [{ id: 'cue', position: seed.cuePos }, ...objectBalls],
    }
    const d = Math.max(0.18, seed.cueToGhostDist)
    const shifts = [0, 0.0008, -0.0008, 0.0018, -0.0018, 0.003, -0.003]

    for (const strike of strikes) {
      let foundAim: { aim: number; sim: SimulationResult } | null = null
      for (const shift of shifts) {
        const aim = seed.aimAngle + shift / d
        const sim = simulate(layoutWithCue, strike, aim, {
          recordPaths: false,
          maxTimeSeconds: 10,
        })
        if (isCleanDirectPot(sim, lowestBall.id, seed.pocketId, lowestBall.position)) {
          foundAim = { aim, sim }
          break
        }
      }
      if (!foundAim) continue
      const cueStop = foundAim.sim.finalPositions['cue']
      if (!cueStop) continue

      const postLayout = buildPostShotLayout(layoutWithCue, foundAim.sim)

      // Count unintended disturbances
      let disturbed = 0
      for (const b of objectBalls) {
        if (b.id === lowestBall.id) continue
        const end = foundAim.sim.finalPositions[String(b.id)]
        if (!end || dist(b.position, end) > 0.015) disturbed++
      }

      let nextPenalty = 0
      let hasNextDirectPot = true
      if (!isLastBall && nextBallObj) {
        const rem = getSortedObjectBalls(postLayout)
        if (rem[0]) {
          const ev = evaluateNextBallPosition(
            cueStop,
            postLayout.balls,
            rem[0].id,
            ballAfterNextObj ? ballAfterNextObj.id : null,
          )
          nextPenalty = ev.penalty
          hasNextDirectPot = ev.hasDirectPot
          if (disturbed > 0 && !hasNextDirectPot) continue
        }
      }

      const W = SHOT_WEIGHTS
      const rails = foundAim.sim.cueBallRailContacts
      const preliminaryScore =
        Math.pow(seed.cutDeg / 75, 1.7) * W.potCutAngleWeight +
        seed.cueToGhostDist * W.potCueToObjDistWeight +
        seed.objToPocketDist * W.potObjToPocketDistWeight +
        seed.railBridgePenalty +
        (isLastBall ? 0 : nextPenalty) +
        disturbed * W.disturbancePenalty +
        rails * W.railContactLinear +
        rails * rails * W.railContactQuadratic +
        Math.max(0, strike.power - 2) * W.powerLinear +
        Math.max(0, Math.abs(strike.tipsHigh) - 1.5) * W.extremeVerticalSpinWeight

      candidates.push({
        seed,
        layoutWithCue,
        strike,
        aimAngle: foundAim.aim,
        sim: foundAim.sim,
        preliminaryScore,
        finalScore: preliminaryScore,
        scratchRiskCount: 0,
      })
    }
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => a.preliminaryScore - b.preliminaryScore)
    // Pick up to top 3 spatially diverse finalists (different placements or pockets) for scratch check + beam runout
    const finalists: BihFinalist[] = []
    const maxFinalists = isLastBall ? 2 : 3
    for (const c of candidates) {
      if (finalists.length >= maxFinalists) break
      const cStop = c.sim.finalPositions['cue']
      const isDistinct =
        finalists.length === 0 ||
        finalists.every((prev) => {
          if (prev.seed.pocketId !== c.seed.pocketId) return true
          if (prev.sim.cueBallRailContacts !== c.sim.cueBallRailContacts) return true
          if (getSpinFamily(prev.strike) !== getSpinFamily(c.strike)) return true
          if (dist(prev.seed.cuePos, c.seed.cuePos) >= 0.24) return true
          const pStop = prev.sim.finalPositions['cue']
          if (cStop && pStop && dist(cStop, pStop) >= 0.24) return true
          return false
        })
      if (isDistinct) finalists.push(c)
    }

    const evaluated = finalists.map((cand) => {
      // Quick scratch perturbation check
      let scratchCount = 0
      for (const dp of [-0.4, 0.4]) {
        const pRes = simulate(
          cand.layoutWithCue,
          { ...cand.strike, power: Math.max(1, Math.min(10, cand.strike.power + dp)) },
          cand.aimAngle,
          { recordPaths: false, maxTimeSeconds: 9 },
        )
        if (pRes.cueBallScratched) scratchCount++
      }
      cand.scratchRiskCount = scratchCount
      cand.finalScore = cand.preliminaryScore + scratchCount * SHOT_WEIGHTS.scratchPerturbationPenalty

      const runout = isLastBall
        ? { steps: [] as LookaheadStep[], stalledAtBallId: null as ObjectBallId | null, sequenceScore: 0 }
        : planRunout(buildPostShotLayout(cand.layoutWithCue, cand.sim), remainingAfterFirst, {
            beamWidth: remainingAfterFirst >= 4 ? 2 : 3,
            budgetMs: 550,
          })

      const clearedWholeTable = runout.stalledAtBallId === null && remainingAfterFirst > 0
      const seqContribution =
        runout.steps.length > 0 ? (runout.sequenceScore / runout.steps.length) * 0.25 : 0
      const combined =
        cand.finalScore +
        seqContribution +
        (runout.steps.length >= 2 ? SHOT_WEIGHTS.lookaheadSecondBallBonus : 0) +
        runout.steps.length * SHOT_WEIGHTS.lookaheadPerBallBonus +
        (clearedWholeTable ? SHOT_WEIGHTS.lookaheadFullClearBonus : 0)

      return { cand, runout, combined }
    })

    evaluated.sort((a, b) => a.combined - b.combined)
    const bestEntry = evaluated[0]!
    const winner = bestEntry.cand
    const winnerRunout = bestEntry.runout

    const hydrateBihFirst = (cand: BihFinalist, computeCloud: boolean) => {
      const fullSim = simulate(cand.layoutWithCue, cand.strike, cand.aimAngle, {
        recordPaths: true,
        maxTimeSeconds: 12,
      })
      const cueStop = fullSim.finalPositions['cue']
      const landing =
        computeCloud && cueStop
          ? computeLandingZone(cand.layoutWithCue, cand.strike, cand.aimAngle, cueStop)
          : undefined
      const reason = buildBallInHandReason(
        lowestBall.id,
        cand.seed.pocketId,
        nextBallObj ? nextBallObj.id : null,
        isLastBall,
      )
      const step: LookaheadStep = {
        ballId: lowestBall.id,
        pocketId: cand.seed.pocketId,
        strike: cand.strike,
        aimAngle: cand.aimAngle,
        cuePath: fullSim.paths['cue'] ?? [],
        objectPath: fullSim.paths[String(lowestBall.id)] ?? [],
        ghostBall: cand.seed.ghostBall,
        finalCuePosition: cueStop,
        landingZone: landing?.polygon,
        layoutBefore: cloneLayout(cand.layoutWithCue),
        layoutAfter: buildPostShotLayout(cand.layoutWithCue, fullSim),
        reason,
        cueBallRailContacts: fullSim.cueBallRailContacts,
        isPot: true,
        contactState: fullSim.cueContactState,
      }
      return { fullSim, landing, reason, step }
    }

    const mainHydrated = hydrateBihFirst(winner, true)
    const fullPlan: LookaheadStep[] = [mainHydrated.step, ...winnerRunout.steps]

    let alternativePlan: AlternativeRunout | null = null
    if (!isLastBall) {
      for (const runnerUp of evaluated.slice(1)) {
        if (runnerUp.cand.scratchRiskCount > 0) continue
        if (
          runnerUp.combined > bestEntry.combined + 55 &&
          runnerUp.runout.steps.length < winnerRunout.steps.length
        ) {
          continue
        }
        const altHydrated = hydrateBihFirst(runnerUp.cand, false)
        if (!isMeaningfullyDifferentRoute(mainHydrated.step, altHydrated.step, true)) {
          continue
        }
        alternativePlan = {
          summary: formatRouteSummary(altHydrated.step, mainHydrated.step),
          fullPlan: [altHydrated.step, ...runnerUp.runout.steps],
          stalledAtBallId: runnerUp.runout.stalledAtBallId,
          totalScore: runnerUp.combined,
        }
        break
      }
    }

    return {
      kind: 'direct-pot',
      label: `Ball in hand: pot the ${lowestBall.id}-ball into the ${pocketLabel(winner.seed.pocketId)}`,
      reason: mainHydrated.reason,
      isApproximate: true,
      targetBallId: lowestBall.id,
      targetPocketId: winner.seed.pocketId,
      strike: winner.strike,
      aimAngle: winner.aimAngle,
      ghostBall: winner.seed.ghostBall,
      simulation: mainHydrated.fullSim,
      landingZone: mainHydrated.landing?.polygon,
      nextTwoBalls: winnerRunout.steps.slice(0, 2),
      fullPlan,
      stalledAtBallId: winnerRunout.stalledAtBallId,
      alternativePlan,
      contactState: mainHydrated.fullSim.cueContactState,
      isBallInHand: true,
      recommendedCuePosition: winner.seed.cuePos,
      computeTimeMs: nowMs() - startTimeMs,
    }
  }

  // Fallback when all 6 direct pockets on lowestBall are blocked even with Ball in Hand:
  // try a clean 1-rail bank from a few open cue-ball positions around the centre
  const fallbackSpots: Point[] = [
    { x: 0, y: 0 },
    { x: -0.5, y: 0 },
    { x: 0.5, y: 0 },
    { x: 0, y: 0.25 },
    { x: 0, y: -0.25 },
  ].filter((p) => !overlapsAny(p, objectBalls, 0.005))

  for (const spot of fallbackSpots) {
    const layoutWithCue: Layout = {
      balls: [{ id: 'cue', position: spot }, ...objectBalls],
    }
    const bank = searchOneRailBank(layoutWithCue, spot, lowestBall)
    if (bank) {
      const fullSim = simulate(layoutWithCue, bank.strike, bank.aimAngle, {
        recordPaths: true,
        maxTimeSeconds: 12,
      })
      const cueStop = fullSim.finalPositions['cue']
      const landing = cueStop
        ? computeLandingZone(layoutWithCue, bank.strike, bank.aimAngle, cueStop)
        : undefined
      const runout = isLastBall
        ? { steps: [] as LookaheadStep[], stalledAtBallId: null }
        : planRunout(buildPostShotLayout(layoutWithCue, fullSim), remainingAfterFirst)
      const reason = buildBankReason(
        lowestBall.id,
        bank.pocketId,
        nextBallObj ? nextBallObj.id : null,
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
        layoutBefore: cloneLayout(layoutWithCue),
        layoutAfter: buildPostShotLayout(layoutWithCue, fullSim),
        reason,
        cueBallRailContacts: fullSim.cueBallRailContacts,
        isPot: true,
        contactState: fullSim.cueContactState,
      }
      return {
        kind: 'bank-1-rail',
        label: `Ball in hand: 1-rail bank on the ${lowestBall.id}-ball into the ${pocketLabel(bank.pocketId)} (approximate)`,
        reason,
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
        contactState: fullSim.cueContactState,
        isBallInHand: true,
        recommendedCuePosition: spot,
        computeTimeMs: nowMs() - startTimeMs,
      }
    }
  }

  return {
    kind: 'no-shot',
    label: `No clean Ball-in-Hand pot found for the ${lowestBall.id}-ball`,
    reason: `All pockets for the ${lowestBall.id}-ball are blocked even with Ball in Hand.`,
    isApproximate: true,
    targetBallId: lowestBall.id,
    isBallInHand: true,
    computeTimeMs: nowMs() - startTimeMs,
  }
}
