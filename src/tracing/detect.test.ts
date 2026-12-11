import { describe, expect, it } from 'vitest'
import { BALL_RADIUS, HALF_LENGTH, HALF_WIDTH, POCKETS, type BallId, type Point } from '../table/model'
import { detectBallsInQuad, detectTableCorners, type RgbaImage } from './detect'
import { computeHomography, getCornerTargets, invertHomography, projectTablePointToImage, type ImagePoint, type PhotoViewMode } from './homography'

interface SyntheticBall {
  id: BallId
  pos: Point
  rgb: [number, number, number]
  stripe?: boolean
}

/**
 * Pure-TS perspective renderer for a synthetic 9 ft pool table photo (no DOM needed).
 * Renders background floor, wooden rails, shaded cloth, 6 dark pocket cutouts, and colored balls.
 */
function renderSyntheticTablePhoto(opts: {
  width: number
  height: number
  viewMode: PhotoViewMode
  corners: [ImagePoint, ImagePoint, ImagePoint, ImagePoint]
  clothRgb: [number, number, number]
  balls: SyntheticBall[]
}): RgbaImage {
  const { width, height, viewMode, corners, clothRgb, balls } = opts
  const data = new Uint8ClampedArray(width * height * 4)

  // Fill dark pool-hall floor background
  for (let i = 0; i < width * height; i++) {
    const off = i * 4
    data[off] = 28
    data[off + 1] = 24
    data[off + 2] = 22
    data[off + 3] = 255
  }

  const dst = getCornerTargets(viewMode)
  const H = computeHomography(corners, dst)!
  const HInv = invertHomography(H)!

  // Render pixel-by-pixel using exact projective mapping H(u, v) -> table (x, y)
  for (let v = 0; v < height; v++) {
    for (let u = 0; u < width; u++) {
      const w = H[6] * u + H[7] * v + H[8]
      if (Math.abs(w) < 1e-8) continue
      const x = (H[0] * u + H[1] * v + H[2]) / w
      const y = (H[3] * u + H[4] * v + H[5]) / w

      const off = (v * width + u) * 4

      // Wooden rail border around playing surface (12 cm outside cushions)
      if (
        Math.abs(x) <= HALF_LENGTH + 0.13 &&
        Math.abs(y) <= HALF_WIDTH + 0.13 &&
        (Math.abs(x) > HALF_LENGTH || Math.abs(y) > HALF_WIDTH)
      ) {
        data[off] = 95
        data[off + 1] = 56
        data[off + 2] = 34
        continue
      }

      if (Math.abs(x) > HALF_LENGTH || Math.abs(y) > HALF_WIDTH) continue

      // Check pocket cutouts (dark holes at corners & side pockets)
      let inPocket = false
      for (const p of POCKETS) {
        const pr = p.isCorner ? 0.062 : 0.056
        if (Math.hypot(x - p.center.x, y - p.center.y) <= pr) {
          inPocket = true
          break
        }
      }
      if (inPocket) {
        data[off] = 10
        data[off + 1] = 10
        data[off + 2] = 10
        continue
      }

      // Gentle overhead lamp lighting gradient across cloth
      const light = 0.88 + 0.18 * Math.exp(-(x * x * 0.4 + y * y * 1.1))
      let r = Math.min(255, Math.round(clothRgb[0] * light))
      let g = Math.min(255, Math.round(clothRgb[1] * light))
      let b = Math.min(255, Math.round(clothRgb[2] * light))

      // Render balls sitting on the cloth
      for (const ball of balls) {
        const dx = x - ball.pos.x
        const dy = y - ball.pos.y
        const d = Math.hypot(dx, dy)
        if (d <= BALL_RADIUS) {
          if (ball.stripe && Math.abs(dy) > BALL_RADIUS * 0.42) {
            r = 245
            g = 244
            b = 238
          } else {
            // Subtle 3D shading + tiny white highlight
            const shade = 0.85 + 0.15 * Math.max(0, 1 - d / BALL_RADIUS)
            r = Math.min(255, Math.round(ball.rgb[0] * shade))
            g = Math.min(255, Math.round(ball.rgb[1] * shade))
            b = Math.min(255, Math.round(ball.rgb[2] * shade))
          }
          break
        }
      }

      data[off] = r
      data[off + 1] = g
      data[off + 2] = b
    }
  }

  // Sanity check that HInv works
  expect(projectTablePointToImage(HInv, { x: 0, y: 0 })).not.toBeNull()

  return { width, height, data }
}

