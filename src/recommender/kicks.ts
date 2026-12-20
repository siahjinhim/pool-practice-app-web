import {
  BALL_DIAMETER,
  BALL_RADIUS,
  HALF_LENGTH,
  HALF_WIDTH,
  type CueStrike,
  type Layout,
  type ObjectBallId,
  type Point,
} from '../table/model'
import { simulate, type SimulationResult } from '../physics'
import { angleDiffRad, dist, pointToSegmentDistance } from './geometry'

type RailId = 'top' | 'bottom' | 'left' | 'right'

const ALL_RAILS: readonly RailId[] = ['top', 'bottom', 'left', 'right']

/** Table ball-centre rail boundary lines */
const TABLE_X = HALF_LENGTH - BALL_RADIUS
const TABLE_Y = HALF_WIDTH - BALL_RADIUS

function mirrorAcrossRail(p: Point, rail: RailId): Point {
  switch (rail) {
    case 'top':
      return { x: p.x, y: 2 * TABLE_Y - p.y }
    case 'bottom':
      return { x: p.x, y: -2 * TABLE_Y - p.y }
    case 'right':
      return { x: 2 * TABLE_X - p.x, y: p.y }
    case 'left':
      return { x: -2 * TABLE_X - p.x, y: p.y }
  }
}

export interface KickCandidate {
  rails: 1 | 2
  strike: CueStrike
  aimAngle: number
  sim: SimulationResult
  pottedTarget: boolean
  /** Exact cue-ball travel distance (metres) from start through rail(s) to first contact */
  preHitDistM: number
  /** Minimum edge-to-edge gap (metres) between cue ball path and any non-target blocking ball */
  minBlockerClearanceM: number
  score: number
}

function isLegalKick(
  sim: SimulationResult,
  targetId: ObjectBallId,
  minRailsBeforeHit: number,
  maxRailsBeforeHit: number,
): boolean {
  if (!sim.stoppedCleanly) return false
  if (sim.cueBallScratched) return false
  if (sim.firstHitBallId !== targetId) return false
  if (!sim.legalRailOrPotAfterHit) return false

  // Count cue ball rail contacts strictly BEFORE first ball collision
  const firstHitEv = sim.events.find(
    (e) =>
      e.type === 'collision' &&
      (e.ballId === 'cue' || e.otherBallId === 'cue'),
  )
  if (!firstHitEv) return false

  let preHitRails = 0
  for (const ev of sim.events) {
    if (ev.timeMs >= firstHitEv.timeMs) break
    if (ev.type === 'cushion' && ev.ballId === 'cue') {
      // Never recommend kicking off a pocket jaw/knuckle — wildly unpredictable on a real table
      if (ev.cushion === 'knuckle') return false
      preHitRails++
    }
  }
  return preHitRails >= minRailsBeforeHit && preHitRails <= maxRailsBeforeHit
}

/**
 * Extract the cue ball's polyline from shot start up to first contact with `targetPos`,
 * then measure total travel length and minimum edge-to-edge clearance past every blocking ball.
 */
function measurePreHitPathMetrics(
  cuePath: readonly Point[],
  layout: Layout,
  targetPos: Point,
  targetId: ObjectBallId,
): { preHitDistM: number; minBlockerClearanceM: number } {
  if (cuePath.length < 2) {
    return { preHitDistM: 0, minBlockerClearanceM: 1 }
  }

  // Locate the point along cuePath where the cue ball first reaches contact distance (~2R) from targetPos
  let contactIdx = cuePath.length - 1
  let bestDistToTarget = Number.POSITIVE_INFINITY
  const contactThreshold = BALL_DIAMETER + 0.025
  let enteredContactBand = false

  for (let i = 1; i < cuePath.length; i++) {
    const d = dist(cuePath[i]!, targetPos)
    if (d < bestDistToTarget) {
      bestDistToTarget = d
      contactIdx = i
    }
    if (d <= contactThreshold) {
      enteredContactBand = true
    } else if (enteredContactBand) {
      // Cue ball has moved away after contacting targetPos -> stop slicing here
      break
    }
  }

  let preHitDistM = 0
  for (let i = 1; i <= contactIdx; i++) {
    preHitDistM += dist(cuePath[i - 1]!, cuePath[i]!)
  }

  // Measure minimum edge-to-edge clearance to every non-target blocking ball along the pre-hit path
  let minBlockerClearanceM = 1.0
  for (const b of layout.balls) {
    if (b.id === 'cue' || b.id === targetId) continue
    for (let i = 1; i <= contactIdx; i++) {
      const { distance } = pointToSegmentDistance(b.position, cuePath[i - 1]!, cuePath[i]!)
      const edgeGap = Math.max(0, distance - BALL_DIAMETER)
      if (edgeGap < minBlockerClearanceM) {
        minBlockerClearanceM = edgeGap
      }
    }
  }

  return { preHitDistM, minBlockerClearanceM }
}

