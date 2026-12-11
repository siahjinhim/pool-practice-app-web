import {
  cloneLayout,
  getCueBall,
  getSortedObjectBalls,
  type CueStrike,
  type Layout,
  type ObjectBallId,
  type PocketId,
} from '../table/model'
import { simulate } from '../physics'
import { buildPostShotLayout, isCleanDirectPot } from './directPot'
import { evaluateNextBallPosition, findFeasiblePocketGeometries } from './geometry'
import { buildDirectPotReason } from './reason'
import type { LookaheadStep } from './types'

export interface RunoutPlanResult {
  steps: LookaheadStep[]
  /** Lowest remaining object ball where the run-out stalled (null if table cleared) */
  stalledAtBallId: ObjectBallId | null
}

/**
 * General physics-based lookahead across ALL remaining object balls on the table (up to 10 balls).
 * Uses a richer strike set on the immediate next 2 balls and a fast focused set on deeper balls
 * so even a full 9-ball or 10-ball rack plans smoothly within ~1-2.5 seconds.
 */
export function planRunout(startLayout: Layout, maxDepth = 10): RunoutPlanResult {
  const steps: LookaheadStep[] = []
  let currentLayout = cloneLayout(startLayout)

  for (let depth = 0; depth < maxDepth; depth++) {
    const cue = getCueBall(currentLayout)
    const objBalls = getSortedObjectBalls(currentLayout)
    if (!cue || objBalls.length === 0) {
      return { steps, stalledAtBallId: null }
    }

    const target = objBalls[0]!
    const nextAfterTarget = objBalls[1] ?? null
    const isLastBall = nextAfterTarget === null

    const pocketGeoms = findFeasiblePocketGeometries(
      cue.position,
      target.position,
      target.id,
      currentLayout,
    )
    if (pocketGeoms.length === 0) {
      return { steps, stalledAtBallId: target.id }
    }

    // Immediate next 2 balls get 5 strikes (including draw/follow); deeper balls get 3 fast strikes
    const strikes: CueStrike[] = isLastBall
      ? [
          { power: 4, tipsHigh: 0, tipsRight: 0 },
          { power: 5, tipsHigh: 0, tipsRight: 0 },
        ]
      : depth < 2
        ? [
            { power: 4, tipsHigh: 0, tipsRight: 0 },
            { power: 4, tipsHigh: 1.5, tipsRight: 0 },
            { power: 5, tipsHigh: 1.5, tipsRight: 0 },
            { power: 5, tipsHigh: -1.5, tipsRight: 0 },
            { power: 6, tipsHigh: -2, tipsRight: 0 },
          ]
        : [
            { power: 4, tipsHigh: 0, tipsRight: 0 },
            { power: 5, tipsHigh: 1.5, tipsRight: 0 },
            { power: 5, tipsHigh: -1.5, tipsRight: 0 },
          ]

    let best: {
      pocketId: PocketId
      ghostBall: (typeof pocketGeoms)[0]['ghostBall']
      strike: CueStrike
      aimAngle: number
      sim: ReturnType<typeof simulate>
      postLayout: Layout
      hasNextDirectPot: boolean
      score: number
    } | null = null

    const pocketLimit = depth < 2 ? 2 : 1
    const shifts = depth < 2 ? [0, 0.0012, -0.0012, 0.0028, -0.0028] : [0, 0.0014, -0.0014, 0.0032, -0.0032]

    for (const pg of pocketGeoms.slice(0, pocketLimit)) {
      const d = Math.max(0.18, pg.cueToGhostDist)
      for (const strike of strikes) {
        for (const shift of shifts) {
          const aim = pg.aimAngle + shift / d
          const sim = simulate(currentLayout, strike, aim, {
            recordPaths: true,
            maxTimeSeconds: depth < 2 ? 9 : 8,
            pathMinSpacing: 0.02,
          })
          if (!isCleanDirectPot(sim, target.id, pg.pocket.id, target.position)) continue
          const cueStop = sim.finalPositions['cue']
          if (!cueStop) continue

          const postLayout = buildPostShotLayout(currentLayout, sim)
          let nextPen = 0
          let hasNextDirectPot = true
          if (nextAfterTarget) {
            const rem = getSortedObjectBalls(postLayout)
            if (rem[0]) {
              const ev = evaluateNextBallPosition(cueStop, postLayout.balls, rem[0].id)
              nextPen = ev.penalty
              hasNextDirectPot = ev.hasDirectPot
            }
          }

          const score =
            pg.staticPotDifficulty +
            nextPen +
            sim.cueBallRailContacts * 8 +
            (strike.power - 3) * 2
          if (!best || score < best.score) {
            best = {
              pocketId: pg.pocket.id,
              ghostBall: pg.ghostBall,
              strike,
              aimAngle: aim,
              sim,
              postLayout,
              hasNextDirectPot,
              score,
            }
          }
          break // Found clean potting aim for this strike
        }

        // Fast early exit on deep balls (depth >= 2) if we already found an easy pot that leaves a clean open next ball
        if (depth >= 2 && best && best.hasNextDirectPot && best.score < 32) {
          break
        }
      }
      if (depth >= 2 && best && best.hasNextDirectPot && best.score < 32) {
        break
      }
    }

    if (!best) {
      return { steps, stalledAtBallId: target.id }
    }

    const reason = buildDirectPotReason({
      targetBallId: target.id,
      pocketId: best.pocketId,
      nextBallId: nextAfterTarget ? nextAfterTarget.id : null,
      hasNextDirectPot: best.hasNextDirectPot,
      cueRailContacts: best.sim.cueBallRailContacts,
      strike: best.strike,
      isLastBall,
      avoidedScratch: false,
    })

    steps.push({
      ballId: target.id,
      pocketId: best.pocketId,
      strike: best.strike,
      aimAngle: best.aimAngle,
      cuePath: best.sim.paths['cue'] ?? [],
      objectPath: best.sim.paths[String(target.id)] ?? [],
      ghostBall: best.ghostBall,
      finalCuePosition: best.sim.finalPositions['cue'],
      layoutBefore: cloneLayout(currentLayout),
      layoutAfter: best.postLayout,
      reason,
      cueBallRailContacts: best.sim.cueBallRailContacts,
      isPot: true,
    })

    currentLayout = best.postLayout
  }

  const remaining = getSortedObjectBalls(currentLayout)
  return {
    steps,
    stalledAtBallId: remaining[0]?.id ?? null,
  }
}

/** Backwards-compatible helper returning the next 2 lookahead steps */
export function planNextTwoBalls(startLayout: Layout, maxDepth = 2): LookaheadStep[] {
  return planRunout(startLayout, maxDepth).steps
}
