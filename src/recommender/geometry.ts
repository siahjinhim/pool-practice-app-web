import {
  BALL_DIAMETER,
  BALL_RADIUS,
  HALF_LENGTH,
  HALF_WIDTH,
  POCKETS,
  POCKET_AIM_TARGETS,
  type BallId,
  type BallPlacement,
  type Layout,
  type ObjectBallId,
  type PocketId,
  type PocketSpec,
  type Point,
} from '../table/model'
import { SEARCH_LIMITS } from './weights'

export function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function normalizeAngle(a: number): number {
  let r = a
  while (r > Math.PI) r -= 2 * Math.PI
  while (r < -Math.PI) r += 2 * Math.PI
  return r
}

export function angleDiffRad(a: number, b: number): number {
  return Math.abs(normalizeAngle(a - b))
}

/**
 * Compute minimum distance from point `p` to line segment `a -> b`.
 * Also returns projection parameter `t` in [0, 1].
 */
export function pointToSegmentDistance(
  p: Point,
  a: Point,
  b: Point,
): { distance: number; t: number } {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  if (lenSq < 1e-12) {
    return { distance: dist(p, a), t: 0 }
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq))
  const px = a.x + t * dx
  const py = a.y + t * dy
  return { distance: Math.hypot(p.x - px, p.y - py), t }
}

/**
 * Check whether a ball moving along segment `from -> to` is clear of all other balls
 * (allowing for full ball width 2*R).
 */
export function isCorridorClear(
  from: Point,
  to: Point,
  balls: readonly BallPlacement[],
  ignoreIds: readonly BallId[],
  margin: number = SEARCH_LIMITS.clearanceMarginM,
): boolean {
  const minClear = BALL_DIAMETER + margin
  for (const b of balls) {
    if (ignoreIds.includes(b.id)) continue
    const { distance, t } = pointToSegmentDistance(b.position, from, to)
    // Ignore balls behind start or past end if they are strictly outside collision circle at endpoints
    if (t > 0.001 && t < 0.999 && distance < minClear) {
      return false
    }
    if ((t <= 0.001 || t >= 0.999) && distance < BALL_DIAMETER - 0.001) {
      return false
    }
  }
  return true
}

/**
 * Compute ghost ball centre for potting `objPos` into `pocketTarget`.
 */
export function computeGhostBall(objPos: Point, pocketTarget: Point): Point {
  const dx = pocketTarget.x - objPos.x
  const dy = pocketTarget.y - objPos.y
  const d = Math.hypot(dx, dy)
  if (d < 1e-9) return { ...objPos }
  return {
    x: objPos.x - (dx / d) * BALL_DIAMETER,
    y: objPos.y - (dy / d) * BALL_DIAMETER,
  }
}

/**
 * Check whether the cue ball can directly reach ANY legal contact point on the target ball
 * without being blocked by another ball.
 * Tests a fan of contact points across the visible front hemisphere of the target ball.
 */
export function canCueReachTargetDirectly(
  cuePos: Point,
  targetPos: Point,
  targetId: ObjectBallId,
  layout: Layout,
): { reachable: boolean; clearAimAngles: number[] } {
  const baseAngle = Math.atan2(targetPos.y - cuePos.y, targetPos.x - cuePos.x)
  const clearAimAngles: number[] = []

  // Test 19 contact angles spanning [-78 deg, +78 deg] across the front face of target ball
  const dCenter = dist(cuePos, targetPos)
  if (dCenter < BALL_DIAMETER + 0.002) {
    // Frozen or nearly frozen directly to target ball -> directly reachable!
    return { reachable: true, clearAimAngles: [baseAngle] }
  }

  for (let deg = -72; deg <= 72; deg += 8) {
    const phi = (deg * Math.PI) / 180
    // Contact ghost ball around target ball facing cue ball
    const backDir = baseAngle + Math.PI + phi
    const ghost: Point = {
      x: targetPos.x + Math.cos(backDir) * BALL_DIAMETER,
      y: targetPos.y + Math.sin(backDir) * BALL_DIAMETER,
    }
    // Ghost ball must be inside playing surface (with small tolerance)
    if (
      Math.abs(ghost.x) > HALF_LENGTH - BALL_RADIUS + 0.005 ||
      Math.abs(ghost.y) > HALF_WIDTH - BALL_RADIUS + 0.005
    ) {
      continue
    }
    // Cue ball must be able to travel straight to ghost without hitting another ball
    if (isCorridorClear(cuePos, ghost, layout.balls, ['cue', targetId], -0.001)) {
      const aim = Math.atan2(ghost.y - cuePos.y, ghost.x - cuePos.x)
      // Make sure aim is actually heading toward target face (not grazing behind)
      const toObj = Math.atan2(targetPos.y - ghost.y, targetPos.x - ghost.x)
      if (angleDiffRad(aim, toObj) < (82 * Math.PI) / 180) {
        clearAimAngles.push(aim)
      }
    }
  }

  // Sort clearest/fullest hits first (closest to baseAngle)
  clearAimAngles.sort((a, b) => angleDiffRad(a, baseAngle) - angleDiffRad(b, baseAngle))
  return { reachable: clearAimAngles.length > 0, clearAimAngles }
}

