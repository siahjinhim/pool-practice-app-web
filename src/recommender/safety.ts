import {
  BALL_RADIUS,
  HALF_LENGTH,
  HALF_WIDTH,
  type CueStrike,
  type Layout,
  type ObjectBallId,
  type Point,
} from '../table/model'
import { simulate, type SimulationResult } from '../physics'
import { buildPostShotLayout } from './directPot'
import {
  canCueReachTargetDirectly,
  dist,
  findFeasiblePocketGeometries,
} from './geometry'

export interface SafetyCandidate {
  strike: CueStrike
  aimAngle: number
  sim: SimulationResult
  ghostBall?: Point
  opponentSnookered: boolean
  opponentHasDirectPot: boolean
  opponentBestPotDifficulty: number
  separationM: number
  cueRailDistanceM: number
  score: number
}

function findContactPoint(cuePath: readonly Point[], objStart: Point): Point | undefined {
  if (cuePath.length === 0) return undefined
  let best = cuePath[0]!
  let bestD = dist(best, objStart)
  for (let i = 1; i < cuePath.length; i++) {
    const p = cuePath[i]!
    const d = dist(p, objStart)
    if (d < bestD) {
      bestD = d
      best = p
    }
  }
  return best
}

function minRailDistance(p: Point): number {
  return Math.min(
    HALF_LENGTH - BALL_RADIUS - Math.abs(p.x),
    HALF_WIDTH - BALL_RADIUS - Math.abs(p.y),
  )
}

/**
 * Search for a smart defensive safety on a directly reachable target ball:
 * - Hits `targetId` first, never scratches, satisfies the legal rail rule, and does NOT accidentally pot `targetId`.
 * - Strongly prefers:
 *   1. Hooking / snookering the opponent behind another ball
 *   2. Leaving the opponent with NO direct pot
 *   3. Separating cue ball and object ball to opposite ends of the 9 ft table
 *   4. Tucking cue ball or object ball safely near a cushion
 * - Perturbation-verifies the top candidates so small speed errors stay legal and scratch-free.
 */
export function searchSmartSafety(
  layout: Layout,
  targetPos: Point,
  targetId: ObjectBallId,
  clearAimAngles: readonly number[],
): SafetyCandidate | null {
  if (clearAimAngles.length === 0) return null

  // Sample up to 9 well-spaced contact angles across the visible face of the target ball
  // (full hits, half-ball hits, and thin glances on both sides)
  const chosenAngles: number[] = []
  if (clearAimAngles.length <= 9) {
    chosenAngles.push(...clearAimAngles)
  } else {
    const step = (clearAimAngles.length - 1) / 8
    for (let i = 0; i < 9; i++) {
      chosenAngles.push(clearAimAngles[Math.round(i * step)]!)
    }
  }

  // Controlled safety strokes: soft/medium stun, gentle roll, and firmer separation shots
  const strikes: CueStrike[] = [
    { power: 3, tipsHigh: 0, tipsRight: 0 },
    { power: 4, tipsHigh: 0, tipsRight: 0 },
    { power: 5, tipsHigh: 0, tipsRight: 0 },
    { power: 4, tipsHigh: -1.5, tipsRight: 0 },
    { power: 5, tipsHigh: -1.5, tipsRight: 0 },
    { power: 6, tipsHigh: -1.5, tipsRight: 0 },
    { power: 3.5, tipsHigh: 1, tipsRight: 0 },
    { power: 6, tipsHigh: 0, tipsRight: 0 },
  ]

  const candidates: SafetyCandidate[] = []

  for (const aimAngle of chosenAngles) {
    for (const strike of strikes) {
      const sim = simulate(layout, strike, aimAngle, {
        recordPaths: false,
        maxTimeSeconds: 10,
      })

      if (!sim.stoppedCleanly) continue
      if (sim.firstHitBallId !== targetId) continue
      if (sim.cueBallScratched) continue
      if (!sim.legalRailOrPotAfterHit) continue
      // True safety should not rely on pocketing the target ball
      if (sim.pocketedBalls.some((p) => p.id === targetId)) continue

      const cueStop = sim.finalPositions['cue']
      const objStop = sim.finalPositions[String(targetId)]
      if (!cueStop || !objStop) continue

      const postLayout = buildPostShotLayout(layout, sim)
      const oppReach = canCueReachTargetDirectly(cueStop, objStop, targetId, postLayout)
      const opponentSnookered = !oppReach.reachable

      const oppPots = opponentSnookered
        ? []
        : findFeasiblePocketGeometries(cueStop, objStop, targetId, postLayout)
      const opponentHasDirectPot = oppPots.length > 0
      const opponentBestPotDifficulty = oppPots.length > 0 ? oppPots[0]!.staticPotDifficulty : 120

      const separationM = dist(cueStop, objStop)
      const cueRailDist = minRailDistance(cueStop)
      const objRailDist = minRailDistance(objStop)

      // Lower score = stronger safety
      let score = 0
      if (opponentSnookered) {
        score -= 95
      } else if (!opponentHasDirectPot) {
        score -= 58
      } else if (opponentBestPotDifficulty < 36) {
        // Selling out an easy direct shot is bad
        score += 65 - opponentBestPotDifficulty
      } else if (opponentBestPotDifficulty >= 52) {
        // Leaving only a very tough long thin cut is still useful
        score -= 18
      }

      // Strongly reward opposite-ends separation (max ~2.8 m on 9 ft table)
      score -= separationM * 24

      // Reward parking cue ball or object ball close to a rail (harder to bridge / cut)
      if (cueRailDist < 0.07) score -= 12
      if (objRailDist < 0.07) score -= 8

      // Mild preference for controlled, repeatable speed
      score += Math.max(0, strike.power - 4) * 3.5
      score += Math.abs(strike.tipsHigh) * 1.5

      candidates.push({
        strike,
        aimAngle,
        sim,
        opponentSnookered,
        opponentHasDirectPot,
        opponentBestPotDifficulty,
        separationM,
        cueRailDistanceM: cueRailDist,
        score,
      })
    }
  }

  if (candidates.length === 0) return null
  candidates.sort((a, b) => a.score - b.score)

  // Perturbation-verify top 5 safety candidates for scratch safety and contact reliability
  for (const cand of candidates.slice(0, 5)) {
    let failedPerturb = false
    for (const dp of [-0.4, 0.4]) {
      const pSim = simulate(
        layout,
        { ...cand.strike, power: Math.max(1, Math.min(10, cand.strike.power + dp)) },
        cand.aimAngle,
        { recordPaths: false, maxTimeSeconds: 9 },
      )
      if (
        !pSim.stoppedCleanly ||
        pSim.cueBallScratched ||
        pSim.firstHitBallId !== targetId ||
        !pSim.legalRailOrPotAfterHit
      ) {
        failedPerturb = true
        break
      }
    }
    if (!failedPerturb) {
      const fullSim = simulate(layout, cand.strike, cand.aimAngle, {
        recordPaths: true,
        maxTimeSeconds: 12,
      })
      return {
        ...cand,
        sim: fullSim,
        ghostBall: findContactPoint(fullSim.paths['cue'] ?? [], targetPos),
      }
    }
  }

  // Fallback to top candidate if all top 5 had tight speed margins
  const fallback = candidates[0]!
  const fullSim = simulate(layout, fallback.strike, fallback.aimAngle, {
    recordPaths: true,
    maxTimeSeconds: 12,
  })
  return {
    ...fallback,
    sim: fullSim,
    ghostBall: findContactPoint(fullSim.paths['cue'] ?? [], targetPos),
  }
}
