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
  mapImagePointToTable,
  projectTablePointToImage,
  type HomographyMatrix,
  type ImagePoint,
  type PhotoViewMode,
} from './homography'

export type PhotoGameMode = '9ball' | '10ball'

export const NINE_BALL_IDS: readonly BallId[] = ['cue', 1, 2, 3, 4, 5, 6, 7, 8, 9]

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
 */
function findMaxAreaQuad(hull: ImagePoint[]): [ImagePoint, ImagePoint, ImagePoint, ImagePoint] | null {
  const n = hull.length
  if (n < 4) return null

  const step = n > 120 ? Math.ceil(n / 120) : 1
  const pts: ImagePoint[] = []
  for (let i = 0; i < n; i += step) pts.push(hull[i]!)
  const m = pts.length
  if (m < 4) return null

  let bestArea = -1
  let bestQuad: [number, number, number, number] = [0, 1, 2, 3]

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

function lineFromPoints(p1: ImagePoint, p2: ImagePoint): Line2D | null {
  const dx = p2.u - p1.u
  const dy = p2.v - p1.v
  const len = Math.hypot(dx, dy)
  if (len < 1e-6) return null
  const a = -dy / len
  const b = dx / len
  const c = -(a * p1.u + b * p1.v)
  return { a, b, c }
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

  const theta = 0.5 * Math.atan2(2 * suv, suu - svv)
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

  const sorted = [...raw].sort(
    (a, b) => Math.atan2(a.v - cy, a.u - cx) - Math.atan2(b.v - cy, b.u - cx),
  )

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
 * (skipping pocket notches near corners & side pockets) and intersecting adjacent rails.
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
      // Skip outer 13% near corners where pocket cutouts curve inward, plus mid-rail side pocket notch
      if (t < 0.13 || t > 0.87 || (t > 0.44 && t < 0.56)) continue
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
    const dists = pts.map((p) => linePointDist(l0, p))
    const sortedD = [...dists].sort((a, b) => a - b)
    const cutoff = Math.max(1.8, sortedD[Math.floor(sortedD.length * 0.55)]! * 1.45)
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

/**
 * On real pool tables where the cushions are covered in the exact same cloth as the bed,
 * the cloth mask extends onto the outer cushion tops. Scan perpendicular inward rays along each
 * edge to detect the sharp continuous dark shadow crease along the inner cushion nose, and snap
 * those rails inward onto the true playing surface.
 *
 * On flat synthetic images or tables with contrasting rails (no parallel inward crease), leaves
 * the edge untouched.
 */
function snapEdgesToCushionNose(
  img: RgbaImage,
  quad: [ImagePoint, ImagePoint, ImagePoint, ImagePoint],
  clothH: number,
  clothV: number,
  isColoredCloth: boolean,
): [ImagePoint, ImagePoint, ImagePoint, ImagePoint] {
  const qcx = (quad[0].u + quad[1].u + quad[2].u + quad[3].u) / 4
  const qcy = (quad[0].v + quad[1].v + quad[2].v + quad[3].v) / 4

  const edgeLines: (Line2D | null)[] = []

  for (let e = 0; e < 4; e++) {
    const a = quad[e]!
    const b = quad[(e + 1) % 4]!
    const oppA = quad[(e + 2) % 4]!
    const oppB = quad[(e + 3) % 4]!

    const baseLine = lineFromPoints(a, b)
    if (!baseLine) {
      edgeLines.push(null)
      continue
    }

    const dx = b.u - a.u
    const dy = b.v - a.v
    const edgeLen = Math.hypot(dx, dy)
    if (edgeLen < 20) {
      edgeLines.push(baseLine)
      continue
    }

    // Inward unit normal pointing toward quad center
    let nx = -dy / edgeLen
    let ny = dx / edgeLen
    const midU = (a.u + b.u) * 0.5
    const midV = (a.v + b.v) * 0.5
    if (nx * (qcx - midU) + ny * (qcy - midV) < 0) {
      nx = -nx
      ny = -ny
    }

    const oppMidU = (oppA.u + oppB.u) * 0.5
    const oppMidV = (oppA.v + oppB.v) * 0.5
    const spanAcross = Math.abs((oppMidU - midU) * nx + (oppMidV - midV) * ny)
    const maxScan = Math.max(8, Math.min(48, Math.round(spanAcross * 0.095)))

    const creasePts: ImagePoint[] = []
    const rayCount = 34
    let testedRays = 0

    for (let rIdx = 0; rIdx < rayCount; rIdx++) {
      const t = 0.14 + (rIdx / (rayCount - 1)) * 0.72
      // Skip side pocket opening near the middle of the rail
      if (t > 0.43 && t < 0.57) continue
      testedRays++

      const startU = a.u + dx * t
      const startV = a.v + dy * t

      const vs: number[] = []
      const isClothLike: boolean[] = []
      for (let d = 0; d <= maxScan; d++) {
        const pu = startU + nx * d
        const pv = startV + ny * d
        if (pu < 0 || pu >= img.width - 1 || pv < 0 || pv >= img.height - 1) {
          vs.push(0)
          isClothLike.push(false)
          continue
        }
        const [rr, gg, bb] = sampleBilinear(img, pu, pv)
        const hsv = rgbToHsv(rr, gg, bb)
        vs.push(hsv.v)
        const okCloth = isColoredCloth
          ? hsv.s >= 0.25 && hueDist(hsv.h, clothH) <= 28
          : hsv.s <= 0.25
        isClothLike.push(okCloth)
      }

      // Cushion nose crease sits strictly inside the outer blue rail (d >= 3) and before bed cloth recovers
      let minD = -1
      let minV = 2
      for (let d = 3; d <= maxScan - 5; d++) {
        if (!isClothLike[d]) continue
        if (vs[d]! < minV) {
          minV = vs[d]!
          minD = d
        }
      }
      if (minD < 0) continue

      // Measure bright outer cushion top before the crease and bright playing bed after the crease
      let outerMaxV = 0
      for (let d = 0; d < minD; d++) {
        if (isClothLike[d] && vs[d]! > outerMaxV) outerMaxV = vs[d]!
      }
      const innerVals: number[] = []
      for (let d = minD + 2; d <= Math.min(maxScan, minD + 9); d++) {
        if (isClothLike[d]) innerVals.push(vs[d]!)
      }
      if (innerVals.length < 3) continue
      const innerV = median(innerVals)

      const dropFromOuter = outerMaxV - minV
      const riseToInner = innerV - minV
      // Cushion nose bevel also deepens cloth saturation right in the shadow crease
      const [minR, minG, minB] = sampleBilinear(img, startU + nx * minD, startV + ny * minD)
      const minS = rgbToHsv(minR, minG, minB).s
      const [outR, outG, outB] = sampleBilinear(
        img,
        startU + nx * Math.max(1, minD - 6),
        startV + ny * Math.max(1, minD - 6),
      )
      const outS = rgbToHsv(outR, outG, outB).s
      const satBoost = Math.max(0, minS - outS)
      const creaseStrength = dropFromOuter + 0.5 * riseToInner + 0.45 * satBoost

      if (
        dropFromOuter >= 0.06 &&
        riseToInner >= 0.035 &&
        creaseStrength >= 0.12 &&
        innerV >= clothV * 0.74 &&
        outerMaxV >= clothV * 0.72
      ) {
        // Snap right to the inner lip where the dark shadow meets the bright playing bed
        creasePts.push({
          u: startU + nx * (minD + 0.75),
          v: startV + ny * (minD + 0.75),
        })
      }
    }

    if (creasePts.length >= Math.max(8, Math.ceil(testedRays * 0.42))) {
      const l0 = fitLineTotalLeastSquares(creasePts)
      if (l0) {
        const dists = creasePts.map((p) => linePointDist(l0, p))
        const sortedD = [...dists].sort((x, y) => x - y)
        const medErr = sortedD[Math.floor(sortedD.length * 0.5)]!
        if (medErr <= 3.0) {
          const cutoff = Math.max(2.0, medErr * 2.0)
          const inliers = creasePts.filter((_, i) => dists[i]! <= cutoff)
          const fitted = inliers.length >= 6 ? fitLineTotalLeastSquares(inliers) : l0
          if (fitted) {
            // Confirm fitted line is nearly parallel to the outer rail (within ~10 deg)
            const dot = Math.abs(fitted.a * baseLine.a + fitted.b * baseLine.b)
            if (dot >= 0.98) {
              edgeLines.push(fitted)
              continue
            }
          }
        }
      }
    }

    edgeLines.push(baseLine)
  }

  const snapped: ImagePoint[] = [...quad]
  for (let i = 0; i < 4; i++) {
    const prevLine = edgeLines[(i + 3) % 4]
    const nextLine = edgeLines[i]
    if (!prevLine || !nextLine) continue
    const inter = intersectLines(prevLine, nextLine)
    if (!inter) continue
    if (
      inter.u >= 0 &&
      inter.u <= img.width - 1 &&
      inter.v >= 0 &&
      inter.v <= img.height - 1 &&
      distPt(inter, quad[i]!) <= Math.hypot(img.width, img.height) * 0.09
    ) {
      snapped[i] = inter
    }
  }

  return orderCornersClockwise(snapped as [ImagePoint, ImagePoint, ImagePoint, ImagePoint])
}

/**
 * Detect the 4 playing-surface corners of a pool table from an RGBA image.
 * Works across green, tournament blue, teal, red, or grey cloth.
 */
export function detectTableCorners(img: RgbaImage): DetectedTableResult | null {
  const { width: w, height: h, data } = img
  if (w < 32 || h < 32) return null

  // 1. Sample central region to identify dominant pool cloth color (colored OR neutral grey)
  const hueBins = new Float64Array(36)
  const satPixels: { h: number; s: number; v: number }[] = []
  const neutralPixels: { r: number; g: number; b: number; v: number }[] = []

  const x0 = Math.floor(w * 0.2)
  const x1 = Math.floor(w * 0.8)
  const y0 = Math.floor(h * 0.22)
  const y1 = Math.floor(h * 0.82)
  const sampleStep = Math.max(1, Math.floor(Math.min(w, h) / 140))

  for (let y = y0; y < y1; y += sampleStep) {
    for (let x = x0; x < x1; x += sampleStep) {
      const idx = (y * w + x) * 4
      const r = data[idx]!
      const g = data[idx + 1]!
      const b = data[idx + 2]!
      const hsv = rgbToHsv(r, g, b)
      if (hsv.v < 0.1) continue
      if (hsv.s >= 0.18 && hsv.v <= 0.995) {
        const bin = Math.floor(hsv.h / 10) % 36
        hueBins[bin]! += 1
        satPixels.push(hsv)
      } else if (hsv.s < 0.18 && hsv.v <= 0.92) {
        neutralPixels.push({ r, g, b, v: hsv.v })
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

  // Only treat as colored cloth if the dominant hue cluster actually outweighs neutral grey pixels
  // (prevents colored pool balls on a grey cloth from tricking the detector into colored-cloth mode)
  const isColoredCloth =
    satPixels.length >= 25 &&
    bestBinScore >= 12 &&
    bestBinScore >= neutralPixels.length * 0.45

  let clothH = bestBin * 10 + 5
  let clothS = 0.5
  let clothV = 0.4
  let neutralR = 180
  let neutralG = 180
  let neutralB = 180
  let neutralRgbTol = 26

  if (isColoredCloth) {
    const cluster = satPixels.filter((p) => hueDist(p.h, clothH) <= 22)
    if (cluster.length < 15) return null
    clothH = circularMedianHue(cluster.map((p) => p.h))
    clothS = median(cluster.map((p) => p.s))
    clothV = median(cluster.map((p) => p.v))
  } else if (neutralPixels.length >= 25) {
    clothS = 0.08
    clothV = median(neutralPixels.map((p) => p.v))
    neutralR = median(neutralPixels.map((p) => p.r))
    neutralG = median(neutralPixels.map((p) => p.g))
    neutralB = median(neutralPixels.map((p) => p.b))
    const devs = neutralPixels.map((p) => Math.hypot(p.r - neutralR, p.g - neutralG, p.b - neutralB))
    const mad = median(devs)
    // Tight RGB tolerance keeps uniform grey cloth cleanly inside the dark cushion-nose shadows
    // without bleeding onto warmer grey wood rails or floor
    neutralRgbTol = Math.max(20, Math.min(34, mad * 2.8 + 12))
  } else {
    return null
  }

  // 2. Build binary cloth mask
  const totalPx = w * h
  const mask = new Uint8Array(totalPx)
  const minClothS = Math.max(0.14, clothS * 0.4)

  for (let i = 0; i < totalPx; i++) {
    const idx = i * 4
    const r = data[idx]!
    const g = data[idx + 1]!
    const b = data[idx + 2]!
    const hsv = rgbToHsv(r, g, b)
    if (isColoredCloth) {
      if (
        hsv.v >= 0.08 &&
        hsv.v <= 0.995 &&
        hsv.s >= minClothS &&
        hueDist(hsv.h, clothH) <= 27
      ) {
        mask[i] = 1
      }
    } else {
      const dRgb = Math.hypot(r - neutralR, g - neutralG, b - neutralB)
      if (hsv.s <= 0.16 && dRgb <= neutralRgbTol) {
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
  const railFitted = refineQuadByRailLines(boundary, orderedInitial, w, h)
  const refined = snapEdgesToCushionNose(img, railFitted, clothH, clothV, isColoredCloth)

  // 5. Estimate side vs end view using BOTH actual side-pocket cutout detection and quad geometry
  const topW = distPt(refined[0], refined[1])
  const botW = distPt(refined[3], refined[2])
  const leftH = distPt(refined[0], refined[3])
  const rightH = distPt(refined[1], refined[2])
  const avgW = (topW + botW) / 2
  const avgH = (leftH + rightH) / 2
  const taper = Math.max(topW, botW) / Math.max(1, Math.min(topW, botW))

  // Check for dark side-pocket cutouts right outside each edge midpoint (edges 0=top, 1=right, 2=bottom, 3=left)
  const qcx = (refined[0].u + refined[1].u + refined[2].u + refined[3].u) / 4
  const qcy = (refined[0].v + refined[1].v + refined[2].v + refined[3].v) / 4
  const edgeMidDarkScore = (e: number): number => {
    const a = refined[e]!
    const b = refined[(e + 1) % 4]!
    const dx = b.u - a.u
    const dy = b.v - a.v
    const len = Math.hypot(dx, dy)
    if (len < 20) return 0
    // Outward unit normal pointing AWAY from table center
    let ox = -dy / len
    let oy = dx / len
    const mu = (a.u + b.u) * 0.5
    const mv = (a.v + b.v) * 0.5
    if (ox * (qcx - mu) + oy * (qcy - mv) > 0) {
      ox = -ox
      oy = -oy
    }
    const sampleDarkAt = (tCenter: number) => {
      let dark = 0
      let tot = 0
      for (let dt = -0.03; dt <= 0.03; dt += 0.015) {
        const t = tCenter + dt
        const su = a.u + dx * t
        const sv = a.v + dy * t
        for (let d = 1; d <= 14; d += 2) {
          const pu = su + ox * d
          const pv = sv + oy * d
          if (pu < 0 || pu >= w - 1 || pv < 0 || pv >= h - 1) continue
          const [rr, gg, bb] = sampleBilinear(img, pu, pv)
          const hv = rgbToHsv(rr, gg, bb)
          tot++
          if (hv.v < 0.25) dark++
        }
      }
      return tot > 0 ? dark / tot : 0
    }
    const midDark = sampleDarkAt(0.5)
    const refDark = (sampleDarkAt(0.28) + sampleDarkAt(0.72)) * 0.5
    return Math.max(0, midDark - refDark)
  }

  const sidePocketOnLR = edgeMidDarkScore(1) + edgeMidDarkScore(3)
  const sidePocketOnTB = edgeMidDarkScore(0) + edgeMidDarkScore(2)

  let isEndView: boolean
  if (sidePocketOnLR > sidePocketOnTB + 0.12 && sidePocketOnLR >= 0.16) {
    isEndView = true
  } else if (sidePocketOnTB > sidePocketOnLR + 0.12 && sidePocketOnTB >= 0.16) {
    isEndView = false
  } else {
    isEndView = avgH > topW * 0.76 || (taper > 1.32 && avgH > avgW * 0.62)
  }
  const suggestedViewMode: PhotoViewMode = isEndView ? 'end' : 'side'

  return {
    corners: refined,
    suggestedViewMode,
    clothCoverage: coverage,
  }
}

/** Exact 1D squared Euclidean distance transform (Felzenszwalb & Huttenlocher) */
function edt1d(
  f: Float32Array,
  n: number,
  out: Float32Array,
  v: Int32Array,
  z: Float32Array,
): void {
  let k = 0
  v[0] = 0
  z[0] = -1e12
  z[1] = 1e12
  for (let q = 1; q < n; q++) {
    let s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!)
    while (k > 0 && s <= z[k]!) {
      k--
      s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!)
    }
    k++
    v[k] = q
    z[k] = s
    z[k + 1] = 1e12
  }
  k = 0
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++
    const dx = q - v[k]!
    out[q] = dx * dx + f[v[k]!]!
  }
}

/** Compute exact 2D Euclidean distance from each foreground pixel (fg=1) to nearest background pixel (fg=0) */
function computeDistanceTransform(fg: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e9
  const sq = new Float32Array(w * h)
  const maxDim = Math.max(w, h)
  const fBuf = new Float32Array(maxDim)
  const outBuf = new Float32Array(maxDim)
  const vBuf = new Int32Array(maxDim)
  const zBuf = new Float32Array(maxDim + 1)

  // Pass 1: columns
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      fBuf[y] = fg[y * w + x] === 1 ? INF : 0
    }
    edt1d(fBuf, h, outBuf, vBuf, zBuf)
    for (let y = 0; y < h; y++) {
      sq[y * w + x] = outBuf[y]!
    }
  }

  // Pass 2: rows
  for (let y = 0; y < h; y++) {
    const rowOff = y * w
    for (let x = 0; x < w; x++) {
      fBuf[x] = sq[rowOff + x]!
    }
    edt1d(fBuf, w, outBuf, vBuf, zBuf)
    for (let x = 0; x < w; x++) {
      sq[rowOff + x] = Math.sqrt(Math.max(0, outBuf[x]!))
    }
  }

  return sq
}

/** Compute expected apparent 3D sphere radius and flat-disc minor radius in image pixels at (u, v) */
function getLocalBallRadii(
  H: HomographyMatrix,
  HInv: HomographyMatrix,
  u: number,
  v: number,
): { rSphere: number; rMinor: number; tablePt: Point } | null {
  const tablePt = mapImagePointToTable(H, { u, v })
  if (!tablePt) return null
  const px1 = projectTablePointToImage(HInv, { x: tablePt.x + BALL_RADIUS, y: tablePt.y })
  const px2 = projectTablePointToImage(HInv, { x: tablePt.x - BALL_RADIUS, y: tablePt.y })
  const py1 = projectTablePointToImage(HInv, { x: tablePt.x, y: tablePt.y + BALL_RADIUS })
  const py2 = projectTablePointToImage(HInv, { x: tablePt.x, y: tablePt.y - BALL_RADIUS })
  if (!px1 || !px2 || !py1 || !py2) return null

  const r1 = distPt(px1, px2) * 0.5
  const r2 = distPt(py1, py2) * 0.5
  const rSphere = Math.max(r1, r2)
  const rMinor = Math.min(r1, r2)
  if (!Number.isFinite(rSphere) || rSphere < 1.5) return null
  return { rSphere, rMinor, tablePt }
}

/**
 * Exact minimum-cost bipartite matching (Hungarian / Kuhn-Munkres algorithm) for rectangular cost matrix.
 * Returns assigned column index for each row (or -1 if unmatched).
 */
function solveMinCostAssignment(costs: number[][]): number[] {
  const nRows = costs.length
  if (nRows === 0) return []
  const nCols = costs[0]!.length
  if (nCols === 0) return Array(nRows).fill(-1)

  const n = Math.max(nRows, nCols)
  const BIG = 1e6

  // 1-indexed square matrix
  const a: number[][] = Array.from({ length: n + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => {
      if (i === 0 || j === 0) return 0
      if (i <= nRows && j <= nCols) return costs[i - 1]![j - 1]!
      return BIG
    }),
  )

  const u = new Float64Array(n + 1)
  const v = new Float64Array(n + 1)
  const p = new Int32Array(n + 1)
  const way = new Int32Array(n + 1)

  for (let i = 1; i <= n; i++) {
    p[0] = i
    let j0 = 0
    const minv = new Float64Array(n + 1).fill(Infinity)
    const used = new Uint8Array(n + 1)
    do {
      used[j0] = 1
      const i0 = p[j0]!
      let delta = Infinity
      let j1 = 0
      for (let j = 1; j <= n; j++) {
        if (!used[j]) {
          const cur = a[i0]![j]! - u[i0]! - v[j]!
          if (cur < minv[j]!) {
            minv[j] = cur
            way[j] = j0
          }
          if (minv[j]! < delta) {
            delta = minv[j]!
            j1 = j
          }
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]!]! += delta
          v[j]! -= delta
        } else {
          minv[j]! -= delta
        }
      }
      j0 = j1
    } while (p[j0]! !== 0)
    do {
      const j1 = way[j0]!
      p[j0] = p[j1]!
      j0 = j1
    } while (j0 !== 0)
  }

  const result = Array<number>(nRows).fill(-1)
  for (let j = 1; j <= n; j++) {
    const r = p[j]!
    if (r >= 1 && r <= nRows && j <= nCols) {
      result[r - 1] = j - 1
    }
  }
  return result
}

interface BallFeatures {
  whiteFrac: number
  /** Wider cream/white cap fraction across full ball radius (separates stripes from solids) */
  stripeWhiteFrac: number
  darkFrac: number
  coloredFrac: number
  ballH: number
  ballS: number
  ballV: number
  /** Median V across ALL non-white pixels (dark + colored) so black 8-balls aren't skewed by blue rim bleed */
  nonWhiteV: number
  meanV: number
}

/**
 * Score how well a detected ball's color features match each 9-ball / 10-ball BallId (lower = better).
 */
function colorMatchCost(ballId: BallId, f: BallFeatures): number {
  const { whiteFrac, stripeWhiteFrac, darkFrac, coloredFrac, ballH, ballS, ballV, nonWhiteV, meanV } = f

  if (ballId === 'cue') {
    if (whiteFrac >= 0.45 && coloredFrac < 0.28 && darkFrac < 0.15) {
      return (1 - whiteFrac) * 18 + coloredFrac * 45
    }
    return 140 + (1 - whiteFrac) * 90 + coloredFrac * 100
  }

  if (ballId === 8) {
    // Glossy black 8-ball under bright TV lights reflects cloth tint with dark non-white body (nonWhiteV <= 0.35)
    if (darkFrac >= 0.2 || nonWhiteV <= 0.35) {
      return (1 - darkFrac) * 20 + Math.max(0, nonWhiteV - 0.12) * 85 + (nonWhiteV > 0.42 ? 60 : 0)
    }
    return 125 + nonWhiteV * 110
  }

  // Colored balls (solids 1-7 & stripes 9-10)
  if (coloredFrac < 0.12) {
    return 150
  }

  const stripePenalty = (expectsStripe: boolean) => {
    if (expectsStripe) {
      // Stripes (9, 10) carry white caps near the outer rim or face
      if (stripeWhiteFrac >= 0.14) return Math.abs(stripeWhiteFrac - 0.36) * 20
      return 16 + (0.14 - stripeWhiteFrac) * 110
    }
    // Solids (1..7) have less white (number badge + specular dot)
    if (stripeWhiteFrac <= 0.24) return stripeWhiteFrac * 18
    return 20 + (stripeWhiteFrac - 0.24) * 85
  }

  switch (ballId) {
    case 1: // Yellow solid
      return (
        hueDist(ballH, 48) * 1.4 +
        stripePenalty(false) +
        (ballV < 0.55 ? 35 : 0) +
        (ballS < 0.45 ? 25 : 0)
      )
    case 9: // Yellow stripe
      return (
        hueDist(ballH, 48) * 1.4 +
        stripePenalty(true) +
        (ballV < 0.55 ? 35 : 0) +
        (ballS < 0.45 ? 25 : 0)
      )
    case 2: // Blue solid (deep royal/cobalt blue; high saturation, clearly brighter than black 8-ball)
      return (
        hueDist(ballH, 214) * 1.2 +
        stripePenalty(false) +
        (ballS < 0.55 ? (0.55 - ballS) * 95 : 0) +
        (nonWhiteV < 0.4 ? (0.4 - nonWhiteV) * 220 : 0)
      )
    case 10: // Blue stripe
      return (
        hueDist(ballH, 214) * 1.2 +
        stripePenalty(true) +
        (ballS < 0.5 ? (0.5 - ballS) * 80 : 0) +
        (meanV < 0.34 ? 45 : 0)
      )
    case 3: // Bright / crimson red solid (340..12 deg, high saturation; darker/redder than bright orange 5)
      return (
        hueDist(ballH, 356) * 1.3 +
        stripePenalty(false) +
        (ballS < 0.62 ? (0.62 - ballS) * 110 : 0) +
        (ballV < 0.42 ? (0.42 - ballV) * 70 : 0)
      )
    case 4: {
      // Purple / violet solid (classic & Dynasphere sets) OR bright pastel PINK solid (Aramith TV Pro-Cup set)
      const purpleH =
        ballH >= 230 && ballH <= 315
          ? Math.min(hueDist(ballH, 278), hueDist(ballH, 245) + (ballS > 0.65 ? 28 : 0))
          : hueDist(ballH, 278)
      const purpleCost = purpleH * 1.15 + (meanV < 0.32 ? 40 : 0)

      // Aramith TV pink 4-ball: rose/salmon pink (310..32 deg), bright (V >= 0.64), moderate saturation (S <= 0.66)
      const isPinkHue = ballH >= 310 || ballH <= 32
      const pinkH = Math.min(hueDist(ballH, 342), hueDist(ballH, 16) + 8)
      const pinkCost =
        isPinkHue && ballV >= 0.64 && ballS <= 0.68
          ? pinkH * 0.85 + Math.max(0, ballS - 0.58) * 120 + Math.max(0, 0.72 - ballV) * 75
          : 95 + pinkH

      return Math.min(purpleCost, pinkCost) + stripePenalty(false)
    }
    case 5: // Bright orange solid (8..32 deg, high brightness & high saturation)
      return (
        hueDist(ballH, 20) * 1.3 +
        stripePenalty(false) +
        (ballV < 0.72 ? (0.72 - ballV) * 115 : 0) +
        (ballS < 0.66 ? (0.66 - ballS) * 110 : 0)
      )
    case 6: {
      // Dark green solid (120..180 deg, noticeably darker green/teal than bright cloth)
      const hCost = ballH >= 118 && ballH <= 183 ? hueDist(ballH, 150) * 0.85 : hueDist(ballH, 148) * 1.3
      return hCost + stripePenalty(false) + (ballV > 0.72 ? 25 : 0) + (ballS < 0.45 ? 35 : 0)
    }
    case 7: // Maroon / brown solid (warm 8..34 deg, noticeably darker & less bright than bright orange 5)
      return (
        hueDist(ballH, 20) * 1.1 +
        stripePenalty(false) +
        Math.abs(ballV - 0.5) * 75 +
        (ballV > 0.72 ? (ballV - 0.72) * 160 : 0) +
        (ballS > 0.84 ? (ballS - 0.84) * 70 : 0)
      )
    default:
      return 150
  }
}

interface ImageCandidateBall {
  /** Visual center of the sphere in image pixels */
  cu: number
  cv: number
  /** Local expected apparent sphere radius in image px */
  rSphere: number
  /** Local foreshortened flat-disc minor radius in image px */
  rMinor: number
  /** Vertical pixel height of the ball's core blob */
  blobHeight: number
  /** Strength score (used if more than maxBalls candidates exist) */
  score: number
}

/**
 * Detect every pool ball directly in ORIGINAL IMAGE SPACE inside `corners` (so 3D balls stay round
 * even at low end-view angles), correct for 3D ball height onto the cloth contact point, and
 * classify 9-ball / 10-ball numbers using exact minimum-cost bipartite matching.
 */
export function detectBallsInQuad(
  img: RgbaImage,
  corners: readonly [ImagePoint, ImagePoint, ImagePoint, ImagePoint],
  viewMode: PhotoViewMode,
  quarterTurns = 0,
  mirrorX = false,
  gameMode: PhotoGameMode = '10ball',
): DetectedBall[] {
  const dst = getCornerTargets(viewMode, quarterTurns, mirrorX)
  const H = computeHomography(corners, dst)
  if (!H) return []
  const HInv = invertHomography(H)
  if (!HInv) return []

  const { width: imgW, height: imgH, data } = img

  // Compute tight image ROI around the 4 corners (with small padding for balls near far rail)
  let minU = imgW - 1
  let maxU = 0
  let minV = imgH - 1
  let maxV = 0
  for (const c of corners) {
    if (c.u < minU) minU = c.u
    if (c.u > maxU) maxU = c.u
    if (c.v < minV) minV = c.v
    if (c.v > maxV) maxV = c.v
  }
  const pad = 12
  const roiX0 = Math.max(0, Math.floor(minU) - pad)
  const roiY0 = Math.max(0, Math.floor(minV) - pad)
  const roiX1 = Math.min(imgW - 1, Math.ceil(maxU) + pad)
  const roiY1 = Math.min(imgH - 1, Math.ceil(maxV) + pad)
  const roiW = roiX1 - roiX0 + 1
  const roiH = roiY1 - roiY0 + 1
  if (roiW < 16 || roiH < 16) return []

  // 1. Sample global + 4x4 local grid cloth colors strictly inside the playing surface
  const GRID = 4
  const cellR: number[][] = Array.from({ length: GRID * GRID }, () => [])
  const cellG: number[][] = Array.from({ length: GRID * GRID }, () => [])
  const cellB: number[][] = Array.from({ length: GRID * GRID }, () => [])
  const globalR: number[] = []
  const globalG: number[] = []
  const globalB: number[] = []

  const sampleStep = Math.max(1, Math.floor(Math.min(roiW, roiH) / 140))
  for (let v = roiY0; v <= roiY1; v += sampleStep) {
    for (let u = roiX0; u <= roiX1; u += sampleStep) {
      const pt = mapImagePointToTable(H, { u, v })
      if (!pt) continue
      if (Math.abs(pt.x) > HALF_LENGTH - 0.08 || Math.abs(pt.y) > HALF_WIDTH - 0.08) continue

      const off = (v * imgW + u) * 4
      const r = data[off]!
      const g = data[off + 1]!
      const b = data[off + 2]!
      globalR.push(r)
      globalG.push(g)
      globalB.push(b)

      const gx = Math.max(0, Math.min(GRID - 1, Math.floor(((pt.x + HALF_LENGTH) / (2 * HALF_LENGTH)) * GRID)))
      const gy = Math.max(0, Math.min(GRID - 1, Math.floor(((pt.y + HALF_WIDTH) / (2 * HALF_WIDTH)) * GRID)))
      const ci = gy * GRID + gx
      cellR[ci]!.push(r)
      cellG[ci]!.push(g)
      cellB[ci]!.push(b)
    }
  }
  if (globalR.length < 20) return []

  const clothR = median(globalR)
  const clothG = median(globalG)
  const clothB = median(globalB)
  const clothHsv = rgbToHsv(clothR, clothG, clothB)

  const cellMed = Array.from({ length: GRID * GRID }, (_, ci) => {
    if (cellR[ci]!.length >= 10) {
      const r = median(cellR[ci]!)
      const g = median(cellG[ci]!)
      const b = median(cellB[ci]!)
      return { r, g, b, hsv: rgbToHsv(r, g, b) }
    }
    return { r: clothR, g: clothG, b: clothB, hsv: clothHsv }
  })

  const devSamples: number[] = []
  for (let i = 0; i < globalR.length; i++) {
    devSamples.push(Math.hypot(globalR[i]! - clothR, globalG[i]! - clothG, globalB[i]! - clothB))
  }
  const clothSpread = median(devSamples)
  const rgbThresh = Math.max(40, Math.min(72, clothSpread * 3.0 + 24))

  // 2. Build clean foreground mask directly in original image space inside the playing surface
  const fg = new Uint8Array(roiW * roiH)
  for (let ry = 0; ry < roiH; ry++) {
    const v = roiY0 + ry
    for (let rx = 0; rx < roiW; rx++) {
      const u = roiX0 + rx
      const pt = mapImagePointToTable(H, { u, v })
      if (!pt) continue

      // Allow upward overhang ONLY on the far rail (where 3D spheres project vertically past the far cushion nose),
      // never outward past the side rails (avoids side-pocket jaws and cues resting on the side rail!)
      const strictlyInside =
        Math.abs(pt.x) <= HALF_LENGTH - 0.004 && Math.abs(pt.y) <= HALF_WIDTH - 0.004
      const inRailBallOverhang =
        !strictlyInside &&
        (viewMode === 'end'
          ? Math.abs(pt.x) <= HALF_LENGTH + 0.045 && Math.abs(pt.y) <= HALF_WIDTH - 0.004
          : Math.abs(pt.y) <= HALF_WIDTH + 0.045 && Math.abs(pt.x) <= HALF_LENGTH - 0.004)
      if (!strictlyInside && !inRailBallOverhang) continue

      // Mask out all 6 pocket mouths & dark/brass pocket jaw overhangs cleanly
      let inPocket = false
      for (const p of POCKETS) {
        const pr = p.isCorner ? 0.11 : 0.095
        if (Math.hypot(pt.x - p.center.x, pt.y - p.center.y) <= pr) {
          inPocket = true
          break
        }
      }
      if (inPocket) continue

      const off = (v * imgW + u) * 4
      const r = data[off]!
      const g = data[off + 1]!
      const b = data[off + 2]!
      const hsv = rgbToHsv(r, g, b)

      // On neutral grey cloth, dark grey/black pocket liners can peek slightly inside the rail line
      // (bright white cue balls have V >= 0.85 and colored balls have S >= 0.32, so neither is ever masked)
      if (clothHsv.s < 0.18 && hsv.v <= 0.5 && hsv.s <= 0.3) {
        const nearSidePocketMouth =
          Math.abs(pt.y) > HALF_WIDTH - 0.05 && Math.abs(pt.x) <= 0.38
        const nearCornerPocketMouth =
          Math.abs(pt.y) > HALF_WIDTH - 0.05 && Math.abs(pt.x) >= HALF_LENGTH - 0.34
        if (nearSidePocketMouth || nearCornerPocketMouth) continue
      }

      // Never allow rail-overhang pixels anywhere near a pocket jaw (blocks brass/wood pocket castings!)
      if (inRailBallOverhang) {
        let nearPocketJaw = false
        for (const p of POCKETS) {
          if (Math.hypot(pt.x - p.center.x, pt.y - p.center.y) <= 0.24) {
            nearPocketJaw = true
            break
          }
        }
        if (nearPocketJaw) continue
      }

      const gx = Math.max(0, Math.min(GRID - 1, Math.floor(((pt.x + HALF_LENGTH) / (2 * HALF_LENGTH)) * GRID)))
      const gy = Math.max(0, Math.min(GRID - 1, Math.floor(((pt.y + HALF_WIDTH) / (2 * HALF_WIDTH)) * GRID)))
      const loc = cellMed[gy * GRID + gx]!

      const dRgb = Math.hypot(r - loc.r, g - loc.g, b - loc.b)
      const dHue = hueDist(hsv.h, loc.hsv.h)

      // Distinct non-cloth hue (colored cloth) OR any saturated colored ball on neutral grey cloth!
      const isStrongHueDiff =
        (loc.hsv.s >= 0.18 && hsv.s >= 0.22 && dHue >= 22 && hsv.v >= 0.16) ||
        (loc.hsv.s < 0.18 && hsv.s >= 0.19 && hsv.v >= 0.18)

      // White cue ball / stripe caps (works on colored cloth AND light grey cloth!)
      const isBrightWhite =
        (hsv.v >= 0.68 && hsv.s <= 0.28 && (loc.hsv.s >= 0.28 || loc.hsv.v < 0.78)) ||
        (loc.hsv.s < 0.22 && hsv.v >= loc.hsv.v + 0.1 && hsv.s <= 0.32)

      // In the tiny rail-overhang margin, ONLY accept strongly colored or bright white ball tops (never wood rails or cushion shadows!)
      if (inRailBallOverhang) {
        const strongOverhangBall =
          (loc.hsv.s >= 0.18 && hsv.s >= 0.38 && dHue >= 30 && hsv.v >= 0.22) ||
          (loc.hsv.s < 0.18 && hsv.s >= 0.34 && hsv.v >= 0.2) ||
          (isBrightWhite && hsv.v >= 0.88)
        if (strongOverhangBall) {
          fg[ry * roiW + rx] = 1
        }
        continue
      }

      // Reject gentle cloth shadows / lighting falloff, while keeping royal-blue 2-balls & black 8-balls!
      // Right along the cushion nose skirt (within 3.2 cm of a rail), cushion overhangs cast deeper same-hue shadows (>= 0.36 * clothV).
      const nearCushionSkirt =
        Math.abs(pt.x) > HALF_LENGTH - 0.032 || Math.abs(pt.y) > HALF_WIDTH - 0.032
      const isCushionSkirtShadow =
        nearCushionSkirt &&
        ((loc.hsv.s >= 0.18 &&
          hsv.s >= loc.hsv.s * 0.5 &&
          dHue <= 15 &&
          hsv.v >= loc.hsv.v * 0.36 &&
          hsv.v <= loc.hsv.v * 1.15) ||
          (loc.hsv.s < 0.18 && hsv.s <= 0.16 && hsv.v >= loc.hsv.v * 0.36 && hsv.v <= loc.hsv.v * 1.12))
      const isGentleClothShadow =
        loc.hsv.s >= 0.18 &&
        hsv.s >= loc.hsv.s * 0.65 &&
        dHue <= 11 &&
        hsv.v >= loc.hsv.v * 0.72 &&
        hsv.v <= loc.hsv.v * 1.15 &&
        dRgb < 62

      if (isCushionSkirtShadow || isGentleClothShadow) continue

      // Black 8-ball (even reflecting bright cloth it drops below V=0.33)
      const isVeryDark = hsv.v <= 0.32 && loc.hsv.v > 0.48

      if (dRgb >= rgbThresh || isBrightWhite || isVeryDark || isStrongHueDiff) {
        fg[ry * roiW + rx] = 1
      }
    }
  }

  // Light 3x3 despeckle: drop isolated single-pixel noise specks (keep if >= 3 of 8 neighbors are foreground)
  const cleanFg = new Uint8Array(roiW * roiH)
  for (let ry = 1; ry < roiH - 1; ry++) {
    const row = ry * roiW
    for (let rx = 1; rx < roiW - 1; rx++) {
      const idx = row + rx
      if (fg[idx] !== 1) continue
      const nbrs =
        fg[idx - 1]! +
        fg[idx + 1]! +
        fg[idx - roiW]! +
        fg[idx + roiW]! +
        fg[idx - roiW - 1]! +
        fg[idx - roiW + 1]! +
        fg[idx + roiW - 1]! +
        fg[idx + roiW + 1]!
      if (nbrs >= 3) cleanFg[idx] = 1
    }
  }

  // 3. Exact 2D Euclidean Distance Transform on the image-space foreground mask
  const edt = computeDistanceTransform(cleanFg, roiW, roiH)

  // 4. Connected components -> extract single balls & split genuine touching clusters via EDT peaks
  const labels = new Int32Array(roiW * roiH)
  const queue = new Int32Array(roiW * roiH)
  let nextLabel = 1
  const candidates: ImageCandidateBall[] = []

  for (let ry = 1; ry < roiH - 1; ry++) {
    for (let rx = 1; rx < roiW - 1; rx++) {
      const start = ry * roiW + rx
      if (cleanFg[start] !== 1 || labels[start] !== 0) continue

      const label = nextLabel++
      let qHead = 0
      let qTail = 0
      queue[qTail++] = start
      labels[start] = label

      const pixels: number[] = []
      let sumX = 0
      let sumY = 0
      let minX = rx
      let maxX = rx
      let minY = ry
      let maxY = ry
      let maxDist = 0
      let peakX = rx
      let peakY = ry

      while (qHead < qTail) {
        const cur = queue[qHead++]!
        pixels.push(cur)
        const cx = cur % roiW
        const cy = (cur - cx) / roiW
        sumX += cx
        sumY += cy
        if (cx < minX) minX = cx
        if (cx > maxX) maxX = cx
        if (cy < minY) minY = cy
        if (cy > maxY) maxY = cy

        const dVal = edt[cur]!
        if (dVal > maxDist) {
          maxDist = dVal
          peakX = cx
          peakY = cy
        }

        if (cx > 0 && cleanFg[cur - 1] === 1 && labels[cur - 1] === 0) {
          labels[cur - 1] = label
          queue[qTail++] = cur - 1
        }
        if (cx + 1 < roiW && cleanFg[cur + 1] === 1 && labels[cur + 1] === 0) {
          labels[cur + 1] = label
          queue[qTail++] = cur + 1
        }
        if (cy > 0 && cleanFg[cur - roiW] === 1 && labels[cur - roiW] === 0) {
          labels[cur - roiW] = label
          queue[qTail++] = cur - roiW
        }
        if (cy + 1 < roiH && cleanFg[cur + roiW] === 1 && labels[cur + roiW] === 0) {
          labels[cur + roiW] = label
          queue[qTail++] = cur + roiW
        }
      }

      const area = pixels.length
      const cenU = roiX0 + sumX / area
      const cenV = roiY0 + sumY / area
      const metrics = getLocalBallRadii(H, HInv, cenU, cenV)
      if (!metrics) continue
      const { rSphere, rMinor } = metrics

      const bw = maxX - minX + 1
      const bh = maxY - minY + 1
      const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh))

      // Minimum radius thickness rejects chalk lines, cue stick shafts, and rail shadow slivers!
      const minCoreDist = Math.max(2.0, rMinor * 0.46)
      if (maxDist < minCoreDist) continue

      const sphereArea = Math.PI * rSphere * rSphere
      const flatArea = Math.PI * rSphere * rMinor
      const minArea = Math.max(12, flatArea * 0.3)
      const maxArea = sphereArea * 14
      if (area < minArea || area > maxArea) continue

      // Reject huge non-ball intrusions (bridge hand, cue stick, vertical rail shadow strips)
      // Allow horizontal interior rack/ball clusters up to 10*rSphere wide only when compact vertically (<= 5*rSphere)
      if (bh > rSphere * 7 || bw > rSphere * 10 || (bw > rSphere * 7 && bh > rSphere * 5)) continue
      if (maxDist > rSphere * 1.9) continue
      if (aspect > 3.6 && maxDist < rSphere * 0.65) continue

      // Single round ball vs touching cluster of 2+ balls
      const isClearlySingle =
        area <= sphereArea * 1.55 &&
        bw <= rSphere * 2.55 &&
        bh <= rSphere * 2.55 &&
        aspect <= 1.55

      if (isClearlySingle) {
        // Blend distance peak and centroid slightly for subpixel accuracy on partially shadowed balls
        const peakU = roiX0 + peakX
        const peakV = roiY0 + peakY
        const cu = cenU * 0.65 + peakU * 0.35
        const cv = cenV * 0.65 + peakV * 0.35
        const localM = getLocalBallRadii(H, HInv, cu, cv) ?? metrics
        candidates.push({
          cu,
          cv,
          rSphere: localM.rSphere,
          rMinor: localM.rMinor,
          blobHeight: bh,
          score: (maxDist / localM.rSphere) * Math.min(1.2, area / Math.max(1, flatArea)),
        })
        continue
      }

      // Touching cluster (e.g. 2-ball + 7-ball, or 1/2/3 cluster): find well-separated EDT peaks
      const peakCandidates: { x: number; y: number; d: number }[] = []
      const peakFloor = Math.max(2.2, rMinor * 0.48)
      for (const pIdx of pixels) {
        const d0 = edt[pIdx]!
        if (d0 < peakFloor) continue
        const px = pIdx % roiW
        const py = (pIdx - px) / roiW
        // 3x3 smoothed EDT value for plateau stability
        let smooth = 0
        let cnt = 0
        for (let oy = -1; oy <= 1; oy++) {
          const ny = py + oy
          if (ny < 0 || ny >= roiH) continue
          for (let ox = -1; ox <= 1; ox++) {
            const nx = px + ox
            if (nx < 0 || nx >= roiW) continue
            smooth += edt[ny * roiW + nx]!
            cnt++
          }
        }
        peakCandidates.push({ x: px, y: py, d: smooth / Math.max(1, cnt) })
      }

      peakCandidates.sort((a, b) => b.d - a.d)
      const chosenPeaks: { x: number; y: number; d: number }[] = []
      const minPeakSep = rSphere * 1.32

      for (const pk of peakCandidates) {
        const tooClose = chosenPeaks.some((c) => Math.hypot(c.x - pk.x, c.y - pk.y) < minPeakSep)
        if (!tooClose) {
          chosenPeaks.push(pk)
          if (chosenPeaks.length >= 5) break
        }
      }

      // Fallback: if 2 tightly touching balls merged into 1 elongated oval peak, split along principal axis
      if (chosenPeaks.length === 1 && area > sphereArea * 1.75 && aspect >= 1.45) {
        let sxx = 0
        let sxy = 0
        let syy = 0
        const mcx = sumX / area
        const mcy = sumY / area
        for (const pIdx of pixels) {
          const dx = (pIdx % roiW) - mcx
          const dy = Math.floor(pIdx / roiW) - mcy
          sxx += dx * dx
          sxy += dx * dy
          syy += dy * dy
        }
        const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy)
        const off = rSphere * 0.72
        const dx = Math.cos(ang) * off
        const dy = Math.sin(ang) * off
        chosenPeaks.length = 0
        chosenPeaks.push(
          { x: mcx - dx, y: mcy - dy, d: maxDist },
          { x: mcx + dx, y: mcy + dy, d: maxDist },
        )
      }

      for (const pk of chosenPeaks) {
        const cu = roiX0 + pk.x
        const cv = roiY0 + pk.y
        const localM = getLocalBallRadii(H, HInv, cu, cv) ?? metrics
        candidates.push({
          cu,
          cv,
          rSphere: localM.rSphere,
          rMinor: localM.rMinor,
          blobHeight: Math.min(bh, localM.rSphere * 2.1),
          score: pk.d / localM.rSphere,
        })
      }
    }
  }

  // Merge any duplicate detections closer than 1.24 * rSphere (e.g. a ball + its cast shadow underneath)
  candidates.sort((a, b) => b.score - a.score)
  const merged: ImageCandidateBall[] = []
  for (const cand of candidates) {
    const existing = merged.find(
      (m) => Math.hypot(m.cu - cand.cu, m.cv - cand.cv) < Math.max(m.rSphere, cand.rSphere) * 1.24,
    )
    if (existing) {
      const w1 = existing.score
      const w2 = cand.score
      const wt = Math.max(1e-6, w1 + w2)
      existing.cu = (existing.cu * w1 + cand.cu * w2) / wt
      existing.cv = (existing.cv * w1 + cand.cv * w2) / wt
      existing.blobHeight = Math.max(existing.blobHeight, cand.blobHeight)
      existing.score = Math.max(existing.score, cand.score)
    } else {
      merged.push(cand)
    }
  }

  const allowedIds = gameMode === '9ball' ? NINE_BALL_IDS : ALL_BALL_IDS
  if (merged.length === 0) return []

  // Screen "down toward camera" unit vector and bottom-edge line for 3D ball-height checks
  const topMidU = (corners[0].u + corners[1].u) * 0.5
  const topMidV = (corners[0].v + corners[1].v) * 0.5
  const botMidU = (corners[3].u + corners[2].u) * 0.5
  const botMidV = (corners[3].v + corners[2].v) * 0.5
  const downLen = Math.hypot(botMidU - topMidU, botMidV - topMidV)
  const downU = downLen > 1e-4 ? (botMidU - topMidU) / downLen : 0
  const downV = downLen > 1e-4 ? (botMidV - topMidV) / downLen : 1
  const bottomEdgeLine = lineFromPoints(corners[3], corners[2])

  // 5. Extract crisp color features directly from original image pixels around each visual ball center
  const keptCandidates: ImageCandidateBall[] = []
  const costMatrix: number[][] = []

  for (const cand of merged) {
    // Physically, a ball has radius 2.86 cm: its visual center cannot sit on top of a side rail lip or pocket mouth,
    // and on tilted photos a near-rail ball's visual center sits clearly above the bottom cushion lip.
    const visPt = mapImagePointToTable(H, { u: cand.cu, v: cand.cv })
    if (!visPt) continue
    if (viewMode === 'end' && Math.abs(visPt.y) > HALF_WIDTH - 0.015) continue
    if (viewMode === 'side' && Math.abs(visPt.x) > HALF_LENGTH - 0.015) continue

    const foreshorten = Math.min(1, cand.rMinor / Math.max(1e-4, cand.rSphere))
    if (foreshorten < 0.85) {
      if (
        bottomEdgeLine &&
        linePointDist(bottomEdgeLine, { u: cand.cu, v: cand.cv }) < cand.rSphere * 0.36
      ) {
        continue
      }
    }

    // Core solidity check: rejects hollow Magic Rack template corners & thin wireframes
    // (real pool balls fill >= 65% of their inner core disc; hollow rack corners fill only ~25-45%)
    const solidRx = Math.max(2, cand.rSphere * 0.62)
    const solidRy = Math.max(
      2,
      cand.blobHeight > cand.rMinor * 2.2 ? cand.rSphere * 0.62 : cand.rMinor * 0.62,
    )
    let solidHits = 0
    let solidTotal = 0
    for (let y = Math.max(roiY0, Math.floor(cand.cv - solidRy)); y <= Math.min(roiY1, Math.ceil(cand.cv + solidRy)); y++) {
      for (let x = Math.max(roiX0, Math.floor(cand.cu - solidRx)); x <= Math.min(roiX1, Math.ceil(cand.cu + solidRx)); x++) {
        const nx = (x - cand.cu) / solidRx
        const ny = (y - cand.cv) / solidRy
        if (nx * nx + ny * ny > 1) continue
        solidTotal++
        if (cleanFg[(y - roiY0) * roiW + (x - roiX0)] === 1) solidHits++
      }
    }
    const solidFill = solidTotal > 0 ? solidHits / solidTotal : 1
    if (solidFill < 0.54) continue

    const coreR = Math.max(2.5, cand.rSphere * 0.72)
    // Stay inside 0.80 * rSphere for stripe check so yellow+cyan anti-aliased edge pixels on small far balls don't mimic white caps
    const rimR = Math.max(2.8, cand.rSphere * 0.8)
    const coreRSq = coreR * coreR
    const rimRSq = rimR * rimR

    let coreTotal = 0
    let whiteCount = 0
    let darkCount = 0
    let sumV = 0
    let maxCoreV = 0
    const hues: number[] = []
    const sats: number[] = []
    const vals: number[] = []
    const nonWhiteVals: number[] = []

    let rimTotal = 0
    let stripeWhiteCount = 0

    const xMin = Math.max(0, Math.floor(cand.cu - rimR))
    const xMax = Math.min(imgW - 1, Math.ceil(cand.cu + rimR))
    const yMin = Math.max(0, Math.floor(cand.cv - rimR))
    const yMax = Math.min(imgH - 1, Math.ceil(cand.cv + rimR))

    for (let y = yMin; y <= yMax; y++) {
      for (let x = xMin; x <= xMax; x++) {
        const dSq = (x - cand.cu) * (x - cand.cu) + (y - cand.cv) * (y - cand.cv)
        if (dSq > rimRSq) continue

        const off = (y * imgW + x) * 4
        const r = data[off]!
        const g = data[off + 1]!
        const b = data[off + 2]!
        const hsv = rgbToHsv(r, g, b)

        // Exclude background cloth bleed right on the outer rim
        const dRgbCloth = Math.hypot(r - clothR, g - clothG, b - clothB)
        const isClothPixel =
          clothHsv.s >= 0.18
            ? dRgbCloth < 34 && hueDist(hsv.h, clothHsv.h) <= 14 && hsv.s >= clothHsv.s * 0.6
            : dRgbCloth < 24 && hsv.s <= 0.16

        if (!isClothPixel) {
          rimTotal++
          if (hsv.v >= 0.68 && hsv.s <= 0.28) {
            stripeWhiteCount++
          }
        }

        if (dSq > coreRSq) continue

        coreTotal++
        sumV += hsv.v
        if (hsv.v > maxCoreV) maxCoreV = hsv.v
        // Warm ivory cue balls under warm lights can reach S=0.29 at V >= 0.85 (never count grey cloth as white!)
        const isWhitePx =
          !isClothPixel &&
          ((hsv.v >= 0.7 && hsv.s <= 0.26) || (hsv.v >= 0.85 && hsv.s <= 0.3))
        // Richly saturated dark-green 6-ball pixels (S >= 0.5, V ~ 0.25..0.30) must stay colored, not black!
        const isDarkBlackPx =
          hsv.v <= 0.2 ||
          (hsv.v <= 0.3 &&
            (hsv.s <= 0.45 || (clothHsv.s >= 0.2 && hueDist(hsv.h, clothHsv.h) <= 16)))
        if (isWhitePx) {
          whiteCount++
        } else {
          if (!isClothPixel) nonWhiteVals.push(hsv.v)
          if (isDarkBlackPx) {
            darkCount++
          } else if (hsv.s >= 0.2 && !isClothPixel) {
            hues.push(hsv.h)
            sats.push(hsv.s)
            vals.push(hsv.v)
          }
        }
      }
    }

    const denom = Math.max(1, coreTotal)
    const meanV = sumV / denom
    const features: BallFeatures = {
      whiteFrac: whiteCount / denom,
      stripeWhiteFrac: stripeWhiteCount / Math.max(1, rimTotal),
      darkFrac: darkCount / denom,
      coloredFrac: hues.length / denom,
      ballH: circularMedianHue(hues),
      ballS: median(sats),
      ballV: median(vals),
      nonWhiteV: nonWhiteVals.length > 0 ? median(nonWhiteVals) : meanV,
      meanV,
    }

    // Filter out flat cast shadows on colored cloth (EXACT same hue as cloth <= 4 deg, zero white highlight, not dark enough for 8-ball)
    // Keeping <= 4 deg ensures real royal-blue 2-balls (shifted +7..15 deg deeper blue) are NEVER dropped even when their number faces away!
    const isFlatClothShadow =
      clothHsv.s >= 0.25 &&
      features.whiteFrac < 0.01 &&
      features.stripeWhiteFrac < 0.01 &&
      maxCoreV < 0.65 &&
      features.nonWhiteV > 0.33 &&
      hues.length > 0 &&
      hueDist(features.ballH, clothHsv.h) <= 4

    if (isFlatClothShadow) continue

    // Favor solid, well-formed circular balls over thin split shadow/rack fringes in matching ties
    const fringePenalty = solidFill < 0.82 ? (0.82 - solidFill) * 42 : 0
    keptCandidates.push(cand)
    costMatrix.push(allowedIds.map((ballId) => colorMatchCost(ballId, features) + fringePenalty))
  }

  const finalCandidates = keptCandidates
  if (finalCandidates.length === 0) return []

  // 6. Solve exact optimal unique assignment across all balls on the table
  const assignedCols = solveMinCostAssignment(costMatrix)
  const results: DetectedBall[] = []

  for (let i = 0; i < finalCandidates.length; i++) {
    const col = assignedCols[i]!
    if (col < 0 || col >= allowedIds.length) continue
    const ballId = allowedIds[col]!
    const cost = costMatrix[i]![col]!
    // Drop shadow artifacts / non-ball blobs that fail to resemble any available ball color
    if (cost > 82) continue
    const cand = finalCandidates[i]!

    // 3D sphere height -> cloth contact point shift:
    // Only apply when the ball blob is taller than a flat foreshortened disc (real 3D sphere on tilted plane).
    let contactU = cand.cu
    let contactV = cand.cv
    const foreshortenRatio = Math.min(1, cand.rMinor / Math.max(1e-4, cand.rSphere))
    const isReal3DSphere = foreshortenRatio < 0.88 && cand.blobHeight > cand.rMinor * 2.3
    if (isReal3DSphere) {
      const cosElev = Math.sqrt(Math.max(0, 1 - foreshortenRatio * foreshortenRatio))
      const shiftPx = 0.58 * cosElev * cand.rSphere
      contactU += downU * shiftPx
      contactV += downV * shiftPx
    }

    const mapped = mapImagePointToTable(H, { u: contactU, v: contactV })
    if (!mapped) continue

    const clampedTablePt: Point = {
      x: Math.max(-(HALF_LENGTH - BALL_RADIUS), Math.min(HALF_LENGTH - BALL_RADIUS, mapped.x)),
      y: Math.max(-(HALF_WIDTH - BALL_RADIUS), Math.min(HALF_WIDTH - BALL_RADIUS, mapped.y)),
    }
    const imagePoint = projectTablePointToImage(HInv, clampedTablePt) ?? {
      u: contactU,
      v: contactV,
    }

    const confidence = Math.max(0.1, Math.min(1, 1 - cost / 120))
    results.push({
      id: ballId,
      imagePoint,
      tablePoint: clampedTablePt,
      confidence,
    })
  }

  // Sort cleanly: cue first, then numeric 1..10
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
  maxDimension = 800,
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
