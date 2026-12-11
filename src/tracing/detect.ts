import {
  ALL_BALL_IDS,
  BALL_RADIUS,
  HALF_LENGTH,
  HALF_WIDTH,
  POCKETS,
  type BallId,
  type Point,
} from '../table/model'
import {
  computeHomography,
  getCornerTargets,
  invertHomography,
  projectTablePointToImage,
  type ImagePoint,
  type PhotoViewMode,
} from './homography'

export interface RgbaImage {
  width: number
  height: number
  /** RGBA byte array of length width * height * 4 */
  data: Uint8ClampedArray
}

export interface DetectedTableResult {
  /** 4 corners in clockwise order: Top-Left, Top-Right, Bottom-Right, Bottom-Left (original image px) */
  corners: [ImagePoint, ImagePoint, ImagePoint, ImagePoint]
  suggestedViewMode: PhotoViewMode
  /** Fraction of image covered by detected cloth (0..1) */
  clothCoverage: number
}

export interface DetectedBall {
  id: BallId
  imagePoint: ImagePoint
  tablePoint: Point
  /** 0..1 heuristic confidence of the color ID match */
  confidence: number
}

interface Hsv {
  h: number // 0..360
  s: number // 0..1
  v: number // 0..1
}

function rgbToHsv(r: number, g: number, b: number): Hsv {
  const rf = r / 255
  const gf = g / 255
  const bf = b / 255
  const max = Math.max(rf, gf, bf)
  const min = Math.min(rf, gf, bf)
  const d = max - min
  let h = 0
  if (d > 1e-6) {
    if (max === rf) h = 60 * (((gf - bf) / d) % 6)
    else if (max === gf) h = 60 * ((bf - rf) / d + 2)
    else h = 60 * ((rf - gf) / d + 4)
  }
  if (h < 0) h += 360
  const s = max > 1e-6 ? d / max : 0
  return { h, s, v: max }
}

function hueDist(a: number, b: number): number {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!
}

function circularMedianHue(hues: number[]): number {
  if (hues.length === 0) return 0
  let sx = 0
  let sy = 0
  for (const h of hues) {
    const rad = (h * Math.PI) / 180
    sx += Math.cos(rad)
    sy += Math.sin(rad)
  }
  let deg = (Math.atan2(sy, sx) * 180) / Math.PI
  if (deg < 0) deg += 360
  return deg
}

function distPt(a: ImagePoint, b: ImagePoint): number {
  return Math.hypot(a.u - b.u, a.v - b.v)
}

function cross2(o: ImagePoint, a: ImagePoint, b: ImagePoint): number {
  return (a.u - o.u) * (b.v - o.v) - (a.v - o.v) * (b.u - o.u)
}

/** Andrew's monotone chain 2D convex hull */
function convexHull(points: ImagePoint[]): ImagePoint[] {
  if (points.length <= 3) return points
  const pts = [...points].sort((a, b) => (a.u === b.u ? a.v - b.v : a.u - b.u))
  const lower: ImagePoint[] = []
  for (const p of pts) {
    while (lower.length >= 2 && cross2(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) {
      lower.pop()
    }
    lower.push(p)
  }
  const upper: ImagePoint[] = []
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]!
    while (upper.length >= 2 && cross2(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) {
      upper.pop()
    }
    upper.push(p)
  }
  lower.pop()
  upper.pop()
  return lower.concat(upper)
}

function quadArea(p0: ImagePoint, p1: ImagePoint, p2: ImagePoint, p3: ImagePoint): number {
  return (
    Math.abs(
      p0.u * p1.v -
        p1.u * p0.v +
        p1.u * p2.v -
        p2.u * p1.v +
        p2.u * p3.v -
        p3.u * p2.v +
        p3.u * p0.v -
        p0.u * p3.v,
    ) * 0.5
  )
}

/**
 * Find the maximum-area inscribed quadrilateral on a convex polygon.
 * Iteratively refines 4 vertex indices on the hull until convergence (fast & exact for table quads).
 */