/**
 * Smooth, human-like penalty for squeezing past blocking balls on a kick shot:
 * - >= 8 cm edge-to-edge gap: 0 penalty (wide open)
 * - 4..8 cm gap: mild ramp (0..18 pts)
 * - 1.5..4 cm gap: strong ramp (18..55 pts)
 * - < 1.5 cm gap: heavy penalty (+55 pts — razor-thin needle-threader a human avoids!)
 */
function blockerClearancePenalty(gapM: number): number {
  if (gapM >= 0.08) return 0
  if (gapM >= 0.04) {
    return ((0.08 - gapM) / 0.04) * 18
  }
  if (gapM >= 0.015) {
    return 18 + ((0.04 - gapM) / 0.025) * 37
  }
  return 55 + ((0.015 - gapM) / 0.015) * 15
}

function scoreKick(
  sim: SimulationResult,
  strike: CueStrike,
  targetId: ObjectBallId,
  tightMarginHits: number,
  wideMarginHits: number,
  preHitDistM: number,
  minBlockerClearanceM: number,
): { pottedTarget: boolean; score: number } {
  const pottedTarget = sim.pocketedBalls.some((p) => p.id === targetId)
  const clearancePen = blockerClearancePenalty(minBlockerClearanceM)
  const distancePen = preHitDistM * 16

  // Pocketing target is a big bonus; wide human aim forgiveness, short distance,
  // generous clearance past blockers, controlled speed, and natural centre spin are strongly preferred.
  const score =
    (pottedTarget ? -55 : 0) -
    tightMarginHits * 11 -
    wideMarginHits * 13 +
    distancePen +
    clearancePen +
    Math.max(0, strike.power - 4) * 3.5 +
    Math.abs(strike.tipsRight) * 7 +
    Math.abs(strike.tipsHigh) * 2

  return { pottedTarget, score }
}

/**
 * Search for a legal 1-rail kick onto `targetId` (Step 2b).
 * Evaluates ALL 4 rails (sorted shortest-first) and penalizes long cross-table kicks
 * and razor-thin squeezes past blocking balls so recommendations feel human and forgiving.
 */
