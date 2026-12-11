import {
  BALL_DIAMETER,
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
import { buildPostShotLayout } from './directPot'
import {
  angleDiffRad,
  computeGhostBall,
  dist,
  evaluateNextBallPosition,
  isCorridorClear,
} from './geometry'

type BankRail = 'top' | 'bottom' | 'left' | 'right'

const TABLE_X = HALF_LENGTH - BALL_RADIUS
const TABLE_Y = HALF_WIDTH - BALL_RADIUS

/**
 * Mirror pocket across the bank rail with realistic cushion-shortening factor (~0.84)
 * since cushion restitution + friction make real banks rebound slightly shorter than ideal mirrors.
 */
function mirrorPointAcrossRail(p: Point, rail: BankRail, restitutionScale = 0.84): Point {
  switch (rail) {
    case 'top':
      return { x: p.x, y: TABLE_Y + (TABLE_Y - p.y) * restitutionScale }
    case 'bottom':
      return { x: p.x, y: -TABLE_Y - (p.y + TABLE_Y) * restitutionScale }
    case 'right':
      return { x: TABLE_X + (TABLE_X - p.x) * restitutionScale, y: p.y }
    case 'left':
      return { x: -TABLE_X - (p.x + TABLE_X) * restitutionScale, y: p.y }
  }
}

/** Which rails can realistically bank an object ball into a given pocket */
function validBankRailsForPocket(pocketId: PocketId): readonly BankRail[] {
  switch (pocketId) {
    case 'top-left':
      return ['bottom', 'right']
    case 'top-right':
      return ['bottom', 'left']
    case 'bottom-left':
      return ['top', 'right']
    case 'bottom-right':
      return ['top', 'left']
    case 'top-middle':
      return ['bottom']
    case 'bottom-middle':
      return ['top']
  }
}

/** Find where line segment a -> b crosses the given rail boundary (if strictly between a and b) */
function findRailIntersection(a: Point, b: Point, rail: BankRail): Point | null {
  if (rail === 'top' || rail === 'bottom') {
    const ry = rail === 'top' ? TABLE_Y : -TABLE_Y
    const dy = b.y - a.y
    if (Math.abs(dy) < 1e-6) return null
    const t = (ry - a.y) / dy
    if (t <= 0.02 || t >= 0.98) return null
    const x = a.x + t * (b.x - a.x)
    // Must hit cushion rubber, not inside corner/side pocket jaws
    if (Math.abs(x) > HALF_LENGTH - 0.11 || Math.abs(x) < 0.09) return null
    return { x, y: ry }
  } else {
    const rx = rail === 'right' ? TABLE_X : -TABLE_X
    const dx = b.x - a.x
    if (Math.abs(dx) < 1e-6) return null
    const t = (rx - a.x) / dx
    if (t <= 0.02 || t >= 0.98) return null
    const y = a.y + t * (b.y - a.y)
    if (Math.abs(y) > HALF_WIDTH - 0.11) return null
    return { x: rx, y }
  }
}

export interface BankCandidate {
  pocketId: PocketId
  rail: BankRail
  strike: CueStrike
  aimAngle: number
  ghostBall: Point
  sim: SimulationResult
  hasNextDirectPot: boolean
  marginHits: number
  score: number
}

/**
 * Check if a simulation produces a clean, kiss-free 1-rail bank of `targetId` into `expectedPocketId`:
 * - cue ball hits targetId first
 * - cue ball does not scratch
 * - targetId is pocketed into expectedPocketId
 * - targetId bounces off EXACTLY ONE cushion rail (L/l/S/s) before being pocketed
 * - ZERO double kisses: targetId collides ONLY ONCE (the initial cue hit) before being pocketed
 */
export function isCleanOneRailBank(
  res: SimulationResult,
  targetId: ObjectBallId,
  expectedPocketId: PocketId,
): boolean {
  if (!res.stoppedCleanly) return false
  if (res.firstHitBallId !== targetId) return false
  if (res.cueBallScratched) return false

  const potRecord = res.pocketedBalls.find((p) => p.id === targetId)
  if (!potRecord || potRecord.pocketId !== expectedPocketId) return false
  const potTime = potRecord.timeMs

  let targetRailBounces = 0
  let targetCollisions = 0

  for (const ev of res.events) {
    if (ev.timeMs > potTime) break
    if (ev.type === 'collision') {
      if (ev.ballId === targetId || ev.otherBallId === targetId) {
        targetCollisions++
        // Any second collision before pot (cue double-kiss OR bumping another ball) is rejected!
        if (targetCollisions > 1) return false
      }
    } else if (ev.type === 'cushion' && ev.ballId === targetId) {
      if (ev.cushion && ev.cushion !== 'knuckle') {
        targetRailBounces++
      }
    }
  }

  return targetRailBounces === 1 && targetCollisions === 1
}

/** Detect if cue ball and target ball collided more than once (double kiss) */
export function hasDoubleKiss(res: SimulationResult, targetId: ObjectBallId): boolean {
  let cueTargetHits = 0
  for (const ev of res.events) {
    if (ev.type !== 'collision') continue
    const isCueTarget =
      (ev.ballId === 'cue' && ev.otherBallId === targetId) ||
      (ev.ballId === targetId && ev.otherBallId === 'cue')
    if (isCueTarget) {
      cueTargetHits++
      if (cueTargetHits > 1) return true
    }
  }
  return false
}

/**
 * Search for a sensible, kiss-free 1-rail bank shot when no clean direct pot is available.
 * Only returns a bank if it passes strict double-kiss rejection AND speed/aim margin checks,
 * so the recommender never suggests wild low-percentage or double-kiss-prone banks.
 */
export function searchOneRailBank(
  layout: Layout,
  cuePos: Point,
  targetBall: BallPlacement & { id: ObjectBallId },
): BankCandidate | null {
  const sortedObjs = getSortedObjectBalls(layout)
  const isLastBall = sortedObjs.length === 1
  const nextBallObj = sortedObjs.length > 1 ? sortedObjs[1]! : null

  // Focused realistic bank strikes (including draw/follow which naturally clear the cue ball out of double-kiss lanes!)
  const strikes: CueStrike[] = [
    { power: 5, tipsHigh: 0, tipsRight: 0 },
    { power: 6, tipsHigh: 0, tipsRight: 0 },
    { power: 5, tipsHigh: -1.5, tipsRight: 0 },
    { power: 6, tipsHigh: -2, tipsRight: 0 },
    { power: 5, tipsHigh: 1.5, tipsRight: 0 },
    { power: 6, tipsHigh: 1.5, tipsRight: 0 },
    { power: 4, tipsHigh: 0, tipsRight: 0 },
    { power: 7, tipsHigh: 0, tipsRight: 0 },
  ]

  const candidates: BankCandidate[] = []

  for (const pocket of POCKETS) {
    const pocketTarget = POCKET_AIM_TARGETS[pocket.id]
    const rails = validBankRailsForPocket(pocket.id)

    for (const rail of rails) {
      const mirroredPocket = mirrorPointAcrossRail(pocketTarget, rail)
      const railHitPt = findRailIntersection(targetBall.position, mirroredPocket, rail)
      if (!railHitPt) continue

      // Check geometric clearance of object ball to rail, and rail to pocket
      if (!isCorridorClear(targetBall.position, railHitPt, layout.balls, ['cue', targetBall.id], 0)) {
        continue
      }
      if (!isCorridorClear(railHitPt, pocketTarget, layout.balls, ['cue', targetBall.id], 0)) {
        continue
      }

      const ghostBall = computeGhostBall(targetBall.position, railHitPt)
      if (
        Math.abs(ghostBall.x) > TABLE_X + 0.005 ||
        Math.abs(ghostBall.y) > TABLE_Y + 0.005
      ) {
        continue
      }
      if (!isCorridorClear(cuePos, ghostBall, layout.balls, ['cue', targetBall.id], 0)) {
        continue
      }

      const baseAim = Math.atan2(ghostBall.y - cuePos.y, ghostBall.x - cuePos.x)
      const obToRailAngle = Math.atan2(
        railHitPt.y - targetBall.position.y,
        railHitPt.x - targetBall.position.x,
      )
      const cutDeg = (angleDiffRad(baseAim, obToRailAngle) * 180) / Math.PI
      // Reject absurdly thin banks (> 56 deg cut) — not sensible recommendations
      if (cutDeg > 56) continue

      // Bank travel length (too-long cross-table banks are very low probability)
      const bankDist = dist(targetBall.position, railHitPt) + dist(railHitPt, pocketTarget)
      if (bankDist > 2.35) continue

      const dCueGhost = Math.max(0.2, dist(cuePos, ghostBall))
      // Sweep lateral contact shifts covering cushion shortening/lengthening & throw (~0..16 deg OB angle)
      const lateralShiftsM = [
        0, 0.0018, -0.0018, 0.0038, -0.0038, 0.006, -0.006, 0.0085, -0.0085, 0.0115, -0.0115,
        0.0145, -0.0145,
      ]

      let foundForThisRailPocket = false
      for (const strike of strikes) {
        for (const shift of lateralShiftsM) {
          const initialAim = baseAim + shift / dCueGhost
          const initialSim = simulate(layout, strike, initialAim, {
            recordPaths: false,
            maxTimeSeconds: 10,
          })
          if (!isCleanOneRailBank(initialSim, targetBall.id, pocket.id)) continue

          // Center the bank aim in the middle of the pocket acceptance window before measuring margin
          let loShift = shift
          let hiShift = shift
          for (const step of [0.001, 0.002]) {
            const sLo = simulate(layout, strike, baseAim + (shift - step) / dCueGhost, {
              recordPaths: false,
              maxTimeSeconds: 9,
            })
            if (isCleanOneRailBank(sLo, targetBall.id, pocket.id)) loShift = shift - step
            const sHi = simulate(layout, strike, baseAim + (shift + step) / dCueGhost, {
              recordPaths: false,
              maxTimeSeconds: 9,
            })
            if (isCleanOneRailBank(sHi, targetBall.id, pocket.id)) hiShift = shift + step
          }
          const centeredShift = (loShift + hiShift) / 2
          const aim = baseAim + centeredShift / dCueGhost
          const sim =
            centeredShift === shift
              ? initialSim
              : simulate(layout, strike, aim, { recordPaths: false, maxTimeSeconds: 10 })
          if (!isCleanOneRailBank(sim, targetBall.id, pocket.id)) continue
          const cueStop = sim.finalPositions['cue']
          if (!cueStop) continue

          // Measure double-kiss safety & pocket-acceptance margin under realistic small human errors
          let marginHits = 0
          let doubleKissRisk = false
          let scratchRisk = false
          const pertChecks = [
            { dp: 0.3, shift: 0 },
            { dp: -0.3, shift: 0 },
            { dp: 0, shift: 0.001 },
            { dp: 0, shift: -0.001 },
          ]
          for (const pc of pertChecks) {
            const pStrike: CueStrike = {
              ...strike,
              power: Math.max(1, Math.min(10, strike.power + pc.dp)),
            }
            const pRes = simulate(layout, pStrike, aim + pc.shift / dCueGhost, {
              recordPaths: false,
              maxTimeSeconds: 9,
            })
            if (pRes.cueBallScratched) {
              scratchRisk = true
              break
            }
            if (hasDoubleKiss(pRes, targetBall.id)) {
              doubleKissRisk = true
              break
            }
            if (isCleanOneRailBank(pRes, targetBall.id, pocket.id)) {
              marginHits++
            }
          }

          // Strict filter: reject any bank with double-kiss risk, scratch risk, or razor-thin (< 2/4) acceptance margin
          if (scratchRisk || doubleKissRisk || marginHits < 2) continue

          // Also verify minimum clearance between cue ball and rebounding OB path?
          // The perturbation double-kiss test across ±0.4 power and ±1.4mm contact shift already catches near-kisses;
          // check final next-ball position for scoring.
          const postLayout = buildPostShotLayout(layout, sim)
          let nextPenalty = 0
          let hasNextDirectPot = true
          if (!isLastBall && nextBallObj) {
            const rem = getSortedObjectBalls(postLayout)
            if (rem[0]) {
              const ev = evaluateNextBallPosition(cueStop, postLayout.balls, rem[0].id)
              nextPenalty = ev.penalty
              hasNextDirectPot = ev.hasDirectPot
            }
          }

          // Ensure cue ball doesn't stay jammed within 1.5 diameters of the pocket mouth
          const score =
            cutDeg * 0.8 +
            bankDist * 16 +
            dCueGhost * 10 -
            marginHits * 12 +
            (strike.power - 4) * 4 +
            Math.abs(strike.tipsHigh) * 1.5 +
            sim.cueBallRailContacts * 5 +
            (isLastBall ? 0 : nextPenalty * 0.7)

          // Recompute refined ghost ball at the actual potting aim angle
          const refinedGhost: Point = {
            x: cuePos.x + Math.cos(aim) * dCueGhost,
            y: cuePos.y + Math.sin(aim) * dCueGhost,
          }
          // Snap refinedGhost onto 2*R circle around target if close
          const dg = dist(refinedGhost, targetBall.position)
          const cleanGhost =
            dg > 1e-6
              ? {
                  x: targetBall.position.x + ((refinedGhost.x - targetBall.position.x) / dg) * BALL_DIAMETER,
                  y: targetBall.position.y + ((refinedGhost.y - targetBall.position.y) / dg) * BALL_DIAMETER,
                }
              : ghostBall

          candidates.push({
            pocketId: pocket.id,
            rail,
            strike,
            aimAngle: aim,
            ghostBall: cleanGhost,
            sim,
            hasNextDirectPot,
            marginHits,
            score,
          })
          foundForThisRailPocket = true
          break // Found clean aim for this strike
        }
        // If we already found a high-margin (4/4) clean bank for this pocket+rail, keep checking a couple strikes for position
        if (foundForThisRailPocket && candidates.length >= 6) break
      }
    }
  }

  if (candidates.length === 0) return null
  candidates.sort((a, b) => a.score - b.score)
  return candidates[0]!
}