function findMaxAreaQuad(hull: ImagePoint[]): [ImagePoint, ImagePoint, ImagePoint, ImagePoint] | null {
  const n = hull.length
  if (n < 4) return null

  // Subsample hull if huge (> 120 vertices) to keep O(n^2) instantaneous
  const step = n > 120 ? Math.ceil(n / 120) : 1
  const pts: ImagePoint[] = []
  for (let i = 0; i < n; i += step) pts.push(hull[i]!)
  const m = pts.length
  if (m < 4) return null

  let bestArea = -1
  let bestQuad: [number, number, number, number] = [0, 1, 2, 3]

  // For each diagonal (a, c), independently maximize triangle (a, b, c) and (a, d, c) in O(m) -> O(m^2) total!
  for (let a = 0; a < m - 2; a++) {
    let b = a + 1
    let d = (a + 3) % m
    for (let c = a + 2; c < m; c++) {
      if (b <= a) b = a + 1
      if (b >= c) b = c - 1
      while (
        b + 1 < c &&
        Math.abs(cross2(pts[a]!, pts[c]!, pts[b + 1]!)) >=
          Math.abs(cross2(pts[a]!, pts[c]!, pts[b]!))
      ) {
        b++
      }
      if (d <= c && d > a) d = (c + 1) % m
      let guard = 0
      while (guard++ < m) {
        const nextD = (d + 1) % m
        if (nextD === a) break
        if (
          Math.abs(cross2(pts[a]!, pts[c]!, pts[nextD]!)) >=
          Math.abs(cross2(pts[a]!, pts[c]!, pts[d]!))
        ) {
          d = nextD
        } else {
          break
        }
      }
      if (d === a || d === c) continue
      const area = quadArea(pts[a]!, pts[b]!, pts[c]!, pts[d]!)
      if (area > bestArea) {
        bestArea = area
        bestQuad = [a, b, c, d]
      }
    }
  }

  return [pts[bestQuad[0]]!, pts[bestQuad[1]]!, pts[bestQuad[2]]!, pts[bestQuad[3]]!]
}

interface Line2D {
  /** Normalized normal (a, b) with a*u + b*v + c = 0 */
  a: number
  b: number
  c: number
}

function fitLineTotalLeastSquares(pts: ImagePoint[]): Line2D | null {
  if (pts.length < 2) return null
  let mu = 0
  let mv = 0
  for (const p of pts) {
    mu += p.u
    mv += p.v
  }
  mu /= pts.length
  mv /= pts.length

  let suu = 0
  let suv = 0
  let svv = 0
  for (const p of pts) {
    const du = p.u - mu
    const dv = p.v - mv
    suu += du * du
    suv += du * dv
    svv += dv * dv
  }

  // Smallest eigenvector of 2x2 covariance matrix gives the line normal
  const theta = 0.5 * Math.atan2(2 * suv, suu - svv)
  // Direction vector is (cos theta, sin theta), normal is (-sin theta, cos theta)
  const a = -Math.sin(theta)
  const b = Math.cos(theta)
  const c = -(a * mu + b * mv)
  return { a, b, c }
}

function linePointDist(line: Line2D, p: ImagePoint): number {
  return Math.abs(line.a * p.u + line.b * p.v + line.c)
}

function intersectLines(l1: Line2D, l2: Line2D): ImagePoint | null {
  const det = l1.a * l2.b - l2.a * l1.b
  if (Math.abs(det) < 1e-6) return null
  const u = (l1.b * l2.c - l2.b * l1.c) / det
  const v = (l2.a * l1.c - l1.a * l2.c) / det
  if (!Number.isFinite(u) || !Number.isFinite(v)) return null
  return { u, v }
}

/** Order 4 corners clockwise in screen coordinates (+u right, +v down): TL, TR, BR, BL */
export function orderCornersClockwise(
  raw: readonly [ImagePoint, ImagePoint, ImagePoint, ImagePoint],
): [ImagePoint, ImagePoint, ImagePoint, ImagePoint] {
  const cx = (raw[0].u + raw[1].u + raw[2].u + raw[3].u) / 4
  const cy = (raw[0].v + raw[1].v + raw[2].v + raw[3].v) / 4

  // Sort by screen angle clockwise: atan2(v - cy, u - cx) increases clockwise in screen coords (+v down)
  const sorted = [...raw].sort(
    (a, b) => Math.atan2(a.v - cy, a.u - cx) - Math.atan2(b.v - cy, b.u - cx),
  )

  // Rotate array so index 0 is Top-Left (smallest u + v)
  let tlIdx = 0
  let bestSum = Number.POSITIVE_INFINITY
  for (let i = 0; i < 4; i++) {
    const s = sorted[i]!.u + sorted[i]!.v
    if (s < bestSum) {
      bestSum = s
      tlIdx = i
    }
  }

  return [
    sorted[tlIdx]!,
    sorted[(tlIdx + 1) % 4]!,
    sorted[(tlIdx + 2) % 4]!,
    sorted[(tlIdx + 3) % 4]!,
  ]
}

/**
 * Refine initial 4 quad corners by fitting straight rail lines to the boundary pixels along each edge
 * (skipping pocket notches near corners) and intersecting adjacent rails.
 */
