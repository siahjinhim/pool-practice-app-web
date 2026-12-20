import {
  BALL_RADIUS,
  HALF_LENGTH,
  HALF_WIDTH,
  POCKETS,
  POCKET_AIM_TARGETS,
  getSortedObjectBalls,
  type BallPlacement,
  type CueStrike,
  type Layout,
  type ObjectBallId,
  type PocketId,
  type Point,
} from '../table/model'
import { simulate, type SimulationResult } from '../physics'
import {
  angleDiffRad,
  computeGhostBall,
  dist,
  isCorridorClear,
} from './geometry'
import { SEARCH_LIMITS } from './weights'

export interface ComboCandidate {
  firstBallId: ObjectBallId
  secondBallId: ObjectBallId
  pocketId: PocketId
  /** True when pocketing the 9-ball early in a 9-ball rack (game-winning combo!) */
  isEarlyNineWin: boolean
  strike: CueStrike
  aimAngle: number
  ghostBall: Point
  sim: SimulationResult
  marginPots: number
  comboCutDeg: number
  cueCutDeg: number
  score: number
}

/**
 * Verify a simulation cleanly executes a legal 2-ball combo:
 * - Cue ball contacts `firstBallId` (lowest ball) first
 * - Cue ball does NOT scratch
 * - `secondBallId` drops into `expectedPocketId`
 */
export function isCleanTwoBallCombo(
  res: SimulationResult,
  firstBallId: ObjectBallId,
  secondBallId: ObjectBallId,
  expectedPocketId: PocketId,
): boolean {
  if (!res.stoppedCleanly) return false
  if (res.cueBallScratched) return false
  if (res.firstHitBallId !== firstBallId) return false
  const potRecord = res.pocketedBalls.find((p) => p.id === secondBallId)
  if (!potRecord || potRecord.pocketId !== expectedPocketId) return false
  return true
}

/**
 * Search for a high-margin, wired 2-ball combo (or Early 9-Ball win!) off the lowest-numbered ball.
 *
 * Geometry:
 *   Cue -> Ghost1 (behind lowestBall) -> lowestBall drives into Ghost2 (behind secondBall) -> secondBall into pocket.
 *
 * Strictly perturbation-checked (`>= 2/4` aim/speed perturbations must also pot cleanly with zero scratch)
 * so only realistic, playable combos are surfaced.
 */