export interface PocketCandidateGeometry {
  pocket: PocketSpec
  pocketTarget: Point
  ghostBall: Point
  aimAngle: number
  cutAngleDeg: number
  cueToGhostDist: number
  objToPocketDist: number
  sidePocketAngleDeg: number
  staticPotDifficulty: number
}

/**
 * Find all geometrically feasible direct pots from `cuePos` onto `targetBall` into the 6 pockets.
 */
export function findFeasiblePocketGeometries(
  cuePos: Point,
  targetPos: Point,
  targetId: ObjectBallId,
  layout: Layout,
): PocketCandidateGeometry[] {
  const results: PocketCandidateGeometry[] = []

  for (const pocket of POCKETS) {
    const pocketTarget = POCKET_AIM_TARGETS[pocket.id]
    const ghostBall = computeGhostBall(targetPos, pocketTarget)

    // Ghost ball must lie inside the playing surface
    if (
      Math.abs(ghostBall.x) > HALF_LENGTH - BALL_RADIUS + 0.004 ||
      Math.abs(ghostBall.y) > HALF_WIDTH - BALL_RADIUS + 0.004
    ) {
      continue
    }

    const aimAngle = Math.atan2(ghostBall.y - cuePos.y, ghostBall.x - cuePos.x)
    const objToPocketAngle = Math.atan2(pocketTarget.y - targetPos.y, pocketTarget.x - targetPos.x)
    const cutAngleRad = angleDiffRad(aimAngle, objToPocketAngle)
    const cutAngleDeg = (cutAngleRad * 180) / Math.PI

    if (cutAngleDeg > SEARCH_LIMITS.maxDirectCutDeg) {
      continue
    }

    // For side (middle) pockets, check the approach angle relative to the side rail normal
    let sidePocketAngleDeg = 0
    if (!pocket.isCorner) {
      const normalAngle = pocket.id === 'top-middle' ? Math.PI / 2 : -Math.PI / 2
      sidePocketAngleDeg = (angleDiffRad(objToPocketAngle, normalAngle) * 180) / Math.PI
      if (sidePocketAngleDeg > SEARCH_LIMITS.maxSidePocketAngleFromNormalDeg) {
        continue
      }
    }

    // Check clear path from cue to ghost ball and from object ball to pocket
    if (!isCorridorClear(cuePos, ghostBall, layout.balls, ['cue', targetId], 0)) {
      continue
    }
    if (!isCorridorClear(targetPos, pocketTarget, layout.balls, ['cue', targetId], 0)) {
      continue
    }

    const cueToGhostDist = dist(cuePos, ghostBall)
    const objToPocketDist = dist(targetPos, pocketTarget)

    // Static geometric pot difficulty (used for ranking pockets & next-ball evaluation)
    const cutNorm = Math.pow(cutAngleDeg / 75, 1.7)
    const sidePenalty = !pocket.isCorner ? Math.pow(sidePocketAngleDeg / 56, 2) * 0.6 : 0
    const staticPotDifficulty =
      cutNorm * 38 + cueToGhostDist * 14 + objToPocketDist * 18 + sidePenalty * 22

    results.push({
      pocket,
      pocketTarget,
      ghostBall,
      aimAngle,
      cutAngleDeg,
      cueToGhostDist,
      objToPocketDist,
      sidePocketAngleDeg,
      staticPotDifficulty,
    })
  }

  results.sort((a, b) => a.staticPotDifficulty - b.staticPotDifficulty)
  return results
}

export function pocketLabel(pocketId: PocketId): string {
  switch (pocketId) {
    case 'top-left':
      return 'top-left corner'
    case 'top-middle':
      return 'top side'
    case 'top-right':
      return 'top-right corner'
    case 'bottom-left':
      return 'bottom-left corner'
    case 'bottom-middle':
      return 'bottom side'
    case 'bottom-right':
      return 'bottom-right corner'
  }
}