function refineQuadByRailLines(
  boundaryPts: ImagePoint[],
  initial: [ImagePoint, ImagePoint, ImagePoint, ImagePoint],
  imgW: number,
  imgH: number,
): [ImagePoint, ImagePoint, ImagePoint, ImagePoint] {
  const edgeBuckets: ImagePoint[][] = [[], [], [], []]
  const diag = Math.hypot(imgW, imgH)
  const maxBand = Math.max(6, diag * 0.025)

  for (const p of boundaryPts) {
    let bestEdge = -1
    let bestD = maxBand
    for (let e = 0; e < 4; e++) {
      const a = initial[e]!
      const b = initial[(e + 1) % 4]!
      const dx = b.u - a.u
      const dy = b.v - a.v
      const lenSq = dx * dx + dy * dy
      if (lenSq < 1e-4) continue
      const t = ((p.u - a.u) * dx + (p.v - a.v) * dy) / lenSq
      // Skip outer 12% near corners where pocket cutouts curve inward
      if (t < 0.12 || t > 0.88) continue
      const projU = a.u + t * dx
      const projV = a.v + t * dy
      const d = Math.hypot(p.u - projU, p.v - projV)
      if (d < bestD) {
        bestD = d
        bestEdge = e
      }
    }
    if (bestEdge >= 0) {
      edgeBuckets[bestEdge]!.push(p)
    }
  }

  const lines: (Line2D | null)[] = edgeBuckets.map((pts) => {
    if (pts.length < 8) return null
    const l0 = fitLineTotalLeastSquares(pts)
    if (!l0) return null
    // Trim outliers (e.g. middle pocket notch!) by keeping inliers within 60th percentile distance
    const dists = pts.map((p) => linePointDist(l0, p))
    const sortedD = [...dists].sort((a, b) => a - b)
    const cutoff = Math.max(2.0, sortedD[Math.floor(sortedD.length * 0.65)]! * 1.5)
    const inliers = pts.filter((_, i) => dists[i]! <= cutoff)
    return inliers.length >= 6 ? fitLineTotalLeastSquares(inliers) : l0
  })

  const refined: ImagePoint[] = [...initial]
  const maxShift = diag * 0.1

  for (let i = 0; i < 4; i++) {
    const prevLine = lines[(i + 3) % 4]
    const nextLine = lines[i]
    if (!prevLine || !nextLine) continue
    const inter = intersectLines(prevLine, nextLine)
    if (!inter) continue
    if (
      inter.u >= -imgW * 0.04 &&
      inter.u <= imgW * 1.04 &&
      inter.v >= -imgH * 0.04 &&
      inter.v <= imgH * 1.04 &&
      distPt(inter, initial[i]!) <= maxShift
    ) {
      refined[i] = {
        u: Math.max(0, Math.min(imgW - 1, inter.u)),
        v: Math.max(0, Math.min(imgH - 1, inter.v)),
      }
    }
  }

  return orderCornersClockwise(refined as [ImagePoint, ImagePoint, ImagePoint, ImagePoint])
}

/**
 * Detect the 4 playing-surface corners of a pool table from an RGBA image.
 * Works across green, tournament blue, teal, red, or grey cloth.
 */
