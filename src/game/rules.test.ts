import { describe, expect, it } from 'vitest'
import { validateLayout } from '../table'
import { simulate } from '../physics'
import { computeMiniclipAimGuide } from './aimGuide'
import {
  createInitialGameState,
  createOpeningRack,
  evaluateGameShot,
  gamePowerToSpeedMs,
  getLegalTargetBallIds,
} from './rules'

describe('Play Pool Mini-Game — 8-Ball, 9-Ball & 10-Ball Rules Engine', () => {
  it('builds valid, non-overlapping opening racks for 8-ball (15), 9-ball (9), and 10-ball (10)', () => {
    const rack8 = createOpeningRack('8-ball')
    expect(rack8.balls).toHaveLength(16) // cue + 15 object balls
    expect(validateLayout(rack8).valid).toBe(true)

    const rack9 = createOpeningRack('9-ball')
    expect(rack9.balls).toHaveLength(10) // cue + 9 object balls
    expect(validateLayout(rack9).valid).toBe(true)

    const rack10 = createOpeningRack('10-ball')
    expect(rack10.balls).toHaveLength(11) // cue + 10 object balls
    expect(validateLayout(rack10).valid).toBe(true)
  })

  it('8-Ball: assigns Solids/Stripes on first clean post-break pot, alternates on miss, and awards win on legal 8-ball pot', () => {
    // Post-break open table: Player 1 pots the 1-ball (solid) cleanly
    const state = {
      ...createInitialGameState('8-ball'),
      isBreakShot: false,
      ballInHand: false,
      kitchenOnly: false,
      layout: {
        balls: [
          { id: 'cue' as const, position: { x: 0.25, y: 0.125 } },
          { id: 1 as const, position: { x: 0.85, y: 0.425 } }, // straight into top-right
          { id: 9 as const, position: { x: -0.5, y: -0.3 } },
          { id: 8 as const, position: { x: 0.0, y: -0.3 } },
        ],
      },
    }

    const aim = Math.atan2(0.425 - 0.125, 0.85 - 0.25)
    const sim = simulate(state.layout, { tipsRight: 0, tipsHigh: -1, power: 5 }, aim)
    const afterPot = evaluateGameShot(state, sim)

    expect(afterPot.currentPlayer).toBe(1) // shoot again!
    expect(afterPot.groups[1]).toBe('solids')
    expect(afterPot.groups[2]).toBe('stripes')
    expect(afterPot.lastShotFoul).toBe(false)
    // Player 1 cleared the only solid on table -> legal target is now ONLY the 8-ball!
    expect(getLegalTargetBallIds(afterPot)).toEqual([8])

    // If Player 1 misses completely -> foul & Ball in Hand for Player 2
    const missSim = simulate(afterPot.layout, { tipsRight: 0, tipsHigh: 0, power: 4 }, Math.PI)
    const afterFoul = evaluateGameShot(afterPot, missSim)
    expect(afterFoul.currentPlayer).toBe(2)
    expect(afterFoul.ballInHand).toBe(true)
    expect(afterFoul.lastShotFoul).toBe(true)
  })

  it('8-Ball: pocketing the 8-ball early loses the game immediately', () => {
    const state = {
      ...createInitialGameState('8-ball'),
      isBreakShot: false,
      ballInHand: false,
      kitchenOnly: false,
      groups: { 1: 'solids' as const, 2: 'stripes' as const },
      layout: {
        balls: [
          { id: 'cue' as const, position: { x: 0.25, y: 0.125 } },
          { id: 8 as const, position: { x: 0.85, y: 0.425 } },
          { id: 2 as const, position: { x: -0.6, y: -0.2 } }, // Player 1 still has a solid left!
          { id: 10 as const, position: { x: -0.6, y: 0.2 } },
        ],
      },
    }
    const aim = Math.atan2(0.425 - 0.125, 0.85 - 0.25)
    const sim = simulate(state.layout, { tipsRight: 0, tipsHigh: -1, power: 5 }, aim)
    const next = evaluateGameShot(state, sim)
    expect(next.winner).toBe(2)
    expect(next.lastShotFoul).toBe(true)
  })

  it('9-Ball & 10-Ball: enforces lowest ball first, wins on legal money ball, and re-spots money ball on foul', () => {
    // 9-Ball: Player 1 legally pots the 9-ball (last ball) -> wins!
    const state9 = {
      ...createInitialGameState('9-ball'),
      isBreakShot: false,
      ballInHand: false,
      kitchenOnly: false,
      layout: {
        balls: [
          { id: 'cue' as const, position: { x: 0.25, y: 0.125 } },
          { id: 9 as const, position: { x: 0.85, y: 0.425 } },
        ],
      },
    }
    const aim = Math.atan2(0.425 - 0.125, 0.85 - 0.25)
    const simWin = simulate(state9.layout, { tipsRight: 0, tipsHigh: -1, power: 5 }, aim)
    const afterWin = evaluateGameShot(state9, simWin)
    expect(afterWin.winner).toBe(1)

    // 10-Ball: Player 1 hits the 10-ball directly while the 2-ball is still on the table -> FOUL & 10-ball re-spotted!
    const state10 = {
      ...createInitialGameState('10-ball'),
      isBreakShot: false,
      ballInHand: false,
      kitchenOnly: false,
      layout: {
        balls: [
          { id: 'cue' as const, position: { x: 0.25, y: 0.125 } },
          { id: 10 as const, position: { x: 0.85, y: 0.425 } },
          { id: 2 as const, position: { x: -0.5, y: -0.2 } },
        ],
      },
    }
    const simFoul = simulate(state10.layout, { tipsRight: 0, tipsHigh: -1, power: 5 }, aim)
    const afterFoul = evaluateGameShot(state10, simFoul)
    expect(afterFoul.winner).toBeNull()
    expect(afterFoul.currentPlayer).toBe(2)
    expect(afterFoul.ballInHand).toBe(true)
    expect(afterFoul.layout.balls.some((b) => b.id === 10)).toBe(true) // re-spotted!
  })

  it('computes Miniclip aim guide accurately and flags illegal first targets', () => {
    const balls = [
      { id: 'cue' as const, position: { x: 0, y: 0 } },
      { id: 1 as const, position: { x: 0.5, y: 0 } },
      { id: 9 as const, position: { x: -0.5, y: 0 } },
    ]
    const legalGuide = computeMiniclipAimGuide(balls[0]!.position, 0, balls, [1])
    expect(legalGuide.hitBallId).toBe(1)
    expect(legalGuide.isLegalHit).toBe(true)
    expect(legalGuide.objectRayEnd).toBeDefined()

    const illegalGuide = computeMiniclipAimGuide(balls[0]!.position, Math.PI, balls, [1])
    expect(illegalGuide.hitBallId).toBe(9)
    expect(illegalGuide.isLegalHit).toBe(false)
  })

  it('delivers an explosive, clean break scatter at Power 10 across 8-ball, 9-ball, and 10-ball with zero tunneling', () => {
    for (const mode of ['8-ball', '9-ball', '10-ball'] as const) {
      const state = createInitialGameState(mode)
      const speedMs = gamePowerToSpeedMs(10, true)
      expect(speedMs).toBeGreaterThanOrEqual(9.0)

      const sim = simulate(state.layout, { tipsRight: 0, tipsHigh: 0, power: 10 }, 0, {
        recordPaths: false,
        maxTimeSeconds: 16,
        speedMsOverride: speedMs,
      })

      expect(sim.stoppedCleanly).toBe(true)

      // Count how many object balls moved > 15 cm OR were pocketed on the break
      let scatteredCount = 0
      for (const b of state.layout.balls) {
        if (b.id === 'cue') continue
        const endPos = sim.finalPositions[String(b.id)]
        if (!endPos) {
          scatteredCount++ // pocketed!
        } else if (Math.hypot(endPos.x - b.position.x, endPos.y - b.position.y) > 0.15) {
          scatteredCount++
        }
      }
      const minExpected = mode === '8-ball' ? 9 : 6
      expect(scatteredCount).toBeGreaterThanOrEqual(minExpected)

      // Post-break layout must stay 100% valid (zero balls overlapping or outside rails)
      const next = evaluateGameShot(state, sim)
      expect(validateLayout(next.layout).valid).toBe(true)
    }
  })

  it('makes Power 1 a crisp usable touch shot (~2 m roll) instead of stopping dead-short', () => {
    const emptyTable = { balls: [{ id: 'cue' as const, position: { x: -1.0, y: 0 } }] }
    const sim = simulate(emptyTable, { tipsRight: 0, tipsHigh: 0, power: 1 }, 0, {
      recordPaths: false,
      speedMsOverride: gamePowerToSpeedMs(1, false),
    })
    const travelM = sim.finalPositions['cue']!.x - -1.0
    expect(travelM).toBeGreaterThan(1.4)
  })
})
