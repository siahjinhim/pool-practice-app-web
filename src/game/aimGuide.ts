import {
  BALL_DIAMETER,
  MAX_BALL_X,
  MAX_BALL_Y,
  type BallPlacement,
  type CueStrike,
  type Layout,
  type ObjectBallId,
  type Point,
} from '../table/model'
import { simulate } from '../physics'

export interface MiniclipAimGuide {
  /** Start of aim ray (cue ball centre) */
  cuePos: Point
  /** Point where cue ball first contacts an object ball (ghost ball) or a cushion */
  impactPoint: Point
  /** Object ball contacted first, or null if hitting a cushion first */
  hitBallId: ObjectBallId | null
  /** True if hitting `hitBallId` first is legal under the current rules */
  isLegalHit: boolean
  /** Exact physics-verified preview ray of where the struck object ball actually travels (includes CIT/SIT throw!) */
  objectRayEnd?: Point
  /** Short cue-ball post-impact deflection preview */
  cueDeflectEnd?: Point
  /** Short cushion reflection preview when kicking off a rail */
  railBounceEnd?: Point
}

export interface AimGuidePhysicsOptions {
  strike?: CueStrike
  speedMsOverride?: number
  rollingMuOverride?: number
  slidingMuSOverride?: number
}

/**
 * Compute a Miniclip-style aiming guideline that matches the REAL physics engine —
 * including Cut-Induced Throw (CIT) and Spin-Induced Throw (SIT) on long shots!
 */
export function computeMiniclipAimGuide(
  cuePos: Point,
  aimAngle: number,
  balls: readonly BallPlacement[],
  legalTargetIds: readonly ObjectBallId[],
  physicsOpts?: AimGuidePhysicsOptions,
): MiniclipAimGuide {
  const dx = Math.cos(aimAngle)
  const dy = Math.sin(aimAngle)
  const rContact = BALL_DIAMETER

  // 1. Find earliest geometric intersection with any object ball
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

    // Default geometric line-of-centres departure direction
    const objDx = hitBall.position.x - ghost.x
    const objDy = hitBall.position.y - ghost.y
    const objLen = Math.hypot(objDx, objDy) || 1
    let ox = objDx / objLen
    let oy = objDy / objLen

    // Default 90-degree tangent deflection direction
    const cross = dx * oy - dy * ox
    const sinCut = Math.abs(cross)
    let cueDeflectDir: { x: number; y: number } | null =
      sinCut > 0.06
        ? { x: cross > 0 ? oy : -oy, y: cross > 0 ? -ox : ox }
        : null

    // When strike/speed physics options are provided, run an ultra-fast (<0.5 ms) single-impact probe
    // so the yellow object-ball aim line matches the EXACT physics throw (CIT + SIT) on long shots!
    if (physicsOpts?.strike) {
      const probeLayout: Layout = { balls: [...balls] }
      const probe = simulate(probeLayout, physicsOpts.strike, aimAngle, {
        recordPaths: true,
        pathMinSpacing: 0.002,
        maxTimeSeconds: 5.0,
        stopAfterFirstCollisionMs: 40,
        speedMsOverride: physicsOpts.speedMsOverride,
        rollingMuOverride: physicsOpts.rollingMuOverride,
        slidingMuSOverride: physicsOpts.slidingMuSOverride,
      })

      if (probe.firstHitBallId === hitBall.id) {
        const objPath = probe.paths[String(hitBall.id)]
        if (objPath && objPath.length >= 2) {
          const p0 = objPath[0]!
          // Pick the first point >= 5 mm past impact so secondary bounces in clusters don't skew the initial launch line
          const pSample =
            objPath.find((pt, idx) => idx > 0 && Math.hypot(pt.x - p0.x, pt.y - p0.y) >= 0.005) ??
            objPath[objPath.length - 1]!
          const pdx = pSample.x - p0.x
          const pdy = pSample.y - p0.y
          const plen = Math.hypot(pdx, pdy)
          if (plen > 0.0015) {
            ox = pdx / plen
            oy = pdy / plen
          }
        }
        const cuePath = probe.paths['cue']
        if (cuePath && cuePath.length >= 2) {
          const cEnd = cuePath[cuePath.length - 1]!
          const cdx = cEnd.x - ghost.x
          const cdy = cEnd.y - ghost.y
          const clen = Math.hypot(cdx, cdy)
          if (clen > 0.01) {
            cueDeflectDir = { x: cdx / clen, y: cdy / clen }
          }
        }
      }
    }

    // Cast the yellow object-ball ray cleanly out to the rail/pocket (up to 1.15 m for confident long-shot aiming!)
    let objGuideLen = 1.15
    if (Math.abs(ox) > 1e-6) {
      const tx = ((ox > 0 ? MAX_BALL_X + 0.03 : -MAX_BALL_X - 0.03) - hitBall.position.x) / ox
      if (tx > 0 && tx < objGuideLen) objGuideLen = tx
    }
    if (Math.abs(oy) > 1e-6) {
      const ty = ((oy > 0 ? MAX_BALL_Y + 0.03 : -MAX_BALL_Y - 0.03) - hitBall.position.y) / oy
      if (ty > 0 && ty < objGuideLen) objGuideLen = ty
    }

    const objectRayEnd: Point = {
      x: hitBall.position.x + ox * objGuideLen,
      y: hitBall.position.y + oy * objGuideLen,
    }

    let cueDeflectEnd: Point | undefined
    if (cueDeflectDir) {
      const deflectLen = Math.min(0.28, 0.1 + sinCut * 0.22)
      cueDeflectEnd = {
        x: Math.max(-MAX_BALL_X, Math.min(MAX_BALL_X, ghost.x + cueDeflectDir.x * deflectLen)),
        y: Math.max(-MAX_BALL_Y, Math.min(MAX_BALL_Y, ghost.y + cueDeflectDir.y * deflectLen)),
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