export function detectTableCorners(img: RgbaImage): DetectedTableResult | null {
  const { width: w, height: h, data } = img
  if (w < 32 || h < 32) return null

  // 1. Sample central region to identify dominant pool cloth color
  const hueBins = new Float64Array(36)
  const satPixels: { h: number; s: number; v: number }[] = []
  const neutralValues: number[] = []

  const x0 = Math.floor(w * 0.2)
  const x1 = Math.floor(w * 0.8)
  const y0 = Math.floor(h * 0.24)
  const y1 = Math.floor(h * 0.82)
  const sampleStep = Math.max(1, Math.floor(Math.min(w, h) / 140))

  for (let y = y0; y < y1; y += sampleStep) {
    for (let x = x0; x < x1; x += sampleStep) {
      const idx = (y * w + x) * 4
      const hsv = rgbToHsv(data[idx]!, data[idx + 1]!, data[idx + 2]!)
      if (hsv.v < 0.1 || hsv.v > 0.92) continue
      if (hsv.s >= 0.18) {
        const bin = Math.floor(hsv.h / 10) % 36
        hueBins[bin]! += 1
        satPixels.push(hsv)
      } else {
        neutralValues.push(hsv.v)
      }
    }
  }

  let bestBin = 0
  let bestBinScore = -1
  for (let b = 0; b < 36; b++) {
    const score = hueBins[(b + 35) % 36]! + hueBins[b]! * 1.4 + hueBins[(b + 1) % 36]!
    if (score > bestBinScore) {
      bestBinScore = score
      bestBin = b
    }
  }

  const isColoredCloth = satPixels.length >= 25 && bestBinScore >= 12
  let clothH = bestBin * 10 + 5
  let clothS = 0.5
  let clothV = 0.4

  if (isColoredCloth) {
    const cluster = satPixels.filter((p) => hueDist(p.h, clothH) <= 22)
    if (cluster.length < 15) return null
    clothH = circularMedianHue(cluster.map((p) => p.h))
    clothS = median(cluster.map((p) => p.s))
    clothV = median(cluster.map((p) => p.v))
  } else if (neutralValues.length >= 25) {
    clothS = 0.08
    clothV = median(neutralValues)
  } else {
    return null
  }

  // 2. Build binary cloth mask
  const totalPx = w * h
  const mask = new Uint8Array(totalPx)
  const minClothS = Math.max(0.14, clothS * 0.4)

  for (let i = 0; i < totalPx; i++) {
    const idx = i * 4
    const hsv = rgbToHsv(data[idx]!, data[idx + 1]!, data[idx + 2]!)
    if (isColoredCloth) {
      if (
        hsv.v >= 0.08 &&
        hsv.v <= 0.94 &&
        hsv.s >= minClothS &&
        hueDist(hsv.h, clothH) <= 27
      ) {
        mask[i] = 1
      }
    } else {
      if (hsv.s <= 0.22 && Math.abs(hsv.v - clothV) <= 0.2) {
        mask[i] = 1
      }
    }
  }

  // 3. Connected components to find the largest cloth region near the centre
  const labels = new Int32Array(totalPx)
  let nextLabel = 1
  const queue = new Int32Array(totalPx)
  let bestLabel = 0
  let bestScore = 0
  let bestCount = 0

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const start = y * w + x
      if (mask[start] !== 1 || labels[start] !== 0) continue

      const label = nextLabel++
      let qHead = 0
      let qTail = 0
      queue[qTail++] = start
      labels[start] = label
      let count = 0
      let centralCount = 0

      while (qHead < qTail) {
        const cur = queue[qHead++]!
        count++
        const cx = cur % w
        const cy = (cur - cx) / w
        if (cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1) {
          centralCount++
        }

        if (cx > 0 && mask[cur - 1] === 1 && labels[cur - 1] === 0) {
          labels[cur - 1] = label
          queue[qTail++] = cur - 1
        }
        if (cx + 1 < w && mask[cur + 1] === 1 && labels[cur + 1] === 0) {
          labels[cur + 1] = label
          queue[qTail++] = cur + 1
        }
        if (cy > 0 && mask[cur - w] === 1 && labels[cur - w] === 0) {
          labels[cur - w] = label
          queue[qTail++] = cur - w
        }
        if (cy + 1 < h && mask[cur + w] === 1 && labels[cur + w] === 0) {
          labels[cur + w] = label
          queue[qTail++] = cur + w
        }
      }

      // Strongly prefer a large component occupying the central view
      const compScore = count + centralCount * 1.5
      if (compScore > bestScore) {
        bestScore = compScore
        bestLabel = label
        bestCount = count
      }
    }
  }

  const coverage = bestCount / totalPx
  if (bestLabel === 0 || coverage < 0.04) return null

  // 4. Collect outer boundary points of the winning cloth component
  const boundary: ImagePoint[] = []
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x
      if (labels[p] !== bestLabel) continue
      if (
        labels[p - 1] !== bestLabel ||
        labels[p + 1] !== bestLabel ||
        labels[p - w] !== bestLabel ||
        labels[p + w] !== bestLabel
      ) {
        boundary.push({ u: x, v: y })
      }
    }
  }
  // Also include image-edge pixels belonging to the component
  for (let x = 0; x < w; x++) {
    if (labels[x] === bestLabel) boundary.push({ u: x, v: 0 })
    if (labels[(h - 1) * w + x] === bestLabel) boundary.push({ u: x, v: h - 1 })
  }
  for (let y = 1; y < h - 1; y++) {
    if (labels[y * w] === bestLabel) boundary.push({ u: 0, v: y })
    if (labels[y * w + (w - 1)] === bestLabel) boundary.push({ u: w - 1, v: y })
  }

  const hull = convexHull(boundary)
  const rawQuad = findMaxAreaQuad(hull)
  if (!rawQuad) return null

  const orderedInitial = orderCornersClockwise(rawQuad)
  const refined = refineQuadByRailLines(boundary, orderedInitial, w, h)

  // 5. Estimate side vs end view from quad proportions and perspective taper
  const topW = distPt(refined[0], refined[1])
  const botW = distPt(refined[3], refined[2])
  const leftH = distPt(refined[0], refined[3])
  const rightH = distPt(refined[1], refined[2])
  const avgW = (topW + botW) / 2
  const avgH = (leftH + rightH) / 2
  const taper = Math.max(topW, botW) / Math.max(1, Math.min(topW, botW))

  // End-view photos show a strongly tapered trapezoid or a tall vertical span relative to top rail
  const isEndView = avgH > topW * 0.85 || (taper > 1.55 && avgH > avgW * 0.58)
  const suggestedViewMode: PhotoViewMode = isEndView ? 'end' : 'side'

  return {
    corners: refined,
    suggestedViewMode,
    clothCoverage: coverage,
  }
}

const WARP_W = 600
const WARP_H = 300
/** Pool ball radius in the 600x300 warped bird's-eye table image (~6.75 px) */
const WARP_BALL_R_PX = (BALL_RADIUS / (2 * HALF_LENGTH)) * WARP_W

