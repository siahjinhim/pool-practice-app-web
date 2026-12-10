import { describe, expect, it } from 'vitest'
import { HALF_LENGTH, HALF_WIDTH, type Point } from '../table'
import {
  applyHomography,
  computeHomography,
  getCornerTargets,
  type ImagePoint,
} from './homography'

/**
 * Pinhole 3D perspective camera projection of table-plane points (x, y, z=0) onto a 2D image.
 * Used to verify photo tracing accuracy from both side-view and end-view perspective photos
 * where the exact ground-truth ball positions are known.
 */
function createPerspectiveProjector(
  camPos: [number, number, number],
  lookAt: [number, number, number],
  focalPx = 900,
  imgW = 1200,
  imgH = 800,
): (pt: Point) => ImagePoint {
  const sub = (a: [number, number, number], b: [number, number, number]): [number, number, number] => [
    a[0] - b[0],
    a[1] - b[1],
    a[2] - b[2],
  ]
  const cross = (a: [number, number, number], b: [number, number, number]): [number, number, number] => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ]
  const norm = (v: [number, number, number]): [number, number, number] => {
    const l = Math.hypot(v[0], v[1], v[2])
    return [v[0] / l, v[1] / l, v[2] / l]
  }
  const dot = (a: [number, number, number], b: [number, number, number]): number =>
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

  const forward = norm(sub(lookAt, camPos))
  const worldUp: [number, number, number] = [0, 0, 1]
  const right = norm(cross(forward, worldUp))
  const up = cross(right, forward)

  return (pt: Point): ImagePoint => {
    const rel = sub([pt.x, pt.y, 0], camPos)
    const cx = dot(rel, right)
    const cy = dot(rel, up)
    const cz = dot(rel, forward)
    return {
      u: imgW / 2 + (cx / cz) * focalPx,
      v: imgH / 2 - (cy / cz) * focalPx,
    }
  }
}

describe('Photo tracing projective homography (end & side perspective views)', () => {
  const knownBalls: Point[] = [
    { x: -0.635, y: 0 }, // head spot
    { x: 0, y: 0 }, // centre spot
    { x: 0.635, y: 0 }, // foot spot
    { x: 0.92, y: 0.41 }, // near top-right corner
    { x: -0.85, y: -0.38 }, // near bottom-left corner
    { x: 0.18, y: -0.52 }, // near bottom rail
  ]

  it('recovers known ball positions to < 1 mm from a tilted side-view perspective photo', () => {
    // Camera standing beside the bottom rail looking across the table at a ~38° downward angle
    const project = createPerspectiveProjector([0.15, -2.25, 1.55], [0, 0, 0])

    const worldCorners = getCornerTargets('side')
    const imgCorners = worldCorners.map(project) as [ImagePoint, ImagePoint, ImagePoint, ImagePoint]

    const H = computeHomography(imgCorners, worldCorners)
    expect(H).not.toBeNull()

    for (const expected of knownBalls) {
      const pixel = project(expected)
      const recovered = applyHomography(H!, pixel)
      expect(recovered).not.toBeNull()
      expect(recovered!.x).toBeCloseTo(expected.x, 3)
      expect(recovered!.y).toBeCloseTo(expected.y, 3)
    }
  })

  it('recovers known ball positions to < 1 mm from an end-view perspective photo', () => {
    // Camera standing behind the head rail (-x) looking down the full length of the 9 ft table
    const project = createPerspectiveProjector([-2.95, 0.12, 1.45], [0.1, 0, 0])

    const worldCorners = getCornerTargets('end')
    const imgCorners = worldCorners.map(project) as [ImagePoint, ImagePoint, ImagePoint, ImagePoint]

    const H = computeHomography(imgCorners, worldCorners)
    expect(H).not.toBeNull()

    for (const expected of knownBalls) {
      const pixel = project(expected)
      const recovered = applyHomography(H!, pixel)
      expect(recovered).not.toBeNull()
      expect(recovered!.x).toBeCloseTo(expected.x, 3)
      expect(recovered!.y).toBeCloseTo(expected.y, 3)
    }
  })

  it('handles realistic ±2 px human tapping jitter cleanly (within ~1-2 cm on table)', () => {
    const project = createPerspectiveProjector([-2.8, 0, 1.5], [0, 0, 0], 1000, 1200, 800)
    const worldCorners = getCornerTargets('end')
    const imgCorners = worldCorners.map(project) as [ImagePoint, ImagePoint, ImagePoint, ImagePoint]
    const H = computeHomography(imgCorners, worldCorners)!

    const target = { x: 0.4, y: -0.2 }
    const exactPx = project(target)
    const jitteredPx = { u: exactPx.u + 2, v: exactPx.v - 2 }
    const recovered = applyHomography(H, jitteredPx)!
    const errM = Math.hypot(recovered.x - target.x, recovered.y - target.y)
    expect(errM).toBeLessThan(0.03) // under 3 cm even with 2 px tap jitter from far end
  })

  it('returns null for degenerate collinear corner taps', () => {
    const collinear: [ImagePoint, ImagePoint, ImagePoint, ImagePoint] = [
      { u: 0, v: 0 },
      { u: 100, v: 100 },
      { u: 200, v: 200 },
      { u: 300, v: 300 },
    ]
    const targets: [Point, Point, Point, Point] = [
      { x: -HALF_LENGTH, y: HALF_WIDTH },
      { x: HALF_LENGTH, y: HALF_WIDTH },
      { x: HALF_LENGTH, y: -HALF_WIDTH },
      { x: -HALF_LENGTH, y: -HALF_WIDTH },
    ]
    expect(computeHomography(collinear, targets)).toBeNull()
  })
})
