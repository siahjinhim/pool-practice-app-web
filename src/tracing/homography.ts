import { HALF_LENGTH, HALF_WIDTH, clampToPlayingSurface, type Point } from '../table'

export interface ImagePoint {
  u: number
  v: number
}

/** 3x3 row-major projective homography matrix */
export type HomographyMatrix = [
  number, number, number,
  number, number, number,
  number, number, number,
]

export type PhotoViewMode = 'side' | 'end'

/**
 * Corner pocket table coordinates in metres (clockwise starting top-left on the table).
 * Using the playing surface corner intersections (±1.27 m, ±0.635 m).
 */
export function getCornerTargets(
  viewMode: PhotoViewMode,
  quarterTurns = 0,
  mirrorX = false,
): [Point, Point, Point, Point] {
  // Base corners in image clockwise order (TL, TR, BR, BL)
  // For 'side' view: long side runs left-to-right across the photo.
  // For 'end' view: short side runs left-to-right across the photo (table long axis goes into the photo).
  let corners: [Point, Point, Point, Point] =
    viewMode === 'side'
      ? [
          { x: -HALF_LENGTH, y: HALF_WIDTH }, // TL
          { x: HALF_LENGTH, y: HALF_WIDTH }, // TR
          { x: HALF_LENGTH, y: -HALF_WIDTH }, // BR
          { x: -HALF_LENGTH, y: -HALF_WIDTH }, // BL
        ]
      : [
          // Taken from head rail looking toward foot rail:
          // Top-left of photo = far-left corner (+HALF_LENGTH, +HALF_WIDTH)
          // Top-right of photo = far-right corner (+HALF_LENGTH, -HALF_WIDTH)
          // Bottom-right of photo = near-right corner (-HALF_LENGTH, -HALF_WIDTH)
          // Bottom-left of photo = near-left corner (-HALF_LENGTH, +HALF_WIDTH)
          { x: HALF_LENGTH, y: HALF_WIDTH },
          { x: HALF_LENGTH, y: -HALF_WIDTH },
          { x: -HALF_LENGTH, y: -HALF_WIDTH },
          { x: -HALF_LENGTH, y: HALF_WIDTH },
        ]

  // Rotate assignment if user clicked "Rotate 90°" (180° flips head/foot, 90° swaps side/end)
  const turns = ((quarterTurns % 4) + 4) % 4
  if (turns === 2) {
    corners = corners.map((p) => ({ x: -p.x, y: -p.y })) as [Point, Point, Point, Point]
  } else if (turns === 1 || turns === 3) {
    // Rotate the 4 table corners 180 deg or flip orientation via sign
    const sign = turns === 1 ? 1 : -1
    corners = corners.map((p) => ({ x: sign * p.x, y: -sign * p.y })) as [Point, Point, Point, Point]
  }

  if (mirrorX) {
    corners = corners.map((p) => ({ x: -p.x, y: p.y })) as [Point, Point, Point, Point]
  }

  return corners
}

/**
 * Solve 8x8 linear system A * x = b via Gaussian elimination with partial pivoting.
 */
function solveLinearSystem8(A: number[][], b: number[]): number[] | null {
  const n = 8
  const M = A.map((row, i) => [...row, b[i]!])

  for (let col = 0; col < n; col++) {
    // Partial pivoting
    let pivotRow = col
    let maxAbs = Math.abs(M[col]![col]!)
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r]![col]!)
      if (v > maxAbs) {
        maxAbs = v
        pivotRow = r
      }
    }
    if (maxAbs < 1e-12) return null
    if (pivotRow !== col) {
      const tmp = M[col]!
      M[col] = M[pivotRow]!
      M[pivotRow] = tmp
    }

    const pivot = M[col]![col]!
    for (let j = col; j <= n; j++) {
      M[col]![j]! /= pivot
    }
    for (let r = 0; r < n; r++) {
      if (r === col) continue
      const factor = M[r]![col]!
      for (let j = col; j <= n; j++) {
        M[r]![j]! -= factor * M[col]![j]!
      }
    }
  }

  return M.map((row) => row[n]!)
}

/**
 * Compute projective homography H mapping 4 image points (u, v) -> 4 table points (x, y).
 * Returns null if the 4 points are degenerate (collinear).
 */
export function computeHomography(
  src: readonly [ImagePoint, ImagePoint, ImagePoint, ImagePoint],
  dst: readonly [Point, Point, Point, Point],
): HomographyMatrix | null {
  const A: number[][] = []
  const b: number[] = []

  for (let i = 0; i < 4; i++) {
    const { u, v } = src[i]!
    const { x, y } = dst[i]!
    A.push([u, v, 1, 0, 0, 0, -x * u, -x * v])
    b.push(x)
    A.push([0, 0, 0, u, v, 1, -y * u, -y * v])
    b.push(y)
  }

  const sol = solveLinearSystem8(A, b)
  if (!sol || sol.some((v) => !Number.isFinite(v))) return null

  return [
    sol[0]!, sol[1]!, sol[2]!,
    sol[3]!, sol[4]!, sol[5]!,
    sol[6]!, sol[7]!, 1,
  ]
}

/**
 * Invert a 3x3 homography matrix H (mapping image -> table) to H^-1 (mapping table -> image).
 * Returns null if H is singular.
 */
export function invertHomography(H: HomographyMatrix): HomographyMatrix | null {
  const [a, b, c, d, e, f, g, h, i] = H
  const A = e * i - f * h
  const B = -(d * i - f * g)
  const C = d * h - e * g
  const D = -(b * i - c * h)
  const E = a * i - c * g
  const F = -(a * h - b * g)
  const G = b * f - c * e
  const I0 = -(a * f - c * d)
  const K = a * e - b * d

  const det = a * A + b * B + c * C
  if (Math.abs(det) < 1e-12 || !Number.isFinite(det)) return null
  const invDet = 1 / det
  const raw: HomographyMatrix = [
    A * invDet, D * invDet, G * invDet,
    B * invDet, E * invDet, I0 * invDet,
    C * invDet, F * invDet, K * invDet,
  ]
  if (raw.some((v) => !Number.isFinite(v))) return null
  return raw
}

/**
 * Project a table coordinate (x, y in metres) back onto image pixel coordinates (u, v)
 * using an inverse homography matrix H^-1.
 */
export function projectTablePointToImage(HInv: HomographyMatrix, pt: Point): ImagePoint | null {
  const w = HInv[6] * pt.x + HInv[7] * pt.y + HInv[8]
  if (Math.abs(w) < 1e-10) return null
  const u = (HInv[0] * pt.x + HInv[1] * pt.y + HInv[2]) / w
  const v = (HInv[3] * pt.x + HInv[4] * pt.y + HInv[5]) / w
  if (!Number.isFinite(u) || !Number.isFinite(v)) return null
  return { u, v }
}

/**
 * Map a single image pixel (u, v) into table metres (x, y) using homography H.
 */
export function applyHomography(H: HomographyMatrix, pt: ImagePoint): Point | null {
  const w = H[6] * pt.u + H[7] * pt.v + H[8]
  if (Math.abs(w) < 1e-10) return null
  const x = (H[0] * pt.u + H[1] * pt.v + H[2]) / w
  const y = (H[3] * pt.u + H[4] * pt.v + H[5]) / w
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  return { x, y }
}

/**
 * Map an image cloth-contact point into a valid clamped point on the 9 ft playing surface.
 */
export function mapImagePointToTable(H: HomographyMatrix, pt: ImagePoint): Point | null {
  const raw = applyHomography(H, pt)
  if (!raw) return null
  return clampToPlayingSurface(raw)
}
