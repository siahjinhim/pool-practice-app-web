import { describe, expect, it } from 'vitest'
import { validateLayout } from '../table'
import { simulate } from '../physics'
import { computeMiniclipAimGuide } from './aimGuide'
import {
  GAME_CLOTH_FRICTION,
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

  it('computes throw-accurate Miniclip aim guide that matches real physics on long cut shots', () => {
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

    // Real cut shot with English (CIT + SIT throw): yellow guide line must match actual object-ball travel within < 0.5 deg!
    const cutBalls = [
      { id: 'cue' as const, position: { x: -0.65, y: -0.22 } },
      { id: 1 as const, position: { x: -0.1, y: 0.02 } },
    ]
    // Aim ~28 deg cut onto the 1-ball with 1.5 tips right spin at Power 5
    const directAngle = Math.atan2(0.02 - -0.22, -0.1 - -0.65)
    const cutAim = directAngle - 0.042
    const strike = { tipsRight: 1.5, tipsHigh: 0, power: 5 }
    const speedMs = gamePowerToSpeedMs(5, false)
    const cloth = GAME_CLOTH_FRICTION.medium

    const guide = computeMiniclipAimGuide(cutBalls[0]!.position, cutAim, cutBalls, [1], {
      strike,
      speedMsOverride: speedMs,
      rollingMuOverride: cloth.rollingMu,
      slidingMuSOverride: cloth.slidingMuS,
    })
    expect(guide.hitBallId).toBe(1)
    expect(guide.objectRayEnd).toBeDefined()

    const realSim = simulate({ balls: cutBalls }, strike, cutAim, {
      recordPaths: true,
      pathMinSpacing: 0.01,
      speedMsOverride: speedMs,
      rollingMuOverride: cloth.rollingMu,
      slidingMuSOverride: cloth.slidingMuS,
    })
    const objPath = realSim.paths['1']!
    const p0 = objPath[0]!
    // Pick the point ~0.45 m downrange (before any rail bounce) to verify long-shot accuracy!
    const pFar =
      objPath.find((pt) => Math.hypot(pt.x - p0.x, pt.y - p0.y) >= 0.4) ??
      objPath[objPath.length - 1]!

    const guideAngle = Math.atan2(
      guide.objectRayEnd!.y - cutBalls[1]!.position.y,
      guide.objectRayEnd!.x - cutBalls[1]!.position.x,
    )
    const actualAngle = Math.atan2(pFar.y - p0.y, pFar.x - p0.x)
    const diffDeg = Math.abs(((guideAngle - actualAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * (180 / Math.PI)
    expect(diffDeg).toBeLessThan(0.5)
  })

  it('WPA 10-Ball: enforces Call Pocket, fluke turn-pass (no foul), no early 10-ball win, and no break-win', () => {
    const aimToTopRight = Math.atan2(0.425 - 0.125, 0.85 - 0.25)

    // 1. Call Pocket on a lower ball: calling the RIGHT pocket keeps turn; calling the WRONG pocket passes turn with NO foul!
    const stateLower = {
      ...createInitialGameState('10-ball'),
      isBreakShot: false,
      ballInHand: false,
      kitchenOnly: false,
      layout: {
        balls: [
          { id: 'cue' as const, position: { x: 0.25, y: 0.125 } },
          { id: 1 as const, position: { x: 0.85, y: 0.425 } }, // straight into top-right
          { id: 10 as const, position: { x: -0.6, y: -0.2 } },
        ],
      },
    }
    const simPot1 = simulate(stateLower.layout, { tipsRight: 0, tipsHigh: -1, power: 5 }, aimToTopRight)

    const calledRight = evaluateGameShot(stateLower, simPot1, 'top-right')
    expect(calledRight.currentPlayer).toBe(1) // keeps turn!
    expect(calledRight.lastShotFoul).toBe(false)
    expect(calledRight.ballInHand).toBe(false)

    const calledWrong = evaluateGameShot(stateLower, simPot1, 'bottom-left')
    expect(calledWrong.currentPlayer).toBe(2) // fluke passes turn!
    expect(calledWrong.lastShotFoul).toBe(false) // NOT a foul!
    expect(calledWrong.ballInHand).toBe(false)
    expect(calledWrong.layout.balls.some((b) => b.id === 1)).toBe(false) // potted 1-ball stays down

    const calledSafe = evaluateGameShot(stateLower, simPot1, 'safety')
    expect(calledSafe.currentPlayer).toBe(2)
    expect(calledSafe.lastShotFoul).toBe(false)
    expect(calledSafe.ballInHand).toBe(false)

    // 2. Early 10-Ball (combo 1 -> 10 while 1-ball stays on table): NEVER wins & re-spots the 10-ball!
    const stateCombo = {
      ...createInitialGameState('10-ball'),
      isBreakShot: false,
      ballInHand: false,
      kitchenOnly: false,
      layout: {
        balls: [
          { id: 'cue' as const, position: { x: 0.05, y: 0.025 } },
          { id: 1 as const, position: { x: 0.55, y: 0.275 } },
          { id: 10 as const, position: { x: 0.95, y: 0.475 } }, // straight combo into top-right!
        ],
      },
    }
    const simCombo = simulate(stateCombo.layout, { tipsRight: 0, tipsHigh: -1, power: 5 }, aimToTopRight)
    expect(simCombo.firstHitBallId).toBe(1)
    expect(simCombo.pocketedBalls.some((p) => p.id === 10)).toBe(true)

    const afterEarly10 = evaluateGameShot(stateCombo, simCombo, 'top-right')
    expect(afterEarly10.winner).toBeNull() // NO early 10-ball win!
    expect(afterEarly10.lastShotFoul).toBe(false)
    expect(afterEarly10.layout.balls.some((b) => b.id === 10)).toBe(true) // 10-ball re-spotted!

    // 3. Final 10-Ball: wins ONLY when called pocket matches; uncalled pocket re-spots 10-ball & passes turn!
    const stateFinal10 = {
      ...createInitialGameState('10-ball'),
      isBreakShot: false,
      ballInHand: false,
      kitchenOnly: false,
      layout: {
        balls: [
          { id: 'cue' as const, position: { x: 0.25, y: 0.125 } },
          { id: 10 as const, position: { x: 0.85, y: 0.425 } },
        ],
      },
    }
    const simFinal10 = simulate(stateFinal10.layout, { tipsRight: 0, tipsHigh: -1, power: 5 }, aimToTopRight)

    const uncalled10 = evaluateGameShot(stateFinal10, simFinal10, 'bottom-right')
    expect(uncalled10.winner).toBeNull()
    expect(uncalled10.currentPlayer).toBe(2)
    expect(uncalled10.lastShotFoul).toBe(false)
    expect(uncalled10.layout.balls.some((b) => b.id === 10)).toBe(true) // re-spotted!

    const calledWin10 = evaluateGameShot(stateFinal10, simFinal10, 'top-right')
    expect(calledWin10.winner).toBe(1)
    expect(calledWin10.winReason).toContain('Top Right')

    // 4. 10-Ball on Break: NEVER wins, always re-spots 10-ball, shooter keeps turn on clean break!
    const breakState10 = createInitialGameState('10-ball')
    const fakeBreakSim = {
      ...simFinal10,
      firstHitBallId: 1 as const,
      pocketedBalls: [{ id: 10 as const, pocketId: 'top-right' as const, timeMs: 320 }],
      cueBallScratched: false,
      legalRailOrPotAfterHit: true,
      finalPositions: Object.fromEntries(
        breakState10.layout.balls
          .filter((b) => b.id !== 10)
          .map((b) => [String(b.id), b.position]),
      ),
    }
    const afterBreak10 = evaluateGameShot(breakState10, fakeBreakSim, null)
    expect(afterBreak10.winner).toBeNull()
    expect(afterBreak10.currentPlayer).toBe(1) // clean break + ball dropped keeps turn
    expect(afterBreak10.layout.balls.some((b) => b.id === 10)).toBe(true) // re-spotted!
  })

  it('delivers an explosive, clean break scatter at Power 10 across 8-ball, 9-ball, and 10-ball with zero tunneling', () => {
    const cloth = GAME_CLOTH_FRICTION.medium
    for (const mode of ['8-ball', '9-ball', '10-ball'] as const) {
      const state = createInitialGameState(mode)
      const speedMs = gamePowerToSpeedMs(10, true)
      expect(speedMs).toBeGreaterThanOrEqual(9.0)

      const sim = simulate(state.layout, { tipsRight: 0, tipsHigh: 0, power: 10 }, 0, {
        recordPaths: false,
        maxTimeSeconds: 16,
        speedMsOverride: speedMs,
        rollingMuOverride: cloth.rollingMu,
        slidingMuSOverride: cloth.slidingMuS,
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

  it('has realistic medium cloth rolling feel: crisp Power 1 touch shot (~1.6 m) and Power 5 settles without endless ice-skating', () => {
    const cloth = GAME_CLOTH_FRICTION.medium
    const emptyTable = { balls: [{ id: 'cue' as const, position: { x: -1.0, y: 0 } }] }

    // Power 1 touch shot rolls > 1.4 m cleanly
    const simTouch = simulate(emptyTable, { tipsRight: 0, tipsHigh: 0, power: 1 }, 0, {
      recordPaths: false,
      speedMsOverride: gamePowerToSpeedMs(1, false),
      rollingMuOverride: cloth.rollingMu,
      slidingMuSOverride: cloth.slidingMuS,
    })
    const travelM = simTouch.finalPositions['cue']!.x - -1.0
    expect(travelM).toBeGreaterThan(1.4)

    // Power 5 medium stroke settles cleanly in realistic time (not skating for 20+ seconds like ice!)
    const simMed = simulate(emptyTable, { tipsRight: 0, tipsHigh: 0, power: 5 }, 0, {
      recordPaths: false,
      recordFrames: true,
      maxTimeSeconds: 16,
      speedMsOverride: gamePowerToSpeedMs(5, false),
      rollingMuOverride: cloth.rollingMu,
      slidingMuSOverride: cloth.slidingMuS,
    })
    expect(simMed.stoppedCleanly).toBe(true)
    expect(simMed.durationMs).toBeDefined()
    expect(simMed.durationMs!).toBeLessThan(10500)
  })
})