describe('On-device Photo Tracing CV (auto table corners + ball detection & color ID)', () => {
  it('1. Auto-detects 4 corners (even with pocket cutouts) and classifies balls on a tournament blue side-view table', () => {
    const trueCorners: [ImagePoint, ImagePoint, ImagePoint, ImagePoint] = [
      { u: 95, v: 95 }, // TL
      { u: 545, v: 95 }, // TR
      { u: 590, v: 330 }, // BR
      { u: 50, v: 330 }, // BL
    ]

    const balls: SyntheticBall[] = [
      { id: 'cue', pos: { x: -0.62, y: 0.08 }, rgb: [246, 244, 236] },
      { id: 1, pos: { x: 0.25, y: 0.24 }, rgb: [244, 206, 18] },
      { id: 2, pos: { x: 0.65, y: -0.22 }, rgb: [24, 72, 212] },
      { id: 3, pos: { x: -0.15, y: -0.28 }, rgb: [220, 32, 32] },
      { id: 8, pos: { x: -0.78, y: -0.3 }, rgb: [18, 18, 22] },
      { id: 9, pos: { x: 0.78, y: 0.28 }, rgb: [244, 206, 18], stripe: true },
    ]

    const img = renderSyntheticTablePhoto({
      width: 640,
      height: 400,
      viewMode: 'side',
      corners: trueCorners,
      clothRgb: [28, 118, 178], // Tournament Simonis blue
      balls,
    })

    const table = detectTableCorners(img)
    expect(table).not.toBeNull()
    expect(table!.suggestedViewMode).toBe('side')

    // All 4 auto-detected corners should land within ~10 px of true rail intersections
    for (let i = 0; i < 4; i++) {
      const err = Math.hypot(
        table!.corners[i]!.u - trueCorners[i]!.u,
        table!.corners[i]!.v - trueCorners[i]!.v,
      )
      expect(err).toBeLessThan(12)
    }

    // Detect & classify all 6 balls inside the auto-detected quad
    const detected = detectBallsInQuad(img, table!.corners, table!.suggestedViewMode)
    expect(detected.length).toBe(6)

    for (const expected of balls) {
      const match = detected.find((d) => d.id === expected.id)
      expect(match, `Expected ball ${expected.id} to be detected & classified`).toBeDefined()
      const posErrM = Math.hypot(
        match!.tablePoint.x - expected.pos.x,
        match!.tablePoint.y - expected.pos.y,
      )
      expect(posErrM).toBeLessThan(0.05) // within 5 cm on a 9 ft table!
    }
  })

  it('2. Auto-detects an end-view green cloth perspective photo and maps balls accurately', () => {
    const trueCorners: [ImagePoint, ImagePoint, ImagePoint, ImagePoint] = [
      { u: 190, v: 65 }, // TL (far-left)
      { u: 450, v: 65 }, // TR (far-right)
      { u: 570, v: 365 }, // BR (near-right)
      { u: 70, v: 365 }, // BL (near-left)
    ]

    const balls: SyntheticBall[] = [
      { id: 'cue', pos: { x: -0.55, y: 0.05 }, rgb: [248, 246, 240] },
      { id: 1, pos: { x: 0.45, y: 0.18 }, rgb: [242, 200, 20] },
      { id: 3, pos: { x: 0.1, y: -0.25 }, rgb: [218, 30, 34] },
      { id: 5, pos: { x: -0.1, y: 0.3 }, rgb: [240, 118, 20] },
    ]

    const img = renderSyntheticTablePhoto({
      width: 640,
      height: 420,
      viewMode: 'end',
      corners: trueCorners,
      clothRgb: [24, 114, 76], // Classic green cloth
      balls,
    })

    const table = detectTableCorners(img)
    expect(table).not.toBeNull()
    expect(table!.suggestedViewMode).toBe('end')

    for (let i = 0; i < 4; i++) {
      const err = Math.hypot(
        table!.corners[i]!.u - trueCorners[i]!.u,
        table!.corners[i]!.v - trueCorners[i]!.v,
      )
      expect(err).toBeLessThan(12)
    }

    const detected = detectBallsInQuad(img, table!.corners, table!.suggestedViewMode)
    expect(detected.length).toBe(4)

    for (const expected of balls) {
      const match = detected.find((d) => d.id === expected.id)
      expect(match, `Expected ball ${expected.id} to be detected & classified`).toBeDefined()
      const posErrM = Math.hypot(
        match!.tablePoint.x - expected.pos.x,
        match!.tablePoint.y - expected.pos.y,
      )
      expect(posErrM).toBeLessThan(0.05)
    }
  })

  it('3. Handles inverse homography round-trip cleanly', () => {
    const src: [ImagePoint, ImagePoint, ImagePoint, ImagePoint] = [
      { u: 180, v: 90 },
      { u: 520, v: 100 },
      { u: 600, v: 390 },
      { u: 80, v: 380 },
    ]
    const dst = getCornerTargets('end')
    const H = computeHomography(src, dst)!
    const HInv = invertHomography(H)!
    expect(HInv).not.toBeNull()

    for (let i = 0; i < 4; i++) {
      const back = projectTablePointToImage(HInv, dst[i]!)!
      expect(back.u).toBeCloseTo(src[i]!.u, 4)
      expect(back.v).toBeCloseTo(src[i]!.v, 4)
    }
  })

  it('4. Snaps inward past matching blue cushion cloth onto inner cushion noses and respects 9-Ball mode', () => {
    // True inner playing-surface corners
    const innerCorners: [ImagePoint, ImagePoint, ImagePoint, ImagePoint] = [
      { u: 195, v: 65 },
      { u: 445, v: 65 },
      { u: 555, v: 350 },
      { u: 85, v: 350 },
    ]

    const balls: SyntheticBall[] = [
      { id: 'cue', pos: { x: -0.45, y: -0.35 }, rgb: [248, 247, 240] },
      { id: 2, pos: { x: 0.15, y: 0.2 }, rgb: [20, 96, 178], stripe: true }, // Blue with lots of white badge -> must still be 2 in 9-Ball mode!
      { id: 8, pos: { x: -0.15, y: 0.32 }, rgb: [18, 36, 48] }, // Glossy dark 8-ball reflecting blue cloth
    ]

    const width = 640
    const height = 410
    const img = renderSyntheticTablePhoto({
      width,
      height,
      viewMode: 'end',
      corners: innerCorners,
      clothRgb: [56, 182, 240], // Bright studio tournament blue cloth (V ~ 0.94)
      balls,
    })

    // Paint matching blue cushion tops outside the left, right, and far rails, with a dark shadow crease right on the inner cushion nose!
    const dst = getCornerTargets('end')
    const H = computeHomography(innerCorners, dst)!
    for (let v = 0; v < height; v++) {
      for (let u = 0; u < width; u++) {
        const w = H[6] * u + H[7] * v + H[8]
        if (Math.abs(w) < 1e-8) continue
        const x = (H[0] * u + H[1] * v + H[2]) / w
        const y = (H[3] * u + H[4] * v + H[5]) / w
        const off = (v * width + u) * 4

        const onBlueSideOrFarCushion =
          ((Math.abs(y) > HALF_WIDTH && Math.abs(y) <= HALF_WIDTH + 0.075 && Math.abs(x) <= HALF_LENGTH + 0.06) ||
            (x > HALF_LENGTH && x <= HALF_LENGTH + 0.075 && Math.abs(y) <= HALF_WIDTH + 0.075))
        const onNoseShadow =
          (Math.abs(Math.abs(y) - HALF_WIDTH) < 0.012 && x >= -HALF_LENGTH && x <= HALF_LENGTH) ||
          (Math.abs(x - HALF_LENGTH) < 0.014 && Math.abs(y) <= HALF_WIDTH)

        if (onNoseShadow) {
          img.data[off] = 28
          img.data[off + 1] = 98
          img.data[off + 2] = 136
        } else if (onBlueSideOrFarCushion) {
          img.data[off] = 56
          img.data[off + 1] = 184
          img.data[off + 2] = 242
        }
      }
    }

    const table = detectTableCorners(img)
    expect(table).not.toBeNull()
    expect(table!.suggestedViewMode).toBe('end')

    // Snapped corners should stay close to the TRUE inner playing-surface corners (not the outer blue cushions!)
    for (let i = 0; i < 4; i++) {
      const err = Math.hypot(
        table!.corners[i]!.u - innerCorners[i]!.u,
        table!.corners[i]!.v - innerCorners[i]!.v,
      )
      expect(err).toBeLessThan(14)
    }

    const detected = detectBallsInQuad(img, table!.corners, table!.suggestedViewMode, 0, false, '9ball')
    expect(detected.map((d) => d.id)).toEqual(['cue', 2, 8])
  })

  it('5. Isolates neutral grey cloth inside dark cushion walls and detects ivory cue + colored balls', () => {
    const innerCorners: [ImagePoint, ImagePoint, ImagePoint, ImagePoint] = [
      { u: 170, v: 55 },
      { u: 470, v: 55 },
      { u: 580, v: 345 },
      { u: 60, v: 345 },
    ]

    const balls: SyntheticBall[] = [
      { id: 'cue', pos: { x: -0.35, y: 0.25 }, rgb: [244, 234, 190] }, // Warm ivory cue ball on cool grey cloth
      { id: 3, pos: { x: 0.15, y: -0.22 }, rgb: [216, 32, 42] },
      { id: 6, pos: { x: -0.5, y: -0.25 }, rgb: [22, 74, 58] }, // Dark forest green 6-ball
      { id: 8, pos: { x: 0.05, y: 0.12 }, rgb: [20, 22, 26] },
    ]

    const width = 640
    const height = 400
    const img = renderSyntheticTablePhoto({
      width,
      height,
      viewMode: 'end',
      corners: innerCorners,
      clothRgb: [198, 204, 211], // Neutral cool tournament grey cloth
      balls,
    })

    // Surround the grey cloth with warm grey wood rails & grey floor (separated by dark cushion walls)
    const dst = getCornerTargets('end')
    const H = computeHomography(innerCorners, dst)!
    for (let v = 0; v < height; v++) {
      for (let u = 0; u < width; u++) {
        const w = H[6] * u + H[7] * v + H[8]
        if (Math.abs(w) < 1e-8) continue
        const x = (H[0] * u + H[1] * v + H[2]) / w
        const y = (H[3] * u + H[4] * v + H[5]) / w
        if (Math.abs(x) <= HALF_LENGTH && Math.abs(y) <= HALF_WIDTH) continue
        const off = (v * width + u) * 4
        const inDarkWall =
          Math.abs(x) <= HALF_LENGTH + 0.045 && Math.abs(y) <= HALF_WIDTH + 0.045
        if (inDarkWall) {
          img.data[off] = 108
          img.data[off + 1] = 112
          img.data[off + 2] = 118
        } else {
          img.data[off] = 196
          img.data[off + 1] = 186
          img.data[off + 2] = 172 // Warm grey wood/floor
        }
      }
    }

    const table = detectTableCorners(img)
    expect(table).not.toBeNull()
    expect(table!.suggestedViewMode).toBe('end')
    for (let i = 0; i < 4; i++) {
      expect(
        Math.hypot(
          table!.corners[i]!.u - innerCorners[i]!.u,
          table!.corners[i]!.v - innerCorners[i]!.v,
        ),
      ).toBeLessThan(14)
    }

    const detected = detectBallsInQuad(img, table!.corners, table!.suggestedViewMode, 0, false, '9ball')
    expect(detected.map((d) => d.id)).toEqual(['cue', 3, 6, 8])
  })

  it('6. Recognizes Aramith TV pink 4-ball alongside red 3-ball and orange 5-ball on green cloth', () => {
    const innerCorners: [ImagePoint, ImagePoint, ImagePoint, ImagePoint] = [
      { u: 165, v: 55 },
      { u: 475, v: 55 },
      { u: 560, v: 355 },
      { u: 80, v: 355 },
    ]

    const balls: SyntheticBall[] = [
      { id: 'cue', pos: { x: -0.45, y: 0.1 }, rgb: [248, 248, 242] },
      { id: 3, pos: { x: -0.25, y: 0.3 }, rgb: [185, 24, 20] }, // Deep crimson red 3
      { id: 4, pos: { x: 0.05, y: -0.05 }, rgb: [246, 116, 126] }, // Aramith TV pastel pink 4
      { id: 5, pos: { x: -0.15, y: -0.28 }, rgb: [246, 108, 20] }, // Bright saturated orange 5
    ]

    const img = renderSyntheticTablePhoto({
      width: 640,
      height: 410,
      viewMode: 'end',
      corners: innerCorners,
      clothRgb: [60, 174, 66], // Classic green cloth
      balls,
    })

    const table = detectTableCorners(img)
    expect(table).not.toBeNull()
    expect(table!.suggestedViewMode).toBe('end')

    const detected = detectBallsInQuad(img, table!.corners, table!.suggestedViewMode, 0, false, '9ball')
    expect(detected.map((d) => d.id)).toEqual(['cue', 3, 4, 5])
  })
})
