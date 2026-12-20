import {
  MAX_BALL_X,
  MAX_BALL_Y,
  getSortedObjectBalls,
  type BallId,
  type BallPlacement,
  type CueStrike,
  type Layout,
  type ObjectBallId,
  type PocketId,
  type Point,
} from '../table/model'
import { simulate, type SimulationResult } from '../physics'
import {
  dist,
  evaluateNextBallPosition,
  findFeasiblePocketGeometries,
  type PocketCandidateGeometry,
} from './geometry'
import { SEARCH_LIMITS, SHOT_WEIGHTS } from './weights'

export interface DirectPotCandidate {
  pocketGeom: PocketCandidateGeometry
  strike: CueStrike
  aimAngle: number
  sim: SimulationResult
  preliminaryScore: number
  finalScore: number
  hasNextDirectPot: boolean
  scratchRiskCount: number
  disturbedCount: number
  marginPots: number
}

/**
 * Determine whether a direct pot is a low-percentage / tough cut (e.g. long thin cut down a rail)
 * where the player should also be offered a Smart Safety (and 1-Rail Bank if available).
 */
export function isToughDirectPot(cand: DirectPotCandidate): boolean {
  const g = cand.pocketGeom
  const L = SEARCH_LIMITS
  if (
    g.cutAngleDeg >= L.toughPotLongCutDeg &&
    (g.objToPocketDist >= L.toughPotLongObjDistM || g.cueToGhostDist >= L.toughPotLongCueDistM)
  ) {
    return true
  }
  if (g.cutAngleDeg >= L.toughPotThinCutDeg && g.objToPocketDist >= L.toughPotThinObjDistM) {
    return true
  }
  if (!g.pocket.isCorner && g.sidePocketAngleDeg >= L.toughPotSideAngleDeg) {
    return true
  }
  if (cand.marginPots <= 1 && g.staticPotDifficulty >= L.toughPotMinStaticDifficulty) {
    return true
  }
  return false
}

/**
 * Determine which rail (if any) a ball starts nearly frozen to.
 */
function startingFrozenRail(pos: Point): string | null {
  const tol = 0.012
  if (pos.y >= MAX_BALL_Y - tol) return 'L'
  if (pos.y <= -MAX_BALL_Y + tol) return 'l'
  if (pos.x >= MAX_BALL_X - tol) return 'S'
  if (pos.x <= -MAX_BALL_X + tol) return 's'
  return null
}

/**
 * Verify that a simulation result cleanly pockets `targetId` directly into `expectedPocketId`:
 * - cue ball hits targetId first
 * - cue ball does not scratch
 * - targetId is pocketed into expectedPocketId
 * - targetId did NOT bounce off a rail or collide with another object ball before being pocketed
 *   (if target starts frozen to a rail, sliding along that same rail into a corner is permitted)
 */
export function isCleanDirectPot(
  res: SimulationResult,
  targetId: ObjectBallId,
  expectedPocketId: PocketId,
  targetStartPos?: Point,
): boolean {
  if (!res.stoppedCleanly) return false
  if (res.firstHitBallId !== targetId) return false
  if (res.cueBallScratched) return false

  const potRecord = res.pocketedBalls.find((p) => p.id === targetId)
  if (!potRecord || potRecord.pocketId !== expectedPocketId) return false

  const potTime = potRecord.timeMs
  const allowedSlideRail = targetStartPos ? startingFrozenRail(targetStartPos) : null

  for (const ev of res.events) {
    if (ev.timeMs > potTime) break
    // Reject if target ball hit a rail (bank shot) before pocketing
    if (
      ev.type === 'cushion' &&
      ev.ballId === targetId &&
      ev.cushion !== undefined &&
      ev.cushion !== 'knuckle' &&
      ev.cushion !== allowedSlideRail
    ) {
      return false
    }
    // Reject if target ball hit another object ball (combo/carom/kiss) before pocketing
    if (ev.type === 'collision') {
      const involvesTarget = ev.ballId === targetId || ev.otherBallId === targetId
      const involvesCue = ev.ballId === 'cue' || ev.otherBallId === 'cue'
      if (involvesTarget && !involvesCue) {
        return false
      }
    }
  }

  return true
}

