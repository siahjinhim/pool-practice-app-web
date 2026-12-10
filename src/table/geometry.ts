import {
  BALL_DIAMETER,
  BALL_RADIUS,
  MAX_BALL_X,
  MAX_BALL_Y,
  MIN_BALL_X,
  MIN_BALL_Y,
} from './constants'
import type { BallId, BallPlacement, Layout, ObjectBallId, Point } from './types'

const EPSILON = 1e-6

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function clampToPlayingSurface(p: Point): Point {
  return {
    x: Math.max(MIN_BALL_X, Math.min(MAX_BALL_X, p.x)),
    y: Math.max(MIN_BALL_Y, Math.min(MAX_BALL_Y, p.y)),
  }
}

export function isInsidePlayingSurface(p: Point): boolean {
  return (
    p.x >= MIN_BALL_X - EPSILON &&
    p.x <= MAX_BALL_X + EPSILON &&
    p.y >= MIN_BALL_Y - EPSILON &&
    p.y <= MAX_BALL_Y + EPSILON
  )
}

export function overlapsAny(
  candidate: Point,
  otherBalls: readonly BallPlacement[],
  tolerance = EPSILON,
): boolean {
  const minDist = BALL_DIAMETER - tolerance
  for (const ball of otherBalls) {
    if (distance(candidate, ball.position) < minDist) {
      return true
    }
  }
  return false
}

/**
 * Given a desired position for a ball, find the nearest valid position on the table
 * that does not overlap any existing ball. Allows sitting frozen to rails or to other balls.
 * Returns null only if no valid placement can be found.
 */
export function resolveBallPosition(
  desired: Point,
  existingBalls: readonly BallPlacement[],
  movingId?: BallId,
  fallback?: Point,
): Point | null {
  const others = movingId
    ? existingBalls.filter((b) => b.id !== movingId)
    : existingBalls

  const clamped = clampToPlayingSurface(desired)
  if (!overlapsAny(clamped, others)) {
    return clamped
  }

  // Generate candidate non-overlapping points on the exact tangent circles (frozen to blocking balls)
  const candidates: Point[] = []
  const blockers = others.filter((b) => distance(clamped, b.position) < BALL_DIAMETER + 0.08)

  // 1. Direct radial projection from each blocking ball
  for (const b of blockers) {
    const dx = clamped.x - b.position.x
    const dy = clamped.y - b.position.y
    const d = Math.hypot(dx, dy)
    const baseAngle = d > EPSILON ? Math.atan2(dy, dx) : 0
    // Try direct projection and small angular steps around the blocker so ball glides smoothly
    const angleOffsets = [0, 0.15, -0.15, 0.35, -0.35, 0.6, -0.6, 1.0, -1.0, Math.PI / 2, -Math.PI / 2, Math.PI]
    for (const offset of angleOffsets) {
      const a = baseAngle + offset
      const p = clampToPlayingSurface({
        x: b.position.x + Math.cos(a) * (BALL_DIAMETER + 1e-7),
        y: b.position.y + Math.sin(a) * (BALL_DIAMETER + 1e-7),
      })
      if (!overlapsAny(p, others)) {
        candidates.push(p)
      }
    }
  }

  // 2. Exact circle-circle tangent intersections between pairs of nearby blockers (frozen to two balls!)
  for (let i = 0; i < blockers.length; i++) {
    const bi = blockers[i]!
    for (let j = i + 1; j < blockers.length; j++) {
      const bj = blockers[j]!
      const dx = bj.position.x - bi.position.x
      const dy = bj.position.y - bi.position.y
      const d = Math.hypot(dx, dy)
      const r = BALL_DIAMETER + 1e-7
      if (d > EPSILON && d < 2 * r) {
        const half = d / 2
        const h = Math.sqrt(Math.max(0, r * r - half * half))
        const mx = (bi.position.x + bj.position.x) / 2
        const my = (bi.position.y + bj.position.y) / 2
        const nx = -dy / d
        const ny = dx / d
        for (const sign of [1, -1]) {
          const p = clampToPlayingSurface({
            x: mx + sign * h * nx,
            y: my + sign * h * ny,
          })
          if (!overlapsAny(p, others)) {
            candidates.push(p)
          }
        }
      }
    }
  }

  // 3. Exact rail-frozen + ball-frozen intersections
  const railsX = [MIN_BALL_X, MAX_BALL_X]
  const railsY = [MIN_BALL_Y, MAX_BALL_Y]
  const r = BALL_DIAMETER + 1e-7
  for (const b of blockers) {
    for (const rx of railsX) {
      const dx = rx - b.position.x
      if (Math.abs(dx) <= r) {
        const dy = Math.sqrt(Math.max(0, r * r - dx * dx))
        for (const sign of [1, -1]) {
          const p = clampToPlayingSurface({ x: rx, y: b.position.y + sign * dy })
          if (!overlapsAny(p, others)) candidates.push(p)
        }
      }
    }
    for (const ry of railsY) {
      const dy = ry - b.position.y
      if (Math.abs(dy) <= r) {
        const dx = Math.sqrt(Math.max(0, r * r - dy * dy))
        for (const sign of [1, -1]) {
          const p = clampToPlayingSurface({ x: b.position.x + sign * dx, y: ry })
          if (!overlapsAny(p, others)) candidates.push(p)
        }
      }
    }
  }

  if (candidates.length > 0) {
    let best = candidates[0]!
    let bestDist = distance(best, clamped)
    for (let i = 1; i < candidates.length; i++) {
      const c = candidates[i]!
      const d = distance(c, clamped)
      if (d < bestDist) {
        best = c
        bestDist = d
      }
    }
    return best
  }

  // Fallback spiral search if densely packed
  for (let radius = BALL_DIAMETER; radius <= 0.5; radius += BALL_RADIUS) {
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2
      const p = clampToPlayingSurface({
        x: clamped.x + Math.cos(a) * radius,
        y: clamped.y + Math.sin(a) * radius,
      })
      if (!overlapsAny(p, others)) {
        return p
      }
    }
  }

  return fallback ?? null
}