export function searchOneRailKick(
  layout: Layout,
  cuePos: Point,
  targetPos: Point,
  targetId: ObjectBallId,
): KickCandidate | null {
  const strikes: CueStrike[] = [
    { power: 5, tipsHigh: 0, tipsRight: 0 },
    { power: 6, tipsHigh: 0, tipsRight: 0 },
    { power: 5, tipsHigh: 0, tipsRight: 1 },
    { power: 5, tipsHigh: 0, tipsRight: -1 },
    { power: 7, tipsHigh: 0, tipsRight: 0 },
  ]

  // Sort rails by mirrored distance so nearby rails are explored first
  const railsByDistance = [...ALL_RAILS]
    .map((rail) => {
      const mirrored = mirrorAcrossRail(targetPos, rail)
      return {
        rail,
        mirrored,
        mirrorDist: dist(cuePos, mirrored),
      }
    })
    .sort((a, b) => a.mirrorDist - b.mirrorDist)

  let best: KickCandidate | null = null

  for (const { mirrored } of railsByDistance) {
    const idealAngle = Math.atan2(mirrored.y - cuePos.y, mirrored.x - cuePos.x)
    const coarseDegs = [0, 2, -2, 4, -4, 6.5, -6.5, 9, -9, 12, -12]
    let bestOnThisRail: KickCandidate | null = null

    for (const strike of strikes) {
      // If a wide-open, forgiving centre-ball kick already succeeded on THIS rail, skip side-spin strikes here
      if (
        strike.tipsRight !== 0 &&
        bestOnThisRail &&
        bestOnThisRail.minBlockerClearanceM >= 0.08 &&
        bestOnThisRail.score <= -10
      ) {
        continue
      }

      for (const deg of coarseDegs) {
        const aim = idealAngle + (deg * Math.PI) / 180
        const sim = simulate(layout, strike, aim, {
          recordPaths: false,
          maxTimeSeconds: 10,
        })
        if (!isLegalKick(sim, targetId, 1, 1)) continue

        // Record pre-hit path for exact travel distance & blocker-clearance scoring
        const pathSim = simulate(layout, strike, aim, {
          recordPaths: true,
          maxTimeSeconds: 10,
          pathMinSpacing: 0.02,
        })
        const { preHitDistM, minBlockerClearanceM } = measurePreHitPathMetrics(
          pathSim.paths['cue'] ?? [],
          layout,
          targetPos,
          targetId,
        )

        // Measure both tight (±0.57°) and wide (±1.15°) human aim tolerance
        let tightMarginHits = 0
        let wideMarginHits = 0
        for (const da of [-0.01, 0.01]) {
          const check = simulate(layout, strike, aim + da, {
            recordPaths: false,
            maxTimeSeconds: 9,
          })
          if (isLegalKick(check, targetId, 1, 1)) tightMarginHits++
        }
        if (tightMarginHits > 0) {
          for (const da of [-0.02, 0.02]) {
            const check = simulate(layout, strike, aim + da, {
              recordPaths: false,
              maxTimeSeconds: 9,
            })
            if (isLegalKick(check, targetId, 1, 1)) wideMarginHits++
          }
        }

        const { pottedTarget, score } = scoreKick(
          pathSim,
          strike,
          targetId,
          tightMarginHits,
          wideMarginHits,
          preHitDistM,
          minBlockerClearanceM,
        )
        const cand: KickCandidate = {
          rails: 1,
          strike,
          aimAngle: aim,
          sim: pathSim,
          pottedTarget,
          preHitDistM,
          minBlockerClearanceM,
          score,
        }
        if (!bestOnThisRail || cand.score < bestOnThisRail.score) {
          bestOnThisRail = cand
        }
        if (!best || cand.score < best.score) {
          best = cand
        }
      }
    }
  }

  return best
}

/**
 * Search for a legal 2-rail kick onto `targetId` (fallback in Step 2b when no 1-rail kick works).
 * Explores shortest double-mirrored rail pairs first and evaluates distance + blocker clearance.
 */
