import { describe, expect, it } from 'vitest'
import { BALL_DIAMETER, BALL_RADIUS, HALF_LENGTH, HALF_WIDTH, type Layout, type Point } from '../table'
import { ensurePoolPhysicsConfigured, powerToSpeedMs, simulate, SIMULATION_DT, strikeToVendorOffset } from './engine'
import { Ball, State } from './vendor/ball'
import { I, m } from './vendor/constants'
import { cueStrike } from './vendor/physics'
import { Table } from './vendor/table'
import { Vector3 } from './vendor/vec3'

function angleBetween(a: Point, b: Point): number {
  return Math.atan2(b.y - a.y, b.x - a.x)
}

function normalizeAngleDiff(a: number, b: number): number {
  let d = a - b
  while (d > Math.PI) d -= 2 * Math.PI
  while (d < -Math.PI) d += 2 * Math.PI
  return d
}

describe('Section 4.5 physics rules — no impossible reactions', () => {
  it('1. Object ball leaves along the line between centres at contact (within throw tolerance)', () => {
    const cuePos = { x: -0.4, y: 0 }
    const objPos = { x: 0.2, y: 0.025 } // slight cut
    const layout: Layout = {
      balls: [
        { id: 'cue', position: cuePos },
        { id: 1, position: objPos },
      ],
    }
    const res = simulate(layout, { tipsRight: 0, tipsHigh: 0, power: 5 }, 0)
    expect(res.firstHitBallId).toBe(1)

    const obPath = res.paths['1']!
    expect(obPath.length).toBeGreaterThan(3)

    // Find contact position of cue ball: travelling along y=0, hits ball at (0.2, 0.025)
    const dy = objPos.y - cuePos.y
    const dxContact = Math.sqrt(BALL_DIAMETER * BALL_DIAMETER - dy * dy)
    const cueAtContact = { x: objPos.x - dxContact, y: cuePos.y }
    const idealLineAngle = angleBetween(cueAtContact, objPos)

    const obLeaveAngle = angleBetween(obPath[0]!, obPath[Math.min(5, obPath.length - 1)]!)
    const diffDeg = (Math.abs(normalizeAngleDiff(obLeaveAngle, idealLineAngle)) * 180) / Math.PI
    // Allow a few degrees for throw (typically 1-5 deg)
    expect(diffDeg).toBeLessThan(6)
  })

  it('2. Cue ball hitting object ball left side sends OB right and CB left, and mirror case is true', () => {
    // Shooting along +x: object ball is at y = 0.
    // Hitting OB's LEFT side (seen from behind cue ball looking +x) means cue ball is at y = +0.025 (left of +x).
    // Expected: OB goes RIGHT (-y), CB first deflects LEFT (+y).
    const hitLeftLayout: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.3, y: 0.025 } },
        { id: 1, position: { x: 0.2, y: 0 } },
      ],
    }
    const resLeft = simulate(hitLeftLayout, { tipsRight: 0, tipsHigh: 0, power: 5 }, 0)
    const obLeftEnd = resLeft.paths['1']![Math.min(10, resLeft.paths['1']!.length - 1)]!
    const cbLeftPath = resLeft.paths['cue']!
    // Find CB position shortly after contact (x > 0.14)
    const cbAfterLeft = cbLeftPath.find((p) => p.x > 0.18) ?? cbLeftPath[cbLeftPath.length - 1]!
    expect(obLeftEnd.y).toBeLessThan(-0.01) // OB went right (-y)
    expect(cbAfterLeft.y).toBeGreaterThan(0.03) // CB went left (+y)

    // Mirror case: cue ball hits OB's RIGHT side (y = -0.025) -> OB goes LEFT (+y), CB goes RIGHT (-y)
    const hitRightLayout: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.3, y: -0.025 } },
        { id: 1, position: { x: 0.2, y: 0 } },
      ],
    }
    const resRight = simulate(hitRightLayout, { tipsRight: 0, tipsHigh: 0, power: 5 }, 0)
    const obRightEnd = resRight.paths['1']![Math.min(10, resRight.paths['1']!.length - 1)]!
    const cbRightPath = resRight.paths['cue']!
    const cbAfterRight = cbRightPath.find((p) => p.x > 0.18) ?? cbRightPath[cbRightPath.length - 1]!
    expect(obRightEnd.y).toBeGreaterThan(0.01) // OB went left (+y)
    expect(cbAfterRight.y).toBeLessThan(-0.03) // CB went right (-y)
  })

  it('3 & 4. Stun leaves near tangent line; follow bends forward from tangent; draw bends back', () => {
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.3, y: 0 } },
        { id: 1, position: { x: 0.1, y: -0.028 } }, // ~30 deg cut: OB goes -y, tangent goes +y/+x
      ],
    }

    // Calculate low spin that arrives with ~0 forward/back spin (stun) at contact over 0.34 m
    const stunRes = simulate(layout, { tipsRight: 0, tipsHigh: -1.15, power: 5 }, 0)
    const followRes = simulate(layout, { tipsRight: 0, tipsHigh: 2.0, power: 5 }, 0)
    const drawRes = simulate(layout, { tipsRight: 0, tipsHigh: -2.8, power: 5 }, 0)

    const stunFinal = stunRes.finalPositions['cue']!
    const followFinal = followRes.finalPositions['cue']!
    const drawFinal = drawRes.finalPositions['cue']!

    // Calculate geometric tangent line direction at contact
    const dy = -0.028
    const dxContact = Math.sqrt(BALL_DIAMETER * BALL_DIAMETER - dy * dy)
    const contactPt = { x: 0.1 - dxContact, y: 0 }
    const lineOfCentersAngle = angleBetween(contactPt, { x: 0.1, y: -0.028 })
    const tangentAngle = lineOfCentersAngle + Math.PI / 2

    // Stun should leave close to the tangent line
    const cbStunPath = stunRes.paths['cue']!
    const idxAfter = cbStunPath.findIndex((p) => p.y > 0.08)
    expect(idxAfter).toBeGreaterThan(0)
    const stunLeaveAngle = angleBetween(contactPt, cbStunPath[idxAfter]!)
    const stunDiffDeg = (Math.abs(normalizeAngleDiff(stunLeaveAngle, tangentAngle)) * 180) / Math.PI
    expect(stunDiffDeg).toBeLessThan(12)

    // Follow must finish further forward (+x) than stun, and draw must pull further back (-x) than stun
    expect(followFinal.x).toBeGreaterThan(stunFinal.x + 0.1)
    expect(drawFinal.x).toBeLessThan(stunFinal.x - 0.1)
  })

  it('5. Straight shot: draw comes back, stun stops almost dead, follow goes forward', () => {
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.3, y: 0 } },
        { id: 1, position: { x: 0.1, y: 0 } },
      ],
    }
    const contactX = 0.1 - BALL_DIAMETER // ~0.04285

    const drawRes = simulate(layout, { tipsRight: 0, tipsHigh: -2.8, power: 6 }, 0)
    // Low hit calibrated so forward roll cancels backspin right at contact (true stun)
    const stunRes = simulate(layout, { tipsRight: 0, tipsHigh: -1.15, power: 5 }, 0)
    const followRes = simulate(layout, { tipsRight: 0, tipsHigh: 2.0, power: 5 }, 0)

    expect(drawRes.finalPositions['cue']!.x).toBeLessThan(contactX - 0.15)
    expect(Math.abs(stunRes.finalPositions['cue']!.x - contactX)).toBeLessThan(0.08)
    expect(followRes.finalPositions['cue']!.x).toBeGreaterThan(contactX + 0.2)
  })

  it('6. With no side spin, cue ball leaves a rail on the opposite side of the perpendicular', () => {
    const layout: Layout = {
      balls: [{ id: 'cue', position: { x: -0.3, y: 0 } }],
    }
    // Shoot diagonally up-right (+40 deg) into the top rail (+y)
    const res = simulate(layout, { tipsRight: 0, tipsHigh: 0, power: 5 }, (40 * Math.PI) / 180)
    const cushionEv = res.events.find((e) => e.type === 'cushion')
    expect(cushionEv).toBeDefined()
    const path = res.paths['cue']!
    // Find peak y (rail contact)
    let peakIdx = 0
    for (let i = 1; i < path.length; i++) {
      if (path[i]!.y > path[peakIdx]!.y) peakIdx = i
    }
    const afterBounce = path[Math.min(peakIdx + 8, path.length - 1)]!
    const bouncePt = path[peakIdx]!
    // Came from left (-x) heading +x/+y -> must rebound continuing +x and moving -y (opposite side of perpendicular)
    expect(afterBounce.x).toBeGreaterThan(bouncePt.x + 0.02)
    expect(afterBounce.y).toBeLessThan(bouncePt.y - 0.02)
  })

  it('7. Right spin straight into a rail rebounds to shooter right; left spin rebounds to shooter left', () => {
    // Shooting straight along +x into foot rail (+x).
    // Shooter looks along +x -> shooter's RIGHT is -y, shooter's LEFT is +y.
    const layout: Layout = {
      balls: [{ id: 'cue', position: { x: 0.4, y: 0 } }],
    }
    const rightSpin = simulate(layout, { tipsRight: 2.5, tipsHigh: 0, power: 5 }, 0)
    const leftSpin = simulate(layout, { tipsRight: -2.5, tipsHigh: 0, power: 5 }, 0)

    expect(rightSpin.cueBallRailContacts).toBeGreaterThanOrEqual(1)
    expect(leftSpin.cueBallRailContacts).toBeGreaterThanOrEqual(1)
    expect(rightSpin.finalPositions['cue']!.y).toBeLessThan(-0.08) // shooter's right (-y)
    expect(leftSpin.finalPositions['cue']!.y).toBeGreaterThan(0.08) // shooter's left (+y)
  })

  it('8. Balls never pass through each other or through the rails', () => {
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.9, y: 0.1 } },
        { id: 1, position: { x: 0.1, y: 0.1 } },
        { id: 2, position: { x: 0.1 + BALL_DIAMETER + 0.002, y: 0.11 } },
        { id: 3, position: { x: 0.3, y: 0.25 } },
      ],
    }
    const res = simulate(layout, { tipsRight: 0.5, tipsHigh: 1, power: 9 }, 0)
    expect(res.stoppedCleanly).toBe(true)

    // Check every sampled point stays inside the table (unless pocketed)
    for (const [id, pts] of Object.entries(res.paths)) {
      const wasPocketed = res.pocketedBalls.some((p) => String(p.id) === id)
      if (wasPocketed) continue
      for (const p of pts) {
        expect(Math.abs(p.x)).toBeLessThanOrEqual(HALF_LENGTH - BALL_RADIUS + 0.015)
        expect(Math.abs(p.y)).toBeLessThanOrEqual(HALF_WIDTH - BALL_RADIUS + 0.015)
      }
    }

    // Final resting positions of all balls on table must not overlap
    const finalEntries = Object.values(res.finalPositions)
    for (let i = 0; i < finalEntries.length; i++) {
      for (let j = i + 1; j < finalEntries.length; j++) {
        const d = Math.hypot(
          finalEntries[i]!.x - finalEntries[j]!.x,
          finalEntries[i]!.y - finalEntries[j]!.y,
        )
        expect(d).toBeGreaterThanOrEqual(BALL_DIAMETER - 0.004)
      }
    }
  })

  it('9. Balls never gain energy from a collision or a rail', () => {
    ensurePoolPhysicsConfigured()
    const totalEnergy = (balls: Ball[]): number => {
      let E = 0
      for (const b of balls) {
        if (!b.onTable()) continue
        E += 0.5 * m * b.vel.lengthSq() + 0.5 * I * b.rvel.lengthSq()
      }
      return E
    }

    // Test both ball-ball collision and rail bounce with side/top/bottom spin
    const scenarios = [
      {
        balls: [new Ball(new Vector3(-0.3, 0, 0), 0, 'cue'), new Ball(new Vector3(0.1, 0.02, 0), 1, '1')],
        strike: { tipsRight: 1.5, tipsHigh: 1.5, power: 7 },
        angle: 0,
      },
      {
        balls: [new Ball(new Vector3(0.4, 0, 0), 0, 'cue')],
        strike: { tipsRight: 2.0, tipsHigh: -1.5, power: 8 },
        angle: 0.35,
      },
    ]

    for (const sc of scenarios) {
      const table = new Table(sc.balls)
      const struck = cueStrike(sc.angle, powerToSpeedMs(sc.strike.power), strikeToVendorOffset(sc.strike), 0)
      sc.balls[0]!.vel.copy(struck.vel)
      sc.balls[0]!.rvel.copy(struck.rvel)
      sc.balls[0]!.state = State.Sliding

      let prevE = totalEnergy(sc.balls)
      let prevOutcomes = 0
      for (let step = 0; step < 4000 && !table.allStationary(); step++) {
        expect(table.advance(SIMULATION_DT)).toBe(true)
        const currE = totalEnergy(sc.balls)
        const newOutcomes = table.outcome.slice(prevOutcomes)
        prevOutcomes = table.outcome.length
        if (newOutcomes.length > 0) {
          // Collision or rail bounce MUST strictly never gain energy
          expect(currE).toBeLessThanOrEqual(prevE + 1e-4)
        }
        // Overall step energy must never gain noticeably
        if (currE > prevE + 1e-3) {
          throw new Error(
            `Energy jump at step ${step}: ${prevE.toFixed(5)} -> ${currE.toFixed(5)}, events=${newOutcomes.map((o) => o.type).join(',')}, states=${sc.balls.map((b) => b.state).join(',')}`,
          )
        }
        prevE = currE
      }
      expect(table.outcome.length).toBeGreaterThan(0)
    }
  })

  it('10. Mirrored layouts give mirrored results', () => {
    const layoutA: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.5, y: 0.2 } },
        { id: 1, position: { x: 0.2, y: 0.15 } },
      ],
    }
    const layoutB: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.5, y: -0.2 } },
        { id: 1, position: { x: 0.2, y: -0.15 } },
      ],
    }
    const aimA = -0.08
    const resA = simulate(layoutA, { tipsRight: 1.5, tipsHigh: 1.0, power: 6 }, aimA)
    const resB = simulate(layoutB, { tipsRight: -1.5, tipsHigh: 1.0, power: 6 }, -aimA)

    expect(resA.finalPositions['cue']!.x).toBeCloseTo(resB.finalPositions['cue']!.x, 2)
    expect(resA.finalPositions['cue']!.y).toBeCloseTo(-resB.finalPositions['cue']!.y, 2)
    if (resA.finalPositions['1'] && resB.finalPositions['1']) {
      expect(resA.finalPositions['1'].x).toBeCloseTo(resB.finalPositions['1'].x, 2)
      expect(resA.finalPositions['1'].y).toBeCloseTo(-resB.finalPositions['1'].y, 2)
    }
  })

  it('11. Accurately classifies cue-ball contact state at impact (stun vs rolling vs draw vs follow)', () => {
    // Soft centre-ball over 65 cm transitions to natural forward roll before contact
    const longSoft: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.45, y: 0 } },
        { id: 1, position: { x: 0.2, y: 0 } },
      ],
    }
    const resRolling = simulate(longSoft, { tipsRight: 0, tipsHigh: 0, power: 4 }, 0)
    expect(resRolling.cueContactState).toBe('rolling')
    expect(resRolling.cueContactRollRatio).toBeGreaterThan(0.75)

    // Short firm centre-ball arrives sliding (stun at contact)
    const shortFirm: Layout = {
      balls: [
        { id: 'cue', position: { x: 0.0, y: 0 } },
        { id: 1, position: { x: 0.2, y: 0 } },
      ],
    }
    const resStun = simulate(shortFirm, { tipsRight: 0, tipsHigh: 0, power: 7 }, 0)
    expect(resStun.cueContactState).toBe('stun')
    expect(Math.abs(resStun.cueContactRollRatio ?? 1)).toBeLessThanOrEqual(0.28)

    // Strong low hit arrives with backspin (draw)
    const resDraw = simulate(shortFirm, { tipsRight: 0, tipsHigh: -2.5, power: 6 }, 0)
    expect(resDraw.cueContactState).toBe('draw')
    expect(resDraw.cueContactRollRatio).toBeLessThan(-0.22)

    // Close-range strong high hit arrives with true overspin (follow, > 102% natural roll)
    const closeHigh: Layout = {
      balls: [
        { id: 'cue', position: { x: 0.0, y: 0 } },
        { id: 1, position: { x: 0.08, y: 0 } },
      ],
    }
    const resFollow = simulate(closeHigh, { tipsRight: 0, tipsHigh: 3, power: 7 }, 0)
    expect(resFollow.cueContactState).toBe('follow')
    expect(resFollow.cueContactRollRatio).toBeGreaterThan(1.02)
  })

  it('12. Cloth speed presets (slow < medium < fast) noticeably change cue-ball roll distance', () => {
    const emptyRoll: Layout = {
      balls: [{ id: 'cue', position: { x: -1.0, y: 0 } }],
    }
    const strike = { tipsRight: 0, tipsHigh: 1, power: 2.2 }
    const slowRes = simulate(emptyRoll, strike, 0, { clothSpeed: 'slow' })
    const medRes = simulate(emptyRoll, strike, 0, { clothSpeed: 'medium' })
    const fastRes = simulate(emptyRoll, strike, 0, { clothSpeed: 'fast' })

    const slowTravel = slowRes.finalPositions['cue']!.x - -1.0
    const medTravel = medRes.finalPositions['cue']!.x - -1.0
    const fastTravel = fastRes.finalPositions['cue']!.x - -1.0

    expect(slowTravel).toBeLessThan(medTravel - 0.15)
    expect(fastTravel).toBeGreaterThan(medTravel + 0.15)

    // Restore default medium cloth speed
    simulate(emptyRoll, strike, 0, { clothSpeed: 'medium' })
  })

  it('13. On-demand frame recording produces monotonic 60fps frames and drops pocketed balls cleanly', () => {
    const straightPot: Layout = {
      balls: [
        { id: 'cue', position: { x: 0.25, y: 0.125 } },
        { id: 1, position: { x: 0.85, y: 0.425 } },
      ],
    }
    const aim = Math.atan2(0.425 - 0.125, 0.85 - 0.25)

    // Off by default -> zero search overhead
    const withoutFrames = simulate(straightPot, { tipsRight: 0, tipsHigh: -1, power: 5 }, aim)
    expect(withoutFrames.frames).toBeUndefined()

    // Enabled on demand -> monotonic timestamps, starts at 0, drops 1-ball when potted
    const withFrames = simulate(straightPot, { tipsRight: 0, tipsHigh: -1, power: 5 }, aim, {
      recordPaths: false,
      recordFrames: true,
      frameIntervalMs: 16,
    })
    expect(withFrames.frames).toBeDefined()
    expect(withFrames.frames!.length).toBeGreaterThan(10)
    expect(withFrames.frames![0]!.timeMs).toBe(0)
    expect(withFrames.frames![0]!.balls.length).toBe(2)

    for (let i = 1; i < withFrames.frames!.length; i++) {
      expect(withFrames.frames![i]!.timeMs).toBeGreaterThan(withFrames.frames![i - 1]!.timeMs)
    }

    const lastFrame = withFrames.frames![withFrames.frames!.length - 1]!
    // 1-ball should be pocketed and absent from final frame; cue ball should match finalPositions
    expect(lastFrame.balls.some((b) => b.id === 1)).toBe(false)
    const cueFinal = lastFrame.balls.find((b) => b.id === 'cue')
    expect(cueFinal).toBeDefined()
    expect(cueFinal!.position.x).toBeCloseTo(withFrames.finalPositions['cue']!.x, 3)
    expect(cueFinal!.position.y).toBeCloseTo(withFrames.finalPositions['cue']!.y, 3)
  })
})
