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
import { angleDiffRad } from './geometry'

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
      preHitRails++
    }
  }
  return preHitRails >= minRailsBeforeHit && preHitRails <= maxRailsBeforeHit
}

function scoreKick(
  sim: SimulationResult,
  strike: CueStrike,
  targetId: ObjectBallId,
  aimMarginHits: number,
): { pottedTarget: boolean; score: number } {
  const pottedTarget = sim.pocketedBalls.some((p) => p.id === targetId)
  // Pocketing target is a big bonus; wider margin (hitting cleanly even with ±0.6 deg error) is preferred
  const score =
    (pottedTarget ? -60 : 0) -
    aimMarginHits * 15 +
    strike.power * 3 +
    Math.abs(strike.tipsRight) * 5 +
    Math.abs(strike.tipsHigh) * 2
  return { pottedTarget, score }
}

/**
 * Search for a legal 1-rail kick onto `targetId` (Step 2b).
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

  let best: KickCandidate | null = null

  for (const rail of ALL_RAILS) {
    const mirrored = mirrorAcrossRail(targetPos, rail)
    const idealAngle = Math.atan2(mirrored.y - cuePos.y, mirrored.x - cuePos.x)

    // Sweep around ideal mirror angle to account for cushion restitution & friction
    const coarseDegs = [0, 2, -2, 4, -4, 6.5, -6.5, 9, -9, 12, -12]

    for (const strike of strikes) {
      for (const deg of coarseDegs) {
        const aim = idealAngle + (deg * Math.PI) / 180
        const sim = simulate(layout, strike, aim, {
          recordPaths: false,
          maxTimeSeconds: 10,
        })
        if (!isLegalKick(sim, targetId, 1, 1)) continue

        // Measure tolerance margin by testing ±0.01 rad (~0.57 deg)
        let marginHits = 0
        for (const da of [-0.01, 0.01]) {
          const check = simulate(layout, strike, aim + da, {
            recordPaths: false,
            maxTimeSeconds: 9,
          })
          if (isLegalKick(check, targetId, 1, 1)) marginHits++
        }

        const { pottedTarget, score } = scoreKick(sim, strike, targetId, marginHits)
        if (!best || score < best.score) {
          best = { rails: 1, strike, aimAngle: aim, sim, pottedTarget, score }
        }
      }
      // If we already found a strong, forgiving 1-rail kick with centre spin, don't waste budget on side spin
      if (best && best.score <= -25) break
    }
  }

  return best
}

/**
 * Search for a legal 2-rail kick onto `targetId` (fallback in Step 2b when no 1-rail kick works).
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

  let best: KickCandidate | null = null

  for (const r1 of ALL_RAILS) {
    for (const r2 of ALL_RAILS) {
      if (r1 === r2) continue
      // Double mirror: reflect target across second rail, then across first rail
      const m2 = mirrorAcrossRail(targetPos, r2)
      const m1 = mirrorAcrossRail(m2, r1)
      const idealAngle = Math.atan2(m1.y - cuePos.y, m1.x - cuePos.x)

      // Sweep coarse fan around double-mirrored line
      const coarseDegs = [0, 3, -3, 6.5, -6.5, 10.5, -10.5]
      for (const strike of strikes) {
        for (const deg of coarseDegs) {
          const aim = idealAngle + (deg * Math.PI) / 180
          const sim = simulate(layout, strike, aim, {
            recordPaths: false,
            maxTimeSeconds: 10,
          })
          if (!isLegalKick(sim, targetId, 2, 2)) continue

          let marginHits = 0
          for (const da of [-0.008, 0.008]) {
            const check = simulate(layout, strike, aim + da, {
              recordPaths: false,
              maxTimeSeconds: 9,
            })
            if (isLegalKick(check, targetId, 2, 2)) marginHits++
          }

          const { pottedTarget, score } = scoreKick(sim, strike, targetId, marginHits)
          if (!best || score < best.score) {
            best = { rails: 2, strike, aimAngle: aim, sim, pottedTarget, score }
          }
          // Good forgiving 2-rail kick found -> stop inner sweep
          if (best && marginHits >= 2) break
        }
        if (best && best.score <= -10) break
      }
      if (best && best.score <= -10) break
    }
    if (best && best.score <= -10) break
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
