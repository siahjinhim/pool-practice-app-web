import {
  BALL_DIAMETER,
  MAX_BALL_X,
  MAX_BALL_Y,
  type BallPlacement,
  type ObjectBallId,
  type Point,
} from '../table/model'

export interface MiniclipAimGuide {
  /** Start of aim ray (cue ball centre) */
  cuePos: Point
  /** Point where cue ball first contacts an object ball (ghost ball) or a cushion */
  impactPoint: Point
  /** Object ball contacted first, or null if hitting a cushion first */
  hitBallId: ObjectBallId | null
  /** True if hitting `hitBallId` first is legal under the current rules */
  isLegalHit: boolean
  /** Short preview ray of where the struck object ball will head */
  objectRayEnd?: Point
  /** Short 90-degree tangent deflection preview of where the cue ball deflects */
  cueDeflectEnd?: Point
  /** Short cushion reflection preview when kicking off a rail */
  railBounceEnd?: Point
}

/**
 * Analytic ray-circle sweep for a Miniclip-style live aiming guideline.
 * Runs in < 0.05 ms so dragging the cue stick around the table stays locked at 60fps.
 */
export function computeMiniclipAimGuide(
  cuePos: Point,
  aimAngle: number,
  balls: readonly BallPlacement[],
  legalTargetIds: readonly ObjectBallId[],
): MiniclipAimGuide {
  const dx = Math.cos(aimAngle)
  const dy = Math.sin(aimAngle)
  const rContact = BALL_DIAMETER

  // 1. Find earliest intersection with any object ball
  let bestT = Number.POSITIVE_INFINITY
  let hitBall: (BallPlacement & { id: ObjectBallId }) | null = null

  for (const b of balls) {
    if (b.id === 'cue') continue
    const ocX = b.position.x - cuePos.x
    const ocY = b.position.y - cuePos.y
    const proj = ocX * dx + ocY * dy
    if (proj <= 0) continue
    const perpSq = ocX * ocX + ocY * ocY - proj * proj
    const rSq = rContact * rContact
    if (perpSq >= rSq) continue
    const t = proj - Math.sqrt(Math.max(0, rSq - perpSq))
    if (t >= 0 && t < bestT) {
      bestT = t
      hitBall = b as BallPlacement & { id: ObjectBallId }
    }
  }

  // 2. Find earliest intersection with table cushions (ball-centre limits)
  let railT = Number.POSITIVE_INFINITY
  let hitVerticalRail = false
  if (Math.abs(dx) > 1e-6) {
    const tx = ((dx > 0 ? MAX_BALL_X : -MAX_BALL_X) - cuePos.x) / dx
    if (tx > 0 && tx < railT) {
      railT = tx
      hitVerticalRail = true
    }
  }
  if (Math.abs(dy) > 1e-6) {
    const ty = ((dy > 0 ? MAX_BALL_Y : -MAX_BALL_Y) - cuePos.y) / dy
    if (ty > 0 && ty < railT) {
      railT = ty
      hitVerticalRail = false
    }
  }

  if (hitBall && bestT <= railT) {
    const ghost: Point = {
      x: cuePos.x + dx * bestT,
      y: cuePos.y + dy * bestT,
    }
    const objDx = hitBall.position.x - ghost.x
    const objDy = hitBall.position.y - ghost.y
    const objLen = Math.hypot(objDx, objDy) || 1
    const ox = objDx / objLen
    const oy = objDy / objLen

    // Object ball guide ray (~0.42 m or clamped cleanly inside table)
    const objGuideLen = 0.42
    const objectRayEnd: Point = {
      x: Math.max(-MAX_BALL_X - 0.03, Math.min(MAX_BALL_X + 0.03, hitBall.position.x + ox * objGuideLen)),
      y: Math.max(-MAX_BALL_Y - 0.03, Math.min(MAX_BALL_Y + 0.03, hitBall.position.y + oy * objGuideLen)),
    }

    // Cue ball 90-degree stun tangent preview (direction chosen by cut side)
    const cross = dx * oy - dy * ox
    const sinCut = Math.abs(cross)
    let cueDeflectEnd: Point | undefined
    if (sinCut > 0.06) {
      const tx = cross > 0 ? oy : -oy
      const ty = cross > 0 ? -ox : ox
      const deflectLen = Math.min(0.28, 0.08 + sinCut * 0.24)
      cueDeflectEnd = {
        x: Math.max(-MAX_BALL_X, Math.min(MAX_BALL_X, ghost.x + tx * deflectLen)),
        y: Math.max(-MAX_BALL_Y, Math.min(MAX_BALL_Y, ghost.y + ty * deflectLen)),
      }
    }

    return {
      cuePos,
      impactPoint: ghost,
      hitBallId: hitBall.id,
      isLegalHit: legalTargetIds.includes(hitBall.id),
      objectRayEnd,
      cueDeflectEnd,
    }
  }

  // Hitting a rail first -> draw specular bounce stub
  const safeRailT = Number.isFinite(railT) ? railT : 0.6
  const railImpact: Point = {
    x: cuePos.x + dx * safeRailT,
    y: cuePos.y + dy * safeRailT,
  }
  const rx = hitVerticalRail ? -dx : dx
  const ry = hitVerticalRail ? dy : -dy
  const bounceLen = 0.28
  return {
    cuePos,
    impactPoint: railImpact,
    hitBallId: null,
    isLegalHit: true,
    railBounceEnd: {
      x: Math.max(-MAX_BALL_X, Math.min(MAX_BALL_X, railImpact.x + rx * bounceLen)),
      y: Math.max(-MAX_BALL_Y, Math.min(MAX_BALL_Y, railImpact.y + ry * bounceLen)),
    },
  }
}