/** Build the post-shot Layout of remaining balls from a SimulationResult */
export function buildPostShotLayout(
  originalLayout: Layout,
  res: SimulationResult,
): Layout {
  const pocketedSet = new Set<BallId>(res.pocketedBalls.map((p) => p.id))
  const balls: BallPlacement[] = []
  for (const b of originalLayout.balls) {
    if (pocketedSet.has(b.id)) continue
    const finalPos = res.finalPositions[String(b.id)]
    if (finalPos) {
      balls.push({ id: b.id, position: { ...finalPos } })
    }
  }
  return { balls }
}

/**
 * Try the geometric aim angle and distance-scaled throw-compensation offsets to find an aim angle
 * that cleanly pots the target ball under full spin/throw physics.
 * Scaling offsets by 1 / cueToGhostDist keeps contact-point steps fine on long shots and wide enough on short shots.
 */
function findPottingAimWithThrowCompensation(
  layout: Layout,
  pocketGeom: PocketCandidateGeometry,
  strike: CueStrike,
  targetId: ObjectBallId,
  targetStartPos: Point,
): { aimAngle: number; sim: SimulationResult } | null {
  // Lateral shift at the ghost ball in metres (~0.6 mm .. 4.5 mm -> ~0.6 deg .. 4.5 deg OB throw compensation)
  const d = Math.max(0.18, pocketGeom.cueToGhostDist)
  const lateralShiftsM = [0, 0.0008, -0.0008, 0.0018, -0.0018, 0.0032, -0.0032, 0.005, -0.005]
  for (const shift of lateralShiftsM) {
    const aim = pocketGeom.aimAngle + shift / d
    const sim = simulate(layout, strike, aim, {
      recordPaths: false,
      maxTimeSeconds: 11,
    })
    if (isCleanDirectPot(sim, targetId, pocketGeom.pocket.id, targetStartPos)) {
      return { aimAngle: aim, sim }
    }
  }
  return null
}

/**
 * Count how many non-target object balls were moved noticeably (> 1.5 cm) by the shot.
 */
function countDisturbedBalls(
  layout: Layout,
  res: SimulationResult,
  targetId: ObjectBallId,
): number {
  let count = 0
  for (const b of layout.balls) {
    if (b.id === 'cue' || b.id === targetId) continue
    const end = res.finalPositions[String(b.id)]
    if (!end || dist(b.position, end) > 0.015) {
      count++
    }
  }
  return count
}

function scoreCandidate(
  pocketGeom: PocketCandidateGeometry,
  strike: CueStrike,
  sim: SimulationResult,
  nextBallPenalty: number,
  disturbedCount: number,
  scratchRiskCount: number,
  isLastBall: boolean,
): number {
  const W = SHOT_WEIGHTS
  const cutNorm = Math.pow(pocketGeom.cutAngleDeg / 75, 1.7)
  const sideNorm = !pocketGeom.pocket.isCorner
    ? Math.pow(pocketGeom.sidePocketAngleDeg / 56, 2) * 0.6
    : 0

  const potScore =
    cutNorm * W.potCutAngleWeight +
    pocketGeom.cueToGhostDist * W.potCueToObjDistWeight +
    pocketGeom.objToPocketDist * W.potObjToPocketDistWeight +
    sideNorm * W.potSidePocketAnglePenalty

  const rails = sim.cueBallRailContacts
  const railScore =
    rails * W.railContactLinear + rails * rails * W.railContactQuadratic

  const powerOver2 = Math.max(0, strike.power - 2)
  const powerOver6 = Math.max(0, strike.power - 6)
  const powerScore =
    powerOver2 * W.powerLinear + powerOver6 * powerOver6 * W.highPowerExtra

  const spinScore =
    Math.abs(strike.tipsRight) * W.sideSpinWeight +
    Math.max(0, Math.abs(strike.tipsHigh) - 1.5) * W.extremeVerticalSpinWeight

  const scratchScore = scratchRiskCount * W.scratchPerturbationPenalty
  const disturbanceScore = disturbedCount * W.disturbancePenalty

  if (isLastBall) {
    // On the last ball, position doesn't matter — optimize for safest pot, no scratch, controlled speed, low spin
    return potScore * 1.35 + scratchScore + powerScore + spinScore * 1.4 + railScore * 0.35
  }

  return (
    potScore +
    nextBallPenalty +
    scratchScore +
    disturbanceScore +
    railScore +
    powerScore +
    spinScore
  )
}

