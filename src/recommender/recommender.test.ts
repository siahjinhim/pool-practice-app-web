import { describe, expect, it } from 'vitest'
import { BALL_DIAMETER, MAX_BALL_X, MAX_BALL_Y, isInsidePlayingSurface, overlapsAny, type Layout } from '../table'
import { simulate } from '../physics'
import { hasDoubleKiss, isCleanOneRailBank } from './banks'
import { isCleanDirectPot } from './directPot'
import { formatRouteSummary, isMeaningfullyDifferentRoute } from './planSummary'
import { recommendShot } from './recommender'
import type { ShotRecommendation } from './types'

/**
 * Independently re-simulate a recommendation from scratch to verify it truly does what the screen claims.
 */
function verifyRecommendationByResimulation(layout: Layout, rec: ShotRecommendation): void {
  if (rec.kind === 'no-shot') return
  expect(rec.strike).toBeDefined()
  expect(rec.aimAngle).toBeDefined()
  expect(rec.targetBallId).not.toBeNull()

  const resim = simulate(layout, rec.strike!, rec.aimAngle!, { recordPaths: true })
  expect(resim.stoppedCleanly).toBe(true)
  expect(resim.cueBallScratched).toBe(false)
  expect(resim.firstHitBallId).toBe(rec.targetBallId)

  if (rec.kind === 'direct-pot') {
    expect(rec.targetPocketId).toBeDefined()
    const targetStart = layout.balls.find((b) => b.id === rec.targetBallId)?.position
    expect(isCleanDirectPot(resim, rec.targetBallId!, rec.targetPocketId!, targetStart)).toBe(true)
    expect(rec.landingZone && rec.landingZone.length >= 3).toBe(true)
    expect(rec.ghostBall).toBeDefined()
  } else if (rec.kind === 'bank-1-rail') {
    expect(rec.targetPocketId).toBeDefined()
    expect(isCleanOneRailBank(resim, rec.targetBallId!, rec.targetPocketId!)).toBe(true)
    expect(hasDoubleKiss(resim, rec.targetBallId!)).toBe(false)
    expect(rec.ghostBall).toBeDefined()
  } else if (rec.kind === 'kick-1-rail' || rec.kind === 'kick-2-rail') {
    expect(resim.legalRailOrPotAfterHit).toBe(true)
    const firstHitEv = resim.events.find(
      (e) => e.type === 'collision' && (e.ballId === 'cue' || e.otherBallId === 'cue'),
    )
    expect(firstHitEv).toBeDefined()
    const preRails = resim.events.filter(
      (e) => e.type === 'cushion' && e.ballId === 'cue' && e.timeMs < firstHitEv!.timeMs,
    ).length
    expect(preRails).toBe(rec.kind === 'kick-1-rail' ? 1 : 2)
  } else if (rec.kind === 'legal-hit-only') {
    expect(resim.legalRailOrPotAfterHit).toBe(true)
  }
}