function sampleBilinear(
  img: RgbaImage,
  u: number,
  v: number,
): [number, number, number] {
  const x0 = Math.max(0, Math.min(img.width - 1, Math.floor(u)))
  const y0 = Math.max(0, Math.min(img.height - 1, Math.floor(v)))
  const x1 = Math.min(img.width - 1, x0 + 1)
  const y1 = Math.min(img.height - 1, y0 + 1)
  const fx = Math.max(0, Math.min(1, u - x0))
  const fy = Math.max(0, Math.min(1, v - y0))

  const i00 = (y0 * img.width + x0) * 4
  const i10 = (y0 * img.width + x1) * 4
  const i01 = (y1 * img.width + x0) * 4
  const i11 = (y1 * img.width + x1) * 4
  const d = img.data

  const w00 = (1 - fx) * (1 - fy)
  const w10 = fx * (1 - fy)
  const w01 = (1 - fx) * fy
  const w11 = fx * fy

  return [
    d[i00]! * w00 + d[i10]! * w10 + d[i01]! * w01 + d[i11]! * w11,
    d[i00 + 1]! * w00 + d[i10 + 1]! * w10 + d[i01 + 1]! * w01 + d[i11 + 1]! * w11,
    d[i00 + 2]! * w00 + d[i10 + 2]! * w10 + d[i01 + 2]! * w01 + d[i11 + 2]! * w11,
  ]
}

interface RawBlob {
  cx: number
  cy: number
  area: number
  pixels: number[]
}

/**
 * Score how well a detected ball's color features match each 9-ball / 10-ball BallId (lower = better).
 */
function colorMatchCost(
  ballId: BallId,
  whiteFrac: number,
  darkFrac: number,
  coloredFrac: number,
  ballH: number,
  ballS: number,
  ballV: number,
): number {
  if (ballId === 'cue') {
    if (whiteFrac >= 0.45 && coloredFrac < 0.28 && darkFrac < 0.15) {
      return (1 - whiteFrac) * 18 + coloredFrac * 45
    }
    return 120 + (1 - whiteFrac) * 80 + coloredFrac * 100
  }

  if (ballId === 8) {
    if (darkFrac >= 0.35 && whiteFrac < 0.35) {
      return (1 - darkFrac) * 25 + ballV * 40
    }
    return 115 + (1 - darkFrac) * 90
  }

  // Colored balls (solids 1-7 & stripes 9-10)
  if (coloredFrac < 0.12) {
    return 140
  }

  const stripePenalty = (expectsStripe: boolean) => {
    if (expectsStripe) {
      // Stripes (9, 10) usually show 22%..65% white plus colored band
      if (whiteFrac >= 0.22) return Math.abs(whiteFrac - 0.42) * 18
      return 32 + (0.22 - whiteFrac) * 90
    }
    // Solids (1..7) have less white (just specular highlight + tiny number circle)
    if (whiteFrac <= 0.26) return whiteFrac * 12
    return 24 + (whiteFrac - 0.26) * 85
  }

  switch (ballId) {
    case 1: // Yellow solid
      return hueDist(ballH, 52) * 1.3 + stripePenalty(false) + (ballV < 0.45 ? 30 : 0)
    case 9: // Yellow stripe
      return hueDist(ballH, 52) * 1.3 + stripePenalty(true) + (ballV < 0.45 ? 30 : 0)
    case 2: // Blue solid
      return hueDist(ballH, 224) * 1.2 + stripePenalty(false)
    case 10: // Blue stripe
      return hueDist(ballH, 224) * 1.2 + stripePenalty(true)
    case 3: // Bright red solid
      return (
        hueDist(ballH, 2) * 1.35 +
        stripePenalty(false) +
        (ballV < 0.42 ? 25 : 0) +
        (ballS < 0.4 ? 18 : 0)
      )
    case 4: // Purple / pink solid
      return hueDist(ballH, 285) * 1.15 + stripePenalty(false)
    case 5: // Orange solid
      return hueDist(ballH, 25) * 1.35 + stripePenalty(false) + (ballV < 0.42 ? 22 : 0)
    case 6: // Dark green solid
      return hueDist(ballH, 138) * 1.25 + stripePenalty(false)
    case 7: // Maroon / brown solid
      return (
        hueDist(ballH, 10) * 1.25 +
        stripePenalty(false) +
        Math.abs(ballV - 0.36) * 45
      )
  }
}

/**
 * Warp the table surface inside `corners` to a flat top-down 600x300 bird's-eye view,
 * detect every pool ball on the cloth, and classify their 9-ball / 10-ball numbers by color.
 */