/**
 * Search direct pots for the lowest-numbered ball and return ranked valid candidates.
 */
export function searchDirectPots(
  layout: Layout,
  cuePos: Point,
  targetBall: BallPlacement & { id: ObjectBallId },
): DirectPotCandidate[] {
  const sortedObj = getSortedObjectBalls(layout)
  const isLastBall = sortedObj.length === 1
  const nextBallObj = sortedObj.length > 1 ? sortedObj[1]! : null
  const ballAfterNextObj = sortedObj.length > 2 ? sortedObj[2]! : null

  const pocketGeoms = findFeasiblePocketGeometries(
    cuePos,
    targetBall.position,
    targetBall.id,
    layout,
  )
  if (pocketGeoms.length === 0) return []

  // Keep up to top 3 geometrically viable pockets so search stays fast (< 1.5s)
  const activePockets = pocketGeoms.slice(0, 3)

  const strikeGrid: CueStrike[] = isLastBall
    ? [
        // Last ball: simple controlled speeds with minimal spin
        { power: 3, tipsHigh: 0, tipsRight: 0 },
        { power: 4, tipsHigh: 0, tipsRight: 0 },
        { power: 5, tipsHigh: 0, tipsRight: 0 },
        { power: 4, tipsHigh: 1, tipsRight: 0 },
        { power: 4, tipsHigh: -1, tipsRight: 0 },
        { power: 5, tipsHigh: -1.5, tipsRight: 0 },
        { power: 6, tipsHigh: 0, tipsRight: 0 },
      ]
    : [
        // Zero side spin first across powers 3..8 and vertical spin (stop/draw/follow)
        { power: 3, tipsHigh: 0, tipsRight: 0 },
        { power: 3, tipsHigh: 1.5, tipsRight: 0 },
        { power: 3, tipsHigh: -1, tipsRight: 0 },
        { power: 4, tipsHigh: 0, tipsRight: 0 },
        { power: 4, tipsHigh: 1.5, tipsRight: 0 },
        { power: 4, tipsHigh: -1, tipsRight: 0 },
        { power: 4, tipsHigh: -2, tipsRight: 0 },
        { power: 5, tipsHigh: 0, tipsRight: 0 },
        { power: 5, tipsHigh: 1.5, tipsRight: 0 },
        { power: 5, tipsHigh: 2.5, tipsRight: 0 },
        { power: 5, tipsHigh: -1, tipsRight: 0 },
        { power: 5, tipsHigh: -2, tipsRight: 0 },
        { power: 6, tipsHigh: 0, tipsRight: 0 },
        { power: 6, tipsHigh: 2, tipsRight: 0 },
        { power: 6, tipsHigh: -1.5, tipsRight: 0 },
        { power: 6, tipsHigh: -2.5, tipsRight: 0 },
        { power: 7, tipsHigh: 1.5, tipsRight: 0 },
        { power: 7, tipsHigh: -2, tipsRight: 0 },
        // Light side spin options when helpful for rail angles
        { power: 4, tipsHigh: 1, tipsRight: 1 },
        { power: 4, tipsHigh: 1, tipsRight: -1 },
        { power: 5, tipsHigh: 0, tipsRight: 1 },
        { power: 5, tipsHigh: 0, tipsRight: -1 },
        { power: 5, tipsHigh: 1.5, tipsRight: 1 },
        { power: 5, tipsHigh: 1.5, tipsRight: -1 },
        { power: 5, tipsHigh: -1.5, tipsRight: 1 },
        { power: 5, tipsHigh: -1.5, tipsRight: -1 },
        { power: 6, tipsHigh: 1, tipsRight: 1.5 },
        { power: 6, tipsHigh: 1, tipsRight: -1.5 },
      ]

  const candidates: DirectPotCandidate[] = []

  for (const pocketGeom of activePockets) {
    // Quick probe at centre power 4 & 5: if pocket is physically unpottable even with throw adjustment, skip extra spin grid
    let pocketPotCount = 0
    for (let sIdx = 0; sIdx < strikeGrid.length; sIdx++) {
      const strike = strikeGrid[sIdx]!
      if (sIdx >= 5 && pocketPotCount === 0) break

      const found = findPottingAimWithThrowCompensation(
        layout,
        pocketGeom,
        strike,
        targetBall.id,
        targetBall.position,
      )
      if (!found) continue
      pocketPotCount++

      const cueStop = found.sim.finalPositions['cue']
      if (!cueStop) continue

      const disturbedCount = countDisturbedBalls(layout, found.sim, targetBall.id)
      const postLayout = buildPostShotLayout(layout, found.sim)

      let nextBallPenalty = 0
      let hasNextDirectPot = true

      if (!isLastBall && nextBallObj) {
        const nextRemaining = getSortedObjectBalls(postLayout)
        const nextLowest = nextRemaining[0]
        if (nextLowest) {
          const evalNext = evaluateNextBallPosition(
            cueStop,
            postLayout.balls,
            nextLowest.id,
            ballAfterNextObj ? ballAfterNextObj.id : null,
          )
          nextBallPenalty = evalNext.penalty
          hasNextDirectPot = evalNext.hasDirectPot

          // Reject if we disturbed balls and ruined the next shot (left no makeable shot on next ball)
          if (disturbedCount > 0 && !hasNextDirectPot) {
            continue
          }
        }
      }

      const preliminaryScore = scoreCandidate(
        pocketGeom,
        strike,
        found.sim,
        nextBallPenalty,
        disturbedCount,
        0,
        isLastBall,
      )

      candidates.push({
        pocketGeom,
        strike,
        aimAngle: found.aimAngle,
        sim: found.sim,
        preliminaryScore,
        finalScore: preliminaryScore,
        hasNextDirectPot,
        scratchRiskCount: 0,
        disturbedCount,
        marginPots: 0,
      })
    }
  }

  if (candidates.length === 0) return []

  candidates.sort((a, b) => a.preliminaryScore - b.preliminaryScore)

  // Refine top 8 finalists with scratch-risk perturbation & aim-margin checks
  const finalists = candidates.slice(0, 8)
  for (const cand of finalists) {
    let scratchRiskCount = 0
    let marginPots = 0
    const checks = [
      { dp: 0.45, da: 0 },
      { dp: -0.45, da: 0 },
      { dp: 0, da: 0.006 },
      { dp: 0, da: -0.006 },
    ]
    for (const c of checks) {
      const pStrike: CueStrike = {
        ...cand.strike,
        power: Math.max(1, Math.min(10, cand.strike.power + c.dp)),
      }
      const pRes = simulate(layout, pStrike, cand.aimAngle + c.da, {
        recordPaths: false,
        maxTimeSeconds: 9,
      })
      if (pRes.cueBallScratched) {
        scratchRiskCount++
      }
      if (isCleanDirectPot(pRes, targetBall.id, cand.pocketGeom.pocket.id, targetBall.position)) {
        marginPots++
      }
    }

    cand.scratchRiskCount = scratchRiskCount
    cand.marginPots = marginPots
    const marginBonus = (marginPots / checks.length) * SHOT_WEIGHTS.potAimMarginBonus
    cand.finalScore =
      cand.preliminaryScore +
      scratchRiskCount * SHOT_WEIGHTS.scratchPerturbationPenalty +
      marginBonus
  }

  finalists.sort((a, b) => a.finalScore - b.finalScore)
  return finalists
}