/** Validate a layout: unique ball IDs, all inside bounds, none overlapping */
export function validateLayout(layout: Layout): { valid: boolean; errors: string[] } {
  const errors: string[] = []
  const seen = new Set<BallId>()
  for (let i = 0; i < layout.balls.length; i++) {
    const b = layout.balls[i]!
    if (seen.has(b.id)) {
      errors.push(`Duplicate ball id: ${b.id}`)
    }
    seen.add(b.id)
    if (!Number.isFinite(b.position.x) || !Number.isFinite(b.position.y)) {
      errors.push(`Ball ${b.id} has non-finite coordinates`)
      continue
    }
    if (!isInsidePlayingSurface(b.position)) {
      errors.push(`Ball ${b.id} is outside the playing surface`)
    }
    for (let j = i + 1; j < layout.balls.length; j++) {
      const o = layout.balls[j]!
      if (distance(b.position, o.position) < BALL_DIAMETER - 1e-4) {
        errors.push(`Balls ${b.id} and ${o.id} overlap`)
      }
    }
  }
  return { valid: errors.length === 0, errors }
}

/** Return the lowest-numbered object ball on the table (9-ball / 10-ball rule), or null if none */
export function getLowestObjectBall(layout: Layout): (BallPlacement & { id: ObjectBallId }) | null {
  let lowest: (BallPlacement & { id: ObjectBallId }) | null = null
  for (const b of layout.balls) {
    if (b.id === 'cue') continue
    if (!lowest || b.id < lowest.id) {
      lowest = b as BallPlacement & { id: ObjectBallId }
    }
  }
  return lowest
}

export function getCueBall(layout: Layout): BallPlacement | null {
  return layout.balls.find((b) => b.id === 'cue') ?? null
}

export function getSortedObjectBalls(layout: Layout): (BallPlacement & { id: ObjectBallId })[] {
  return layout.balls
    .filter((b): b is BallPlacement & { id: ObjectBallId } => b.id !== 'cue')
    .sort((a, b) => a.id - b.id)
}

export function upsertBall(layout: Layout, id: BallId, position: Point): Layout {
  const resolved = resolveBallPosition(
    position,
    layout.balls,
    id,
    layout.balls.find((b) => b.id === id)?.position,
  )
  if (!resolved) return layout
  const next = layout.balls.filter((b) => b.id !== id)
  next.push({ id, position: resolved })
  return { balls: next }
}

export function removeBall(layout: Layout, id: BallId): Layout {
  return { balls: layout.balls.filter((b) => b.id !== id) }
}