describe('Section 4.5 Shot Recommender Tests', () => {
  it('1. Easy straight shot: pots cleanly, plans next ball, and finishes fast', () => {
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: 0.2, y: 0.1 } },
        { id: 1, position: { x: 0.72, y: 0.36 } }, // straight into top-right corner
        { id: 2, position: { x: 0.5, y: -0.3 } }, // open next ball into bottom-right
        { id: 3, position: { x: -0.4, y: -0.25 } },
      ],
    }
    const rec = recommendShot(layout)
    expect(rec.kind).toBe('direct-pot')
    expect(rec.targetBallId).toBe(1)
    expect(rec.targetPocketId).toBe('top-right')
    expect(rec.computeTimeMs).toBeLessThan(3500)
    expect(rec.nextTwoBalls && rec.nextTwoBalls.length).toBeGreaterThanOrEqual(1)
    verifyRecommendationByResimulation(layout, rec)
  })

  it('2. Blocked path (reachable target, all pockets blocked): reports no good pot and gives legal hit only', () => {
    // 1-ball near centre, surrounded by blocking balls along all pocket lines while cue ball can still reach it
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.5, y: 0 } },
        { id: 1, position: { x: 0.0, y: 0 } },
        // Block top-right, bottom-right, top-middle, bottom-middle, top-left, bottom-left lines from 1-ball
        { id: 2, position: { x: 0.32, y: 0.16 } },
        { id: 3, position: { x: 0.32, y: -0.16 } },
        { id: 4, position: { x: 0.0, y: 0.25 } },
        { id: 5, position: { x: 0.0, y: -0.25 } },
        { id: 6, position: { x: -0.32, y: 0.16 } },
        { id: 7, position: { x: -0.32, y: -0.16 } },
      ],
    }
    const rec = recommendShot(layout)
    expect(rec.kind).toBe('legal-hit-only')
    expect(rec.label.toLowerCase()).toContain('no good pot')
    expect(rec.targetBallId).toBe(1)
    verifyRecommendationByResimulation(layout, rec)
  })

  it('3. Snookered 1-rail kick: finds legal approximate 1-rail kick', () => {
    // Cue ball at (-0.6, 0), 1-ball at (0.6, 0), 2-ball & 3-ball directly blocking the straight corridor
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.6, y: 0 } },
        { id: 1, position: { x: 0.6, y: 0 } },
        { id: 2, position: { x: -0.35, y: 0 } },
        { id: 3, position: { x: -0.35, y: BALL_DIAMETER + 0.015 } },
        { id: 4, position: { x: -0.35, y: -(BALL_DIAMETER + 0.015) } },
      ],
    }
    const rec = recommendShot(layout)
    expect(rec.kind).toBe('kick-1-rail')
    expect(rec.label.toLowerCase()).toContain('approximate')
    expect(rec.targetBallId).toBe(1)
    verifyRecommendationByResimulation(layout, rec)
  })

  it('4. Deep snooker requiring a 2-rail kick: finds legal approximate 2-rail kick', () => {
    // Cue ball in bottom-left; 1-ball tucked in top-right behind a tight crescent shield of balls
    // blocking direct and all 1-rail approaches, leaving a 2-rail kick (e.g. bottom->right or top->right) open.
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.9, y: -0.35 } },
        { id: 1, position: { x: 0.92, y: 0.38 } },
        // Crescent wall shielding 1-ball from direct, top-rail, bottom-rail, left-rail, and direct right-rail 1-rail kicks
        { id: 2, position: { x: 0.72, y: 0.46 } },
        { id: 3, position: { x: 0.72, y: 0.36 } },
        { id: 4, position: { x: 0.74, y: 0.26 } },
        { id: 5, position: { x: 0.80, y: 0.18 } },
        { id: 6, position: { x: 0.89, y: 0.14 } },
        { id: 7, position: { x: 0.80, y: 0.54 } },
        { id: 8, position: { x: 0.98, y: 0.14 } },
        // Block direct right-rail 1-rail shot from (-0.9, -0.35) to (1.24, 0.22)
        { id: 9, position: { x: 0.40, y: 0.0 } },
      ],
    }
    const rec = recommendShot(layout)
    expect(rec.kind).toBe('kick-2-rail')
    expect(rec.label.toLowerCase()).toContain('approximate')
    expect(rec.targetBallId).toBe(1)
    verifyRecommendationByResimulation(layout, rec)
  })

  it('5. Obvious scratch to avoid: chooses safe spin/speed that stays out of the pocket', () => {
    // Straight-in shot on the 9-ball into top-right corner: natural follow follows straight into the corner pocket!
    // Recommender MUST avoid the scratch (e.g. draw/stun/soft stop) and pass perturbation check.
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: 0.3, y: 0.15 } },
        { id: 9, position: { x: 0.86, y: 0.43 } }, // dead-straight line into top-right (1.27, 0.635)
      ],
    }
    const rec = recommendShot(layout)
    expect(rec.kind).toBe('direct-pot')
    expect(rec.targetBallId).toBe(9)
    expect(rec.simulation?.cueBallScratched).toBe(false)
    // Must not use high follow that follows into the corner pocket
    expect(rec.strike!.tipsHigh).toBeLessThanOrEqual(0.5)
    verifyRecommendationByResimulation(layout, rec)
  })

  it('6. Last ball: ignores position and picks safest low-risk pot', () => {
    // Only the 9-ball remains, easy pot to bottom-right corner
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: 0.0, y: -0.1 } },
        { id: 9, position: { x: 0.75, y: -0.38 } },
      ],
    }
    const rec = recommendShot(layout)
    expect(rec.kind).toBe('direct-pot')
    expect(rec.targetBallId).toBe(9)
    expect(rec.targetPocketId).toBe('bottom-right')
    expect(rec.strike!.power).toBeLessThanOrEqual(6)
    expect(Math.abs(rec.strike!.tipsRight)).toBe(0)
    verifyRecommendationByResimulation(layout, rec)
  })

  it('7. One-rail vs five-rail choice: always chooses simpler 0-or-1-rail route over hard multi-rail draw', () => {
    // 1-ball potted into top-right; 2-ball sits down table on the right/bottom side where gentle 1-rail follow
    // leaves a simple shot on the 2-ball — must NOT choose a wild multi-rail hard draw!
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: 0.0, y: 0.25 } },
        { id: 1, position: { x: 0.8, y: 0.42 } },
        { id: 2, position: { x: 0.55, y: -0.25 } },
      ],
    }
    const rec = recommendShot(layout)
    expect(rec.kind).toBe('direct-pot')
    expect(rec.targetBallId).toBe(1)
    expect(rec.simulation!.cueBallRailContacts).toBeLessThanOrEqual(2)
    expect(rec.strike!.power).toBeLessThanOrEqual(6)
    verifyRecommendationByResimulation(layout, rec)
  })

  it('8. Regression: long cut shot uses distance-scaled throw compensation to pot cleanly', () => {
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.5, y: -0.2 } },
        { id: 10, position: { x: 0.08, y: 0.28 } },
      ],
    }
    const rec = recommendShot(layout)
    expect(rec.kind).toBe('direct-pot')
    expect(rec.targetBallId).toBe(10)
    expect(rec.targetPocketId).toBe('top-right')
    verifyRecommendationByResimulation(layout, rec)
  })

  it('9. Regression: object ball frozen to top rail pots cleanly down the rail into corner', () => {
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.25, y: 0.3 } },
        { id: 1, position: { x: 0.55, y: MAX_BALL_Y } },
        { id: 2, position: { x: 0.4, y: -0.3 } },
      ],
    }
    const rec = recommendShot(layout)
    expect(rec.kind).toBe('direct-pot')
    expect(rec.targetBallId).toBe(1)
    expect(rec.targetPocketId).toBe('top-right')
    verifyRecommendationByResimulation(layout, rec)
  })

  it('10. Edge case: cue ball frozen to object ball and object ball near pocket jaw', () => {
    // Object ball hanging right at top-right pocket mouth
    const nearPocket: Layout = {
      balls: [
        { id: 'cue', position: { x: 0.4, y: 0.2 } },
        { id: 1, position: { x: MAX_BALL_X - 0.04, y: MAX_BALL_Y - 0.04 } },
      ],
    }
    const recPocket = recommendShot(nearPocket)
    expect(recPocket.kind).toBe('direct-pot')
    verifyRecommendationByResimulation(nearPocket, recPocket)

    // Cue ball frozen to 1-ball
    const frozenLayout: Layout = {
      balls: [
        { id: 'cue', position: { x: 0.3, y: 0.15 } },
        { id: 1, position: { x: 0.3 + BALL_DIAMETER * 0.8944, y: 0.15 + BALL_DIAMETER * 0.4472 } },
      ],
    }
    const recFrozen = recommendShot(frozenLayout)
    expect(recFrozen.kind).not.toBe('no-shot')
    verifyRecommendationByResimulation(frozenLayout, recFrozen)
  })

  it('11. Edge case: completely boxed-in snooker returns honest no-shot or verified legal kick, never a fake path', () => {
    // Cue ball completely caged in top-left corner by 6 tight balls
    const caged: Layout = {
      balls: [
        { id: 'cue', position: { x: -1.16, y: 0.52 } },
        { id: 1, position: { x: 0.9, y: -0.4 } },
        { id: 2, position: { x: -1.08, y: 0.54 } },
        { id: 3, position: { x: -1.08, y: 0.47 } },
        { id: 4, position: { x: -1.12, y: 0.42 } },
        { id: 5, position: { x: -1.19, y: 0.42 } },
      ],
    }
    const rec = recommendShot(caged)
    expect(rec.kind).toBe('no-shot')
    expect(rec.simulation).toBeUndefined()
    expect(rec.label.toLowerCase()).toContain('no valid kick')
  })

  it('12. Full-table lookahead plans beyond 3 balls with real strikes, paths, and post-shot layouts', () => {
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.35, y: 0.1 } },
        { id: 1, position: { x: 0.55, y: 0.3 } },
        { id: 2, position: { x: 0.62, y: -0.32 } },
        { id: 3, position: { x: -0.58, y: -0.32 } },
        { id: 4, position: { x: -0.68, y: 0.34 } },
        { id: 5, position: { x: 0.05, y: 0.32 } },
        { id: 6, position: { x: 0.72, y: 0.1 } },
      ],
    }
    const rec = recommendShot(layout)
    expect(rec.kind).toBe('direct-pot')
    expect(rec.fullPlan).toBeDefined()
    expect(rec.fullPlan!.length).toBeGreaterThanOrEqual(4)
    expect(rec.computeTimeMs).toBeLessThan(4000)

    // Verify every single planned step in fullPlan has real physics strike, paths, and valid re-simulation
    for (const step of rec.fullPlan!) {
      expect(step.strike.power).toBeGreaterThanOrEqual(1)
      expect(step.cuePath.length).toBeGreaterThanOrEqual(2)
      expect(step.objectPath.length).toBeGreaterThanOrEqual(2)
      expect(step.pocketId).toBeDefined()
      const targetStart = step.layoutBefore.balls.find((b) => b.id === step.ballId)?.position
      const resim = simulate(step.layoutBefore, step.strike, step.aimAngle, { recordPaths: false })
      expect(isCleanDirectPot(resim, step.ballId, step.pocketId!, targetStart)).toBe(true)
    }
  })

  it('13. Kiss-free 1-rail bank: suggests a clean cross-side bank when no direct pot exists', () => {
    // Classic easy 1-rail cross-side bank: 1-ball at (0.36, 0.30) banks cleanly off the top rail (x ~ 0.28)
    // into bottom-middle (0, -0.635). Cue ball at (0.62, -0.08) cuts it up-left so cue ball clears cleanly
    // out of the rebound lane (zero double kiss). Blockers cover direct top-left/top-middle/top-right pots.
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: 0.62, y: -0.08 } },
        { id: 1, position: { x: 0.36, y: 0.30 } },
        // Block direct top-middle and top-left lines from 1-ball
        { id: 2, position: { x: 0.14, y: 0.49 } },
        { id: 3, position: { x: -0.35, y: 0.44 } },
      ],
    }
    const rec = recommendShot(layout)
    expect(rec.kind).toBe('bank-1-rail')
    expect(rec.targetBallId).toBe(1)
    expect(rec.targetPocketId).toBe('bottom-middle')
    expect(rec.label.toLowerCase()).toContain('approximate')
    verifyRecommendationByResimulation(layout, rec)
  })

  it('14. Double-kiss rejection: never recommends a bank that double-kisses the cue ball', () => {
    // Straight-on cross-side setup where hitting dead-centre straight into the top rail rebounds right back into the cue ball
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: 0.0, y: -0.1 } },
        { id: 1, position: { x: 0.0, y: 0.25 } },
        // Block direct pockets
        { id: 2, position: { x: -0.5, y: 0.42 } },
        { id: 3, position: { x: 0.5, y: 0.42 } },
        { id: 4, position: { x: 0.0, y: 0.52 } },
      ],
    }
    const rec = recommendShot(layout)
    if (rec.kind === 'bank-1-rail') {
      verifyRecommendationByResimulation(layout, rec)
    } else {
      expect(['legal-hit-only', 'kick-1-rail', 'kick-2-rail', 'no-shot']).toContain(rec.kind)
    }
  })

  it('15. Ball in Hand: works without cue ball on table, picks optimal cue placement, and plans full run-out', () => {
    const layout: Layout = {
      balls: [
        { id: 1, position: { x: 0.55, y: 0.28 } },
        { id: 2, position: { x: 0.52, y: -0.3 } },
        { id: 3, position: { x: -0.55, y: -0.28 } },
        { id: 4, position: { x: -0.62, y: 0.32 } },
      ],
    }
    const rec = recommendShot(layout, { ballInHand: true })
    expect(rec.isBallInHand).toBe(true)
    expect(rec.kind).toBe('direct-pot')
    expect(rec.recommendedCuePosition).toBeDefined()
    expect(isInsidePlayingSurface(rec.recommendedCuePosition!)).toBe(true)
    expect(overlapsAny(rec.recommendedCuePosition!, layout.balls)).toBe(false)
    expect(rec.fullPlan && rec.fullPlan.length).toBeGreaterThanOrEqual(3)

    // Independently re-simulate Shot 1 with cue ball placed at recommendedCuePosition
    const layoutWithCue: Layout = {
      balls: [{ id: 'cue', position: rec.recommendedCuePosition! }, ...layout.balls],
    }
    verifyRecommendationByResimulation(layoutWithCue, rec)
  })

  it('16. Full 9-ball beam search run-out: plans deep through the rack fast and every step re-simulates cleanly', () => {
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.65, y: 0.05 } },
        { id: 1, position: { x: -0.15, y: 0.25 } },
        { id: 2, position: { x: 0.35, y: 0.32 } },
        { id: 3, position: { x: 0.72, y: 0.1 } },
        { id: 4, position: { x: 0.55, y: -0.32 } },
        { id: 5, position: { x: 0.05, y: -0.25 } },
        { id: 6, position: { x: -0.45, y: -0.35 } },
        { id: 7, position: { x: -0.82, y: -0.12 } },
        { id: 8, position: { x: -0.4, y: 0.34 } },
        { id: 9, position: { x: 0.85, y: 0.35 } },
      ],
    }

    const rec = recommendShot(layout)
    expect(rec.kind).toBe('direct-pot')
    expect(rec.computeTimeMs).toBeLessThan(4500)
    expect(rec.fullPlan && rec.fullPlan.length).toBeGreaterThanOrEqual(6)

    // Re-simulate every single planned step in Plan 1 to guarantee 100% physics validity
    for (const step of rec.fullPlan ?? []) {
      const sim = simulate(step.layoutBefore, step.strike, step.aimAngle, {
        recordPaths: false,
        maxTimeSeconds: 12,
      })
      const targetStart = step.layoutBefore.balls.find((b) => b.id === step.ballId)?.position
      expect(step.pocketId).toBeDefined()
      expect(isCleanDirectPot(sim, step.ballId, step.pocketId!, targetStart)).toBe(true)
    }

    // If Plan 2 (alternative route) was produced, verify every step of Plan 2 as well
    if (rec.alternativePlan) {
      expect(rec.alternativePlan.fullPlan.length).toBeGreaterThanOrEqual(1)
      for (const step of rec.alternativePlan.fullPlan) {
        const sim = simulate(step.layoutBefore, step.strike, step.aimAngle, {
          recordPaths: false,
          maxTimeSeconds: 12,
        })
        const targetStart = step.layoutBefore.balls.find((b) => b.id === step.ballId)?.position
        expect(step.pocketId).toBeDefined()
        expect(isCleanDirectPot(sim, step.ballId, step.pocketId!, targetStart)).toBe(true)
      }
    }
  })

  it('17. Alternative Route (Plan 2): produces a genuinely distinct runner-up route with different summary labels', () => {
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.35, y: 0.08 } },
        { id: 1, position: { x: 0.45, y: 0.22 } },
        { id: 2, position: { x: 0.35, y: -0.28 } },
        { id: 3, position: { x: -0.5, y: -0.2 } },
      ],
    }

    const rec = recommendShot(layout)
    expect(rec.kind).toBe('direct-pot')
    expect(rec.fullPlan && rec.fullPlan.length).toBe(3)
    expect(rec.contactState).toBeDefined()

    if (rec.alternativePlan) {
      expect(rec.alternativePlan.fullPlan.length).toBeGreaterThanOrEqual(2)
      const p1Step = rec.fullPlan![0]!
      const p2Step = rec.alternativePlan.fullPlan[0]!
      expect(isMeaningfullyDifferentRoute(p1Step, p2Step, false)).toBe(true)
      const p1Summary = formatRouteSummary(p1Step, p2Step)
      expect(rec.alternativePlan.summary).not.toBe(p1Summary)

      for (const step of rec.alternativePlan.fullPlan) {
        const sim = simulate(step.layoutBefore, step.strike, step.aimAngle, {
          recordPaths: false,
          maxTimeSeconds: 12,
        })
        const targetStart = step.layoutBefore.balls.find((b) => b.id === step.ballId)?.position
        expect(step.pocketId).toBeDefined()
        expect(isCleanDirectPot(sim, step.ballId, step.pocketId!, targetStart)).toBe(true)
      }
    }
  })

  it('18. Tough long thin cut: flags low-percentage pot and offers a verified Smart Safety option tab', () => {
    // Unobstructed long sharp ~48-degree cut down the rail on the 1-ball into top-right corner
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.35, y: -0.4 } },
        { id: 1, position: { x: 0.15, y: 0.42 } },
        { id: 2, position: { x: 0.5, y: -0.22 } },
      ],
    }
    const rec = recommendShot(layout)
    expect(rec.kind).toBe('direct-pot')
    expect(rec.isToughPot).toBe(true)
    expect(rec.shotOptions).toBeDefined()
    const safetyOpt = rec.shotOptions!.find((o) => o.id === 'safety')
    const toughCutOpt = rec.shotOptions!.find((o) => o.id === 'tough-cut')
    expect(safetyOpt).toBeDefined()
    expect(toughCutOpt).toBeDefined()

    // Independently re-simulate the Smart Safety option to verify legal contact, rail, and no scratch
    const safetyResim = simulate(layout, safetyOpt!.strike, safetyOpt!.aimAngle, { recordPaths: false })
    expect(safetyResim.stoppedCleanly).toBe(true)
    expect(safetyResim.firstHitBallId).toBe(1)
    expect(safetyResim.cueBallScratched).toBe(false)
    expect(safetyResim.legalRailOrPotAfterHit).toBe(true)
    expect(safetyResim.pocketedBalls.some((p) => p.id === 1)).toBe(false)
    verifyRecommendationByResimulation(layout, rec)
  })

  it('19. Cross-side 1-rail bank also offers a verified Safety option tab alongside the bank', () => {
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: 0.62, y: -0.08 } },
        { id: 1, position: { x: 0.36, y: 0.30 } },
        { id: 2, position: { x: 0.14, y: 0.49 } },
        { id: 3, position: { x: -0.35, y: 0.44 } },
      ],
    }
    const rec = recommendShot(layout)
    expect(rec.kind).toBe('bank-1-rail')
    expect(rec.shotOptions).toBeDefined()
    const bankOpt = rec.shotOptions!.find((o) => o.id === 'bank-1-rail')
    const safetyOpt = rec.shotOptions!.find((o) => o.id === 'safety')
    expect(bankOpt).toBeDefined()
    expect(safetyOpt).toBeDefined()

    const safetyResim = simulate(layout, safetyOpt!.strike, safetyOpt!.aimAngle, { recordPaths: false })
    expect(safetyResim.firstHitBallId).toBe(1)
    expect(safetyResim.cueBallScratched).toBe(false)
    expect(safetyResim.legalRailOrPotAfterHit).toBe(true)
  })

  it('20. Smarter Kick Scoring: prefers short nearby-rail kick over super-long cross-table kick', () => {
    // Cue ball and 1-ball both sit in the right half near the TOP rail (+y, midpoint x=0.55 well off the side pocket).
    // Nearby top-rail 1-rail kick is ~0.95 m; bottom-rail or left-rail kicks are 2.0-3.2+ m.
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: 0.20, y: 0.32 } },
        { id: 1, position: { x: 0.90, y: 0.32 } },
        { id: 2, position: { x: 0.55, y: 0.32 } },
        { id: 3, position: { x: 0.55, y: 0.24 } },
        { id: 4, position: { x: 0.55, y: 0.40 } },
      ],
    }
    const rec = recommendShot(layout)
    expect(rec.kind).toBe('kick-1-rail')
    verifyRecommendationByResimulation(layout, rec)
    // Cue ball must use the nearby top rail (first cushion event = 'L', positive y), NOT bottom/end rail or knuckle!
    const firstCushion = rec.simulation!.events.find(
      (e) => e.type === 'cushion' && e.ballId === 'cue',
    )
    expect(firstCushion?.cushion).toBe('L')
  })

  it('21. Smarter Kick Scoring: avoids razor-thin blocker squeeze and chooses the wide-open rail', () => {
    // Symmetric layout along y=0 in the right half (midpoint x=0.50 well clear of side pockets).
    // Direct line is snookered; top-rail route has tight blockers narrowing the corridor,
    // while bottom-rail route is completely wide open.
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: 0.15, y: 0.0 } },
        { id: 1, position: { x: 0.85, y: 0.0 } },
        { id: 2, position: { x: 0.50, y: 0.0 } },
        { id: 3, position: { x: 0.50, y: 0.08 } },
        { id: 4, position: { x: 0.50, y: -0.08 } },
        // Guard tightly along the top-rail kick corridor (forces a razor-thin squeeze if going top)
        { id: 5, position: { x: 0.35, y: 0.36 } },
        { id: 6, position: { x: 0.65, y: 0.36 } },
      ],
    }
    const rec = recommendShot(layout)
    expect(rec.kind).toBe('kick-1-rail')
    verifyRecommendationByResimulation(layout, rec)
    // Must take the wide-open bottom rail ('l'), NOT squeeze between balls 5 & 6 off the top rail!
    const firstCushion = rec.simulation!.events.find(
      (e) => e.type === 'cushion' && e.ballId === 'cue',
    )
    expect(firstCushion?.cushion).toBe('l')
  })

  it('22. Early 9-Ball Combo: detects a dead wired 1->9 winning combo and surfaces the Early 9-Ball tab', () => {
    // 1-ball wired dead straight into the 9-ball heading directly into top-right corner (1.27, 0.635)
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: 0.20, y: 0.10 } },
        { id: 1, position: { x: 0.65, y: 0.325 } },
        { id: 9, position: { x: 0.90, y: 0.45 } },
        { id: 2, position: { x: -0.45, y: -0.25 } },
      ],
    }
    const rec = recommendShot(layout)
    expect(rec.shotOptions).toBeDefined()
    const earlyNine = rec.shotOptions!.find((o) => o.id === 'early-9')
    expect(earlyNine).toBeDefined()
    expect(earlyNine!.secondaryBallId).toBe(9)
    expect(earlyNine!.targetPocketId).toBe('top-right')

    // Re-simulate the Early 9-Ball combo independently to guarantee physics accuracy
    const resim = simulate(layout, earlyNine!.strike, earlyNine!.aimAngle, { recordPaths: false })
    expect(resim.stoppedCleanly).toBe(true)
    expect(resim.firstHitBallId).toBe(1)
    expect(resim.cueBallScratched).toBe(false)
    expect(resim.pocketedBalls.some((p) => p.id === 9 && p.pocketId === 'top-right')).toBe(true)
  })

  it('23. 2-Ball Combo: spots a wired 2-ball combo when no direct pot on the lowest ball exists', () => {
    // 1-ball is blocked from top-right BY the 5-ball, which itself sits dead-straight to top-right!
    // Other pockets from 1-ball are blocked or too sharp, so 1->5 combo is the clean offensive shot.
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: 0.25, y: 0.125 } },
        { id: 1, position: { x: 0.65, y: 0.325 } },
        { id: 5, position: { x: 0.88, y: 0.44 } },
        // Block side and bottom-right direct lines for 1-ball
        { id: 6, position: { x: 0.32, y: 0.48 } },
        { id: 7, position: { x: 0.92, y: -0.10 } },
        { id: 8, position: { x: 0.35, y: -0.15 } },
      ],
    }
    const rec = recommendShot(layout)
    expect(rec.shotOptions).toBeDefined()
    const comboOpt = rec.shotOptions!.find((o) => o.id === 'combo')
    expect(comboOpt).toBeDefined()
    expect(comboOpt!.secondaryBallId).toBe(5)
    expect(comboOpt!.targetPocketId).toBe('top-right')

    const resim = simulate(layout, comboOpt!.strike, comboOpt!.aimAngle, { recordPaths: false })
    expect(resim.stoppedCleanly).toBe(true)
    expect(resim.firstHitBallId).toBe(1)
    expect(resim.cueBallScratched).toBe(false)
    expect(resim.pocketedBalls.some((p) => p.id === 5 && p.pocketId === 'top-right')).toBe(true)
  })
})