/**
 * Evaluate how good a cue ball resting position is for playing the next lowest ball,
 * optionally considering the angle needed to drift naturally toward the ball AFTER next (key-ball angle).
 * Returns a penalty score (lower is better) and whether a direct pot exists.
 */
export function evaluateNextBallPosition(
  cueStopPos: Point,
  remainingBalls: readonly BallPlacement[],
  nextBallId: ObjectBallId,
  ballAfterNextId?: ObjectBallId | null,
): { hasDirectPot: boolean; bestCutDeg: number; bestDist: number; penalty: number; bestPocketId?: PocketId } {
  const nextBall = remainingBalls.find((b) => b.id === nextBallId)
  if (!nextBall) {
    return { hasDirectPot: true, bestCutDeg: 0, bestDist: 0, penalty: 0 }
  }
  const layout: Layout = {
    balls: [{ id: 'cue', position: cueStopPos }, ...remainingBalls.filter((b) => b.id !== 'cue')],
  }
  const pots = findFeasiblePocketGeometries(cueStopPos, nextBall.position, nextBallId, layout)
  const dCueToNext = dist(cueStopPos, nextBall.position)

  // Slight penalty if cue ball is stuck very close to a rail (awkward bridge)
  const railDist = Math.min(
    HALF_LENGTH - BALL_RADIUS - Math.abs(cueStopPos.x),
    HALF_WIDTH - BALL_RADIUS - Math.abs(cueStopPos.y),
  )
  const railPenalty = railDist < 0.04 ? 10 : 0
  const closePenalty = dCueToNext < 0.14 ? 14 : 0

  if (pots.length === 0) {
    // Check if at least directly reachable (not snookered)
    const reach = canCueReachTargetDirectly(cueStopPos, nextBall.position, nextBallId, layout)
    return {
      hasDirectPot: false,
      bestCutDeg: 90,
      bestDist: dCueToNext,
      penalty: (reach.reachable ? 68 : 95) + railPenalty + closePenalty,
    }
  }

  const ballAfterNext = ballAfterNextId
    ? remainingBalls.find((b) => b.id === ballAfterNextId)
    : undefined

  let best = pots[0]!
  let bestPenalty = Number.POSITIVE_INFINITY

  for (const pot of pots.slice(0, 2)) {
    let keyAngleAdjustment = 0

    if (ballAfterNext) {
      // Natural cue-ball tangent direction after pocketing `nextBall` into `pot.pocket`
      const lineOfCenters = Math.atan2(
        nextBall.position.y - pot.ghostBall.y,
        nextBall.position.x - pot.ghostBall.x,
      )
      const incoming = pot.aimAngle
      const signedCut = normalizeAngle(incoming - lineOfCenters)
      const toAfter = Math.atan2(
        ballAfterNext.position.y - pot.ghostBall.y,
        ballAfterNext.position.x - pot.ghostBall.x,
      )

      if (Math.abs(pot.cutAngleDeg) >= 7 && Math.abs(pot.cutAngleDeg) <= 38) {
        // Tangent goes +90 deg or -90 deg from lineOfCenters depending on cut side
        const tangentDir =
          signedCut >= 0 ? lineOfCenters + Math.PI / 2 : lineOfCenters - Math.PI / 2
        const alignDiffDeg = (angleDiffRad(tangentDir, toAfter) * 180) / Math.PI
        if (alignDiffDeg < 45) {
          // Cue ball naturally drifts toward the ball after next!
          keyAngleAdjustment = -9 * (1 - alignDiffDeg / 45)
        } else if (alignDiffDeg > 130) {
          // Wrong side of the angle: natural drift heads directly away from the ball after next
          keyAngleAdjustment = 6
        }
      } else if (Math.abs(pot.cutAngleDeg) < 4) {
        // Dead-straight shot: great if ballAfterNext is along the line, slight penalty if far sideways
        const lineAlignDeg = (angleDiffRad(lineOfCenters, toAfter) * 180) / Math.PI
        if (lineAlignDeg > 55 && lineAlignDeg < 125) {
          keyAngleAdjustment = 4
        }
      }
    }

    const p =
      Math.pow(pot.cutAngleDeg / 75, 1.5) * 26 +
      pot.cueToGhostDist * 10 +
      pot.objToPocketDist * 6 +
      railPenalty +
      closePenalty +
      keyAngleAdjustment

    if (p < bestPenalty) {
      bestPenalty = p
      best = pot
    }
  }

  return {
    hasDirectPot: true,
    bestCutDeg: best.cutAngleDeg,
    bestDist: best.cueToGhostDist,
    penalty: bestPenalty,
    bestPocketId: best.pocket.id,
  }
}