export function searchTwoBallCombo(
  layout: Layout,
  cuePos: Point,
  lowestBall: BallPlacement & { id: ObjectBallId },
  options: { earlyNineOnly?: boolean } = {},
): ComboCandidate | null {
  const sortedObjs = getSortedObjectBalls(layout)
  if (sortedObjs.length < 2) return null

  const hasBall9 = sortedObjs.some((b) => b.id === 9)
  const hasBall10 = sortedObjs.some((b) => b.id === 10)
  const isNineBallRack = hasBall9 && !hasBall10

  // Candidates for the secondary ball: prioritize 9-ball in 9-ball racks, then nearby balls (<= 0.90 m away)
  const secondaryBalls = sortedObjs.filter((b) => {
    if (b.id === lowestBall.id) return false
    if (options.earlyNineOnly) {
      return isNineBallRack && b.id === 9
    }
    if (isNineBallRack && b.id === 9) return true
    return dist(lowestBall.position, b.position) <= 0.9
  })

  if (secondaryBalls.length === 0) return null

  // Sort 9-ball first in 9-ball racks, then closest to lowestBall
  secondaryBalls.sort((a, b) => {
    if (isNineBallRack) {
      if (a.id === 9 && b.id !== 9) return -1
      if (b.id === 9 && a.id !== 9) return 1
    }
    return dist(lowestBall.position, a.position) - dist(lowestBall.position, b.position)
  })

  const strikes: CueStrike[] = [
    { power: 4, tipsHigh: 0, tipsRight: 0 },
    { power: 5, tipsHigh: 0, tipsRight: 0 },
    { power: 6, tipsHigh: 0, tipsRight: 0 },
    { power: 5, tipsHigh: -1, tipsRight: 0 },
    { power: 5, tipsHigh: 1, tipsRight: 0 },
  ]

  let best: ComboCandidate | null = null

  for (const secondBall of secondaryBalls.slice(0, 4)) {
    const isEarlyNineWin = isNineBallRack && secondBall.id === 9
    const firstToSecondDist = dist(lowestBall.position, secondBall.position)
    // Wired combos farther than 1.05 m between the two object balls are rarely realistic
    if (firstToSecondDist > 1.05) continue

    for (const pocket of POCKETS) {
      const pocketTarget = POCKET_AIM_TARGETS[pocket.id]
      const obj2ToPocketDist = dist(secondBall.position, pocketTarget)
      // Combo ball shouldn't be across the whole table unless dead straight
      if (obj2ToPocketDist > 1.45) continue

      const obj2ToPocketAngle = Math.atan2(
        pocketTarget.y - secondBall.position.y,
        pocketTarget.x - secondBall.position.x,
      )
      if (!pocket.isCorner) {
        const normalAngle = pocket.id === 'top-middle' ? Math.PI / 2 : -Math.PI / 2
        const sideDeg = (angleDiffRad(obj2ToPocketAngle, normalAngle) * 180) / Math.PI
        if (sideDeg > SEARCH_LIMITS.maxSidePocketAngleFromNormalDeg - 8) continue
      }

      // Ghost ball #2: where lowestBall must hit secondBall to send secondBall into the pocket
      const ghost2 = computeGhostBall(secondBall.position, pocketTarget)
      if (
        Math.abs(ghost2.x) > HALF_LENGTH - BALL_RADIUS + 0.005 ||
        Math.abs(ghost2.y) > HALF_WIDTH - BALL_RADIUS + 0.005
      ) {
        continue
      }

      const firstToGhost2Angle = Math.atan2(
        ghost2.y - lowestBall.position.y,
        ghost2.x - lowestBall.position.x,
      )
      const comboCutDeg = (angleDiffRad(firstToGhost2Angle, obj2ToPocketAngle) * 180) / Math.PI
      // Playable combos require a relatively full hit on the second ball (<= 36 deg, or <= 28 deg if separated)
      const maxComboCut = firstToSecondDist < 0.16 ? 38 : 28
      if (comboCutDeg > maxComboCut) continue

      // Ghost ball #1: where cue ball must hit lowestBall to send lowestBall toward ghost2
      const ghost1 = computeGhostBall(lowestBall.position, ghost2)
      if (
        Math.abs(ghost1.x) > HALF_LENGTH - BALL_RADIUS + 0.005 ||
        Math.abs(ghost1.y) > HALF_WIDTH - BALL_RADIUS + 0.005
      ) {
        continue
      }

      const aimAngle = Math.atan2(ghost1.y - cuePos.y, ghost1.x - cuePos.x)
      const cueCutDeg = (angleDiffRad(aimAngle, firstToGhost2Angle) * 180) / Math.PI
      if (cueCutDeg > 48) continue

      // Corridors must be clear
      if (!isCorridorClear(cuePos, ghost1, layout.balls, ['cue', lowestBall.id], 0)) continue
      if (
        firstToSecondDist > 0.065 &&
        !isCorridorClear(lowestBall.position, ghost2, layout.balls, ['cue', lowestBall.id, secondBall.id], 0)
      ) {
        continue
      }
      if (!isCorridorClear(secondBall.position, pocketTarget, layout.balls, ['cue', lowestBall.id, secondBall.id], 0)) {
        continue
      }

      const cueToGhost1Dist = Math.max(0.18, dist(cuePos, ghost1))
      const lateralShiftsM = [0, 0.001, -0.001, 0.0024, -0.0024, 0.004, -0.004]

      for (const strike of strikes) {
        let matchedAim: { aim: number; sim: SimulationResult } | null = null
        for (const shift of lateralShiftsM) {
          const testAim = aimAngle + shift / cueToGhost1Dist
          const sim = simulate(layout, strike, testAim, {
            recordPaths: false,
            maxTimeSeconds: 10,
          })
          if (isCleanTwoBallCombo(sim, lowestBall.id, secondBall.id, pocket.id)) {
            matchedAim = { aim: testAim, sim }
            break
          }
        }
        if (!matchedAim) continue

        // Perturbation check: require >= 2/4 small aim & speed perturbations to pot cleanly with zero scratch
        let marginPots = 0
        let scratched = false
        const checks = [
          { dp: 0.4, da: 0 },
          { dp: -0.4, da: 0 },
          { dp: 0, da: 0.0045 },
          { dp: 0, da: -0.0045 },
        ]
        for (const c of checks) {
          const pSim = simulate(
            layout,
            { ...strike, power: Math.max(1, Math.min(10, strike.power + c.dp)) },
            matchedAim.aim + c.da,
            { recordPaths: false, maxTimeSeconds: 9 },
          )
          if (pSim.cueBallScratched) {
            scratched = true
            break
          }
          if (isCleanTwoBallCombo(pSim, lowestBall.id, secondBall.id, pocket.id)) {
            marginPots++
          }
        }
        if (scratched || marginPots < 2) continue

        const score =
          (isEarlyNineWin ? -45 : 0) +
          comboCutDeg * 1.4 +
          cueCutDeg * 0.9 +
          firstToSecondDist * 28 +
          obj2ToPocketDist * 16 -
          marginPots * 8 +
          Math.max(0, strike.power - 4) * 3

        if (!best || score < best.score) {
          const fullSim = simulate(layout, strike, matchedAim.aim, {
            recordPaths: true,
            maxTimeSeconds: 12,
          })
          best = {
            firstBallId: lowestBall.id,
            secondBallId: secondBall.id,
            pocketId: pocket.id,
            isEarlyNineWin,
            strike,
            aimAngle: matchedAim.aim,
            ghostBall: ghost1,
            sim: fullSim,
            marginPots,
            comboCutDeg,
            cueCutDeg,
            score,
          }
        }
        // Found a clean 4/4 wired combo on this pocket -> no need to test extra spin variants
        if (best && best.marginPots >= 4 && best.secondBallId === secondBall.id) break
      }
    }
  }

  return best
}
