import { BALL_RADIUS, type CueStrike, type Layout, type Point } from '../table/model'
import { simulate } from '../physics'
import { SEARCH_LIMITS } from './weights'

/**
 * Compute 2D convex hull (Andrew's monotone chain) of a point cloud.
 */
export function convexHull(points: readonly Point[]): Point[] {
  if (points.length <= 2) return [...points]
  const pts = [...points].sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y))

  const cross = (o: Point, a: Point, b: Point) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)

  const lower: Point[] = []
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) {
      lower.pop()
    }
    lower.push(p)
  }

  const upper: Point[] = []
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]!
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) {
      upper.pop()
    }
    upper.push(p)
  }

  lower.pop()
  upper.pop()
  return [...lower, ...upper]
}

/** Expand a polygon slightly outward from its centroid by `padM` metres so tiny stopping clusters remain visible */
function padPolygon(hull: Point[], center: Point, padM: number): Point[] {
  if (hull.length < 3) {
    // Generate an 8-sided soft circle around center
    const pts: Point[] = []
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      pts.push({ x: center.x + Math.cos(a) * padM, y: center.y + Math.sin(a) * padM })
    }
    return pts
  }

  // Compute centroid
  let cx = 0
  let cy = 0
  for (const p of hull) {
    cx += p.x
    cy += p.y
  }
  cx /= hull.length
  cy /= hull.length

  return hull.map((p) => {
    const dx = p.x - cx
    const dy = p.y - cy
    const len = Math.hypot(dx, dy)
    if (len < 1e-6) return { x: p.x + padM, y: p.y }
    return {
      x: p.x + (dx / len) * padM,
      y: p.y + (dy / len) * padM,
    }
  })
}

/**
 * Re-simulate the chosen shot with small realistic variations in speed, spin, and aim
 * to produce the shaded cue-ball landing zone AND count any scratch risk in those variations.
 */
export function computeLandingZone(
  layout: Layout,
  strike: CueStrike,
  aimAngle: number,
  nominalCueStop: Point,
): { polygon: Point[]; scratchCount: number } {
  const dp = SEARCH_LIMITS.perturbationPowerDelta
  const ds = SEARCH_LIMITS.perturbationSpinDelta
  const da = SEARCH_LIMITS.perturbationAimDeltaRad

  const perturbations: Array<{ dPower: number; dRight: number; dHigh: number; dAim: number }> = [
    { dPower: -dp, dRight: 0, dHigh: 0, dAim: 0 },
    { dPower: dp, dRight: 0, dHigh: 0, dAim: 0 },
    { dPower: 0, dRight: -ds, dHigh: 0, dAim: 0 },
    { dPower: 0, dRight: ds, dHigh: 0, dAim: 0 },
    { dPower: 0, dRight: 0, dHigh: -ds, dAim: 0 },
    { dPower: 0, dRight: 0, dHigh: ds, dAim: 0 },
    { dPower: 0, dRight: 0, dHigh: 0, dAim: -da },
    { dPower: 0, dRight: 0, dHigh: 0, dAim: da },
    { dPower: -dp * 0.7, dRight: 0, dHigh: -ds * 0.7, dAim: 0 },
    { dPower: dp * 0.7, dRight: 0, dHigh: ds * 0.7, dAim: 0 },
  ]

  const stopPoints: Point[] = [nominalCueStop]
  let scratchCount = 0

  for (const pert of perturbations) {
    const pStrike: CueStrike = {
      power: Math.max(1, Math.min(10, strike.power + pert.dPower)),
      tipsRight: Math.max(-3, Math.min(3, strike.tipsRight + pert.dRight)),
      tipsHigh: Math.max(-3, Math.min(3, strike.tipsHigh + pert.dHigh)),
    }
    const res = simulate(layout, pStrike, aimAngle + pert.dAim, {
      recordPaths: false,
      maxTimeSeconds: 10,
    })
    if (res.cueBallScratched) {
      scratchCount++
    } else if (res.finalPositions['cue']) {
      stopPoints.push(res.finalPositions['cue'])
    }
  }

  // Filter extreme outliers (e.g. if one aim perturbation completely missed the object ball)
  const filtered = stopPoints.filter(
    (p) => Math.hypot(p.x - nominalCueStop.x, p.y - nominalCueStop.y) < 0.65,
  )
  const hull = convexHull(filtered.length > 0 ? filtered : [nominalCueStop])
  const polygon = padPolygon(hull, nominalCueStop, BALL_RADIUS * 1.35)

  return { polygon, scratchCount }
}
