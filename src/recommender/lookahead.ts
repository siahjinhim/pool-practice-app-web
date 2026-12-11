import { getCueBall, getSortedObjectBalls, type CueStrike, type Layout } from '../table/model'
import { simulate } from '../physics'
import { buildPostShotLayout, isCleanDirectPot } from './directPot'
import { evaluateNextBallPosition, findFeasiblePocketGeometries } from './geometry'
import type { LookaheadStep } from './types'

/**
 * Lightweight general lookahead for the next up to 2 balls starting from the post-shot layout.
 * Uses physics simulations with a compact strike set so the UI shows genuine simulated paths
 * for the next two balls without slowing down the search.
 */
export function planNextTwoBalls(startLayout: Layout, maxDepth = 2): LookaheadStep[] {
  const steps: LookaheadStep[] = []
  let currentLayout = startLayout

  for (let depth = 0; depth < maxDepth; depth++) {
    const cue = getCueBall(currentLayout)
    const objBalls = getSortedObjectBalls(currentLayout)
    if (!cue || objBalls.length === 0) break

    const target = objBalls[0]!
    const nextAfterTarget = objBalls[1] ?? null

    const pocketGeoms = findFeasiblePocketGeometries(
      cue.position,
      target.position,
      target.id,
      currentLayout,
    )
    if (pocketGeoms.length === 0) break

    // Compact strike set for fast general lookahead
    const strikes: CueStrike[] =
      nextAfterTarget === null
        ? [
            { power: 4, tipsHigh: 0, tipsRight: 0 },
            { power: 5, tipsHigh: 0, tipsRight: 0 },
          ]
        : [
            { power: 4, tipsHigh: 0, tipsRight: 0 },
            { power: 5, tipsHigh: 1.5, tipsRight: 0 },
            { power: 5, tipsHigh: -1.5, tipsRight: 0 },
            { power: 4, tipsHigh: 1, tipsRight: 0 },
          ]

    let best: {
      pocketId: (typeof pocketGeoms)[0]['pocket']['id']
      ghostBall: (typeof pocketGeoms)[0]['ghostBall']
      sim: ReturnType<typeof simulate>
      score: number
    } | null = null

    for (const pg of pocketGeoms.slice(0, 2)) {
      const d = Math.max(0.18, pg.cueToGhostDist)
      const shifts = [0, 0.0012, -0.0012, 0.0028, -0.0028]
      for (const strike of strikes) {
        for (const shift of shifts) {
          const sim = simulate(currentLayout, strike, pg.aimAngle + shift / d, {
            recordPaths: true,
            maxTimeSeconds: 9,
            pathMinSpacing: 0.02,
          })
          if (!isCleanDirectPot(sim, target.id, pg.pocket.id, target.position)) continue
          const cueStop = sim.finalPositions['cue']
          if (!cueStop) continue

          let nextPen = 0
          if (nextAfterTarget) {
            const post = buildPostShotLayout(currentLayout, sim)
            const rem = getSortedObjectBalls(post)
            if (rem[0]) {
              nextPen = evaluateNextBallPosition(cueStop, post.balls, rem[0].id).penalty
            }
          }

          const score = pg.staticPotDifficulty + nextPen + sim.cueBallRailContacts * 8
          if (!best || score < best.score) {
            best = { pocketId: pg.pocket.id, ghostBall: pg.ghostBall, sim, score }
          }
          break // Found potting aim for this strike
        }
      }
    }

    if (!best) break

    steps.push({
      ballId: target.id,
      pocketId: best.pocketId,
      cuePath: best.sim.paths['cue'] ?? [],
      objectPath: best.sim.paths[String(target.id)] ?? [],
      ghostBall: best.ghostBall,
      finalCuePosition: best.sim.finalPositions['cue'],
      isPot: true,
    })

    currentLayout = buildPostShotLayout(currentLayout, best.sim)
  }

  return steps
}