export function searchTwoRailKick(
  layout: Layout,
  cuePos: Point,
  targetPos: Point,
  targetId: ObjectBallId,
): KickCandidate | null {
  const strikes: CueStrike[] = [
    { power: 6, tipsHigh: 0, tipsRight: 0 },
    { power: 7, tipsHigh: 0, tipsRight: 0 },
    { power: 6, tipsHigh: 0, tipsRight: 1.5 },
    { power: 6, tipsHigh: 0, tipsRight: -1.5 },
  ]

  // Build all 12 valid (r1 -> r2) rail pairs and sort by shortest mirrored travel distance first
  const railPairs: { r1: RailId; r2: RailId; mirrored: Point; mirrorDist: number }[] = []
  for (const r1 of ALL_RAILS) {
    for (const r2 of ALL_RAILS) {
      if (r1 === r2) continue
      const m2 = mirrorAcrossRail(targetPos, r2)
      const m1 = mirrorAcrossRail(m2, r1)
      railPairs.push({ r1, r2, mirrored: m1, mirrorDist: dist(cuePos, m1) })
    }
  }
  railPairs.sort((a, b) => a.mirrorDist - b.mirrorDist)

  let best: KickCandidate | null = null
  let pairsWithLegalHits = 0

  for (const { mirrored } of railPairs) {
    const idealAngle = Math.atan2(mirrored.y - cuePos.y, mirrored.x - cuePos.x)
    const coarseDegs = [0, 3, -3, 6.5, -6.5, 10.5, -10.5]
    let hitOnThisPair = false

    for (const strike of strikes) {
      for (const deg of coarseDegs) {
        const aim = idealAngle + (deg * Math.PI) / 180
        const sim = simulate(layout, strike, aim, {
          recordPaths: false,
          maxTimeSeconds: 10,
        })
        if (!isLegalKick(sim, targetId, 2, 2)) continue
        hitOnThisPair = true

        const pathSim = simulate(layout, strike, aim, {
          recordPaths: true,
          maxTimeSeconds: 10,
          pathMinSpacing: 0.025,
        })
        const { preHitDistM, minBlockerClearanceM } = measurePreHitPathMetrics(
          pathSim.paths['cue'] ?? [],
          layout,
          targetPos,
          targetId,
        )

        let tightMarginHits = 0
        let wideMarginHits = 0
        for (const da of [-0.008, 0.008]) {
          const check = simulate(layout, strike, aim + da, {
            recordPaths: false,
            maxTimeSeconds: 9,
          })
          if (isLegalKick(check, targetId, 2, 2)) tightMarginHits++
        }
        if (tightMarginHits >= 2) {
          for (const da of [-0.016, 0.016]) {
            const check = simulate(layout, strike, aim + da, {
              recordPaths: false,
              maxTimeSeconds: 9,
            })
            if (isLegalKick(check, targetId, 2, 2)) wideMarginHits++
          }
        }

        const { pottedTarget, score } = scoreKick(
          pathSim,
          strike,
          targetId,
          tightMarginHits,
          wideMarginHits,
          preHitDistM,
          minBlockerClearanceM,
        )
        if (!best || score < best.score) {
          best = {
            rails: 2,
            strike,
            aimAngle: aim,
            sim: pathSim,
            pottedTarget,
            preHitDistM,
            minBlockerClearanceM,
            score,
          }
        }
        // Good forgiving, clear 2-rail kick found on this strike -> move to next pair
        if (tightMarginHits >= 2 && minBlockerClearanceM >= 0.06) break
      }
      if (hitOnThisPair && best && best.minBlockerClearanceM >= 0.06 && best.score <= 22) break
    }

    if (hitOnThisPair) pairsWithLegalHits++
    // Once we've compared at least 2 distinct shortest rail pairs and found a clean, clear 2-rail kick, stop
    if (pairsWithLegalHits >= 2 && best && best.minBlockerClearanceM >= 0.05) break
  }

  return best
}

/**
 * Step 2c: Directly reachable target ball with no clean direct pot -> find the simplest legal hit
 * (hits targetId first, no scratch, drives any ball to a rail or pots a ball).
 */
export function searchSimpleLegalHit(
  layout: Layout,
  cuePos: Point,
  targetPos: Point,
  targetId: ObjectBallId,
  clearAimAngles: readonly number[],
): { strike: CueStrike; aimAngle: number; sim: SimulationResult } | null {
  const directCenterAngle = Math.atan2(targetPos.y - cuePos.y, targetPos.x - cuePos.x)
  const sortedAngles = [...clearAimAngles].sort(
    (a, b) => angleDiffRad(a, directCenterAngle) - angleDiffRad(b, directCenterAngle),
  )

  const strikes: CueStrike[] = [
    { power: 4, tipsHigh: 0, tipsRight: 0 },
    { power: 5, tipsHigh: 0, tipsRight: 0 },
    { power: 6, tipsHigh: 0, tipsRight: 0 },
    { power: 5, tipsHigh: 1, tipsRight: 0 },
    { power: 5, tipsHigh: -1, tipsRight: 0 },
  ]

  let best: { strike: CueStrike; aimAngle: number; sim: SimulationResult; score: number } | null = null

  for (const aim of sortedAngles.slice(0, 7)) {
    for (const strike of strikes) {
      const sim = simulate(layout, strike, aim, {
        recordPaths: false,
        maxTimeSeconds: 10,
      })
      if (
        !sim.stoppedCleanly ||
        sim.cueBallScratched ||
        sim.firstHitBallId !== targetId ||
        !sim.legalRailOrPotAfterHit
      ) {
        continue
      }
      const fullnessCost = angleDiffRad(aim, directCenterAngle) * 20
      const score = fullnessCost + strike.power * 3 + sim.cueBallRailContacts * 4
      if (!best || score < best.score) {
        best = { strike, aimAngle: aim, sim, score }
      }
    }
    if (best) break
  }

  return best ? { strike: best.strike, aimAngle: best.aimAngle, sim: best.sim } : null
}