export function detectBallsInQuad(
  img: RgbaImage,
  corners: readonly [ImagePoint, ImagePoint, ImagePoint, ImagePoint],
  viewMode: PhotoViewMode,
  quarterTurns = 0,
  mirrorX = false,
): DetectedBall[] {
  const dst = getCornerTargets(viewMode, quarterTurns, mirrorX)
  const H = computeHomography(corners, dst)
  if (!H) return []
  const HInv = invertHomography(H)
  if (!HInv) return []

  // 1. Warp playing surface into flat 600x300 top-down RGB image
  const warpRgb = new Uint8ClampedArray(WARP_W * WARP_H * 3)
  for (let py = 0; py < WARP_H; py++) {
    // py = 0 -> +HALF_WIDTH (top rail), py = WARP_H - 1 -> -HALF_WIDTH (bottom rail)
    const tableY = HALF_WIDTH - ((py + 0.5) / WARP_H) * (2 * HALF_WIDTH)
    for (let px = 0; px < WARP_W; px++) {
      const tableX = -HALF_LENGTH + ((px + 0.5) / WARP_W) * (2 * HALF_LENGTH)
      const uv = projectTablePointToImage(HInv, { x: tableX, y: tableY })
      const off = (py * WARP_W + px) * 3
      if (!uv) continue
      const [r, g, b] = sampleBilinear(img, uv.u, uv.v)
      warpRgb[off] = r
      warpRgb[off + 1] = g
      warpRgb[off + 2] = b
    }
  }

  // 2. Measure exact cloth RGB & HSV inside the warped playing surface (excluding rails/pockets)
  const rSamples: number[] = []
  const gSamples: number[] = []
  const bSamples: number[] = []
  for (let py = 18; py < WARP_H - 18; py += 4) {
    for (let px = 18; px < WARP_W - 18; px += 4) {
      const off = (py * WARP_W + px) * 3
      rSamples.push(warpRgb[off]!)
      gSamples.push(warpRgb[off + 1]!)
      bSamples.push(warpRgb[off + 2]!)
    }
  }
  const clothR = median(rSamples)
  const clothG = median(gSamples)
  const clothB = median(bSamples)
  const clothHsv = rgbToHsv(clothR, clothG, clothB)

  // Estimate cloth color spread (MAD) so lighting noise doesn't create false balls
  const devSamples: number[] = []
  for (let i = 0; i < rSamples.length; i++) {
    const d = Math.hypot(
      rSamples[i]! - clothR,
      gSamples[i]! - clothG,
      bSamples[i]! - clothB,
    )
    devSamples.push(d)
  }
  const clothSpread = median(devSamples)
  const rgbThresh = Math.max(44, Math.min(92, clothSpread * 3.2 + 24))

  // Precompute warped pocket centers to mask out black pocket holes
  const pocketZones = POCKETS.map((p) => ({
    px: ((p.center.x + HALF_LENGTH) / (2 * HALF_LENGTH)) * WARP_W,
    py: ((HALF_WIDTH - p.center.y) / (2 * HALF_WIDTH)) * WARP_H,
    rSq: Math.pow(p.isCorner ? 22 : 18, 2),
  }))

  // 3. Build foreground mask of non-cloth pixels (balls!)
  const fg = new Uint8Array(WARP_W * WARP_H)
  for (let py = 3; py < WARP_H - 3; py++) {
    for (let px = 3; px < WARP_W - 3; px++) {
      // Skip pocket mouths
      let inPocket = false
      for (const pz of pocketZones) {
        const dx = px - pz.px
        const dy = py - pz.py
        if (dx * dx + dy * dy <= pz.rSq) {
          inPocket = true
          break
        }
      }
      if (inPocket) continue

      const off = (py * WARP_W + px) * 3
      const r = warpRgb[off]!
      const g = warpRgb[off + 1]!
      const b = warpRgb[off + 2]!
      const hsv = rgbToHsv(r, g, b)

      const dRgb = Math.hypot(r - clothR, g - clothG, b - clothB)
      const dHue = hueDist(hsv.h, clothHsv.h)
      const isClothShadow =
        clothHsv.s >= 0.18 &&
        hsv.s >= clothHsv.s * 0.48 &&
        dHue <= 20 &&
        hsv.v > 0.14 &&
        hsv.v < clothHsv.v * 1.18

      if (isClothShadow) continue

      const isBrightWhite = hsv.v >= 0.72 && hsv.s <= 0.25 && clothHsv.v < 0.78
      const isVeryDark = hsv.v <= 0.14 && clothHsv.v > 0.22
      const isStrongHueDiff = clothHsv.s >= 0.18 && hsv.s >= 0.25 && dHue >= 28 && hsv.v >= 0.16

      if (dRgb >= rgbThresh || isBrightWhite || isVeryDark || isStrongHueDiff) {
        fg[py * WARP_W + px] = 1
      }
    }
  }

  // 4. Connected components -> candidate ball blobs
  const labels = new Int32Array(WARP_W * WARP_H)
  const queue = new Int32Array(WARP_W * WARP_H)
  let nextLabel = 1
  const rawBlobs: RawBlob[] = []

  const idealArea = Math.PI * WARP_BALL_R_PX * WARP_BALL_R_PX // ~143 px^2
  const minArea = Math.round(idealArea * 0.22) // ~31 px^2
  const maxArea = Math.round(idealArea * 6.5) // allows small touching clusters before split

  for (let py = 3; py < WARP_H - 3; py++) {
    for (let px = 3; px < WARP_W - 3; px++) {
      const start = py * WARP_W + px
      if (fg[start] !== 1 || labels[start] !== 0) continue

      const label = nextLabel++
      let qHead = 0
      let qTail = 0
      queue[qTail++] = start
      labels[start] = label

      const pixels: number[] = []
      let sumX = 0
      let sumY = 0
      let minX = px
      let maxX = px
      let minY = py
      let maxY = py

      while (qHead < qTail) {
        const cur = queue[qHead++]!
        pixels.push(cur)
        const cx = cur % WARP_W
        const cy = (cur - cx) / WARP_W
        sumX += cx
        sumY += cy
        if (cx < minX) minX = cx
        if (cx > maxX) maxX = cx
        if (cy < minY) minY = cy
        if (cy > maxY) maxY = cy

        if (cx > 0 && fg[cur - 1] === 1 && labels[cur - 1] === 0) {
          labels[cur - 1] = label
          queue[qTail++] = cur - 1
        }
        if (cx + 1 < WARP_W && fg[cur + 1] === 1 && labels[cur + 1] === 0) {
          labels[cur + 1] = label
          queue[qTail++] = cur + 1
        }
        if (cy > 0 && fg[cur - WARP_W] === 1 && labels[cur - WARP_W] === 0) {
          labels[cur - WARP_W] = label
          queue[qTail++] = cur - WARP_W
        }
        if (cy + 1 < WARP_H && fg[cur + WARP_W] === 1 && labels[cur + WARP_W] === 0) {
          labels[cur + WARP_W] = label
          queue[qTail++] = cur + WARP_W
        }
      }

      const area = pixels.length
      if (area < minArea || area > maxArea) continue

      const bw = maxX - minX + 1
      const bh = maxY - minY + 1
      const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh))
      // Reject thin lines (cue stick, chalk streak, rail edge artifact)
      if (aspect > 3.2) continue
      if (bw > WARP_BALL_R_PX * 7 || bh > WARP_BALL_R_PX * 7) continue

      // If two balls are touching (large & elongated), split into two ball centers along major axis
      if (area > idealArea * 1.75 && aspect >= 1.45 && area <= idealArea * 3.6) {
        const cx = sumX / area
        const cy = sumY / area
        let sxx = 0
        let sxy = 0
        let syy = 0
        for (const p of pixels) {
          const dx = (p % WARP_W) - cx
          const dy = Math.floor(p / WARP_W) - cy
          sxx += dx * dx
          sxy += dx * dy
          syy += dy * dy
        }
        const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy)
        const dirX = Math.cos(ang)
        const dirY = Math.sin(ang)
        const leftPx: number[] = []
        const rightPx: number[] = []
        let lx = 0
        let ly = 0
        let rx = 0
        let ry = 0
        for (const p of pixels) {
          const px2 = p % WARP_W
          const py2 = Math.floor(p / WARP_W)
          if ((px2 - cx) * dirX + (py2 - cy) * dirY < 0) {
            leftPx.push(p)
            lx += px2
            ly += py2
          } else {
            rightPx.push(p)
            rx += px2
            ry += py2
          }
        }
        if (leftPx.length >= minArea && rightPx.length >= minArea) {
          rawBlobs.push({
            cx: lx / leftPx.length,
            cy: ly / leftPx.length,
            area: leftPx.length,
            pixels: leftPx,
          })
          rawBlobs.push({
            cx: rx / rightPx.length,
            cy: ry / rightPx.length,
            area: rightPx.length,
            pixels: rightPx,
          })
          continue
        }
      }

      rawBlobs.push({
        cx: sumX / area,
        cy: sumY / area,
        area,
        pixels,
      })
    }
  }

  // Merge detections closer than 1.45 * ball radius (e.g. a stripe ball split into two halves)
  rawBlobs.sort((a, b) => b.area - a.area)
  const mergedBlobs: RawBlob[] = []
  const minSep = WARP_BALL_R_PX * 1.45
  for (const blob of rawBlobs) {
    const existing = mergedBlobs.find((m) => Math.hypot(m.cx - blob.cx, m.cy - blob.cy) < minSep)
    if (existing) {
      const totalA = existing.area + blob.area
      existing.cx = (existing.cx * existing.area + blob.cx * blob.area) / totalA
      existing.cy = (existing.cy * existing.area + blob.cy * blob.area) / totalA
      existing.area = totalA
      existing.pixels.push(...blob.pixels)
    } else {
      mergedBlobs.push(blob)
    }
  }

  // Limit to at most 11 strongest blobs (cue + 1..10)
  const candidates = mergedBlobs.slice(0, ALL_BALL_IDS.length)
  if (candidates.length === 0) return []

  // 5. Extract color features inside each ball's core disc and build global assignment matrix
  interface PairCost {
    blobIdx: number
    ballId: BallId
    cost: number
  }
  const pairCosts: PairCost[] = []

  const coreR = WARP_BALL_R_PX * 0.85
  const coreRSq = coreR * coreR

  for (let bi = 0; bi < candidates.length; bi++) {
    const blob = candidates[bi]!
    let total = 0
    let whiteCount = 0
    let darkCount = 0
    const hues: number[] = []
    const sats: number[] = []
    const vals: number[] = []

    const xMin = Math.max(0, Math.floor(blob.cx - coreR))
    const xMax = Math.min(WARP_W - 1, Math.ceil(blob.cx + coreR))
    const yMin = Math.max(0, Math.floor(blob.cy - coreR))
    const yMax = Math.min(WARP_H - 1, Math.ceil(blob.cy + coreR))

    for (let y = yMin; y <= yMax; y++) {
      for (let x = xMin; x <= xMax; x++) {
        if ((x - blob.cx) * (x - blob.cx) + (y - blob.cy) * (y - blob.cy) > coreRSq) continue
        const off = (y * WARP_W + x) * 3
        const r = warpRgb[off]!
        const g = warpRgb[off + 1]!
        const b = warpRgb[off + 2]!
        const hsv = rgbToHsv(r, g, b)
        total++
        if (hsv.v >= 0.7 && hsv.s <= 0.25) {
          whiteCount++
        } else if (hsv.v <= 0.2) {
          darkCount++
        } else if (hsv.s >= 0.2) {
          // Ignore cloth bleed pixels inside the disc
          const dRgb = Math.hypot(r - clothR, g - clothG, b - clothB)
          if (dRgb >= 26 || hueDist(hsv.h, clothHsv.h) >= 20) {
            hues.push(hsv.h)
            sats.push(hsv.s)
            vals.push(hsv.v)
          }
        }
      }
    }

    const denom = Math.max(1, total)
    const whiteFrac = whiteCount / denom
    const darkFrac = darkCount / denom
    const coloredFrac = hues.length / denom
    const ballH = circularMedianHue(hues)
    const ballS = median(sats)
    const ballV = median(vals)

    for (const ballId of ALL_BALL_IDS) {
      const cost = colorMatchCost(ballId, whiteFrac, darkFrac, coloredFrac, ballH, ballS, ballV)
      pairCosts.push({ blobIdx: bi, ballId, cost })
    }
  }

  // Greedy unique assignment sorted by lowest cost
  pairCosts.sort((a, b) => a.cost - b.cost)
  const usedBlobs = new Set<number>()
  const usedIds = new Set<BallId>()
  const results: DetectedBall[] = []

  for (const pair of pairCosts) {
    if (usedBlobs.has(pair.blobIdx) || usedIds.has(pair.ballId)) continue
    usedBlobs.add(pair.blobIdx)
    usedIds.add(pair.ballId)

    const blob = candidates[pair.blobIdx]!
    const tablePoint: Point = {
      x: -HALF_LENGTH + ((blob.cx + 0.5) / WARP_W) * (2 * HALF_LENGTH),
      y: HALF_WIDTH - ((blob.cy + 0.5) / WARP_H) * (2 * HALF_WIDTH),
    }
    const imagePoint = projectTablePointToImage(HInv, tablePoint)
    if (!imagePoint) continue

    const confidence = Math.max(0.1, Math.min(1, 1 - pair.cost / 120))
    results.push({
      id: pair.ballId,
      imagePoint,
      tablePoint,
      confidence,
    })
  }

  // Sort results cleanly: cue first, then numeric 1..10
  results.sort((a, b) => {
    if (a.id === 'cue') return -1
    if (b.id === 'cue') return 1
    return a.id - b.id
  })

  return results
}

/**
 * Browser helper: render an HTMLImageElement onto a downscaled offscreen canvas
 * and extract its RgbaImage along with the scale factor back to natural image pixels.
 */
export function extractRgbaFromImageElement(
  img: HTMLImageElement,
  maxDimension = 640,
): { rgba: RgbaImage; scaleToNatural: number } | null {
  const natW = img.naturalWidth
  const natH = img.naturalHeight
  if (natW <= 0 || natH <= 0) return null

  const scale = Math.min(1, maxDimension / Math.max(natW, natH))
  const w = Math.max(1, Math.round(natW * scale))
  const h = Math.max(1, Math.round(natH * scale))

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(img, 0, 0, w, h)
  const imageData = ctx.getImageData(0, 0, w, h)
  return {
    rgba: { width: w, height: h, data: imageData.data },
    scaleToNatural: natW / w,
  }
}
