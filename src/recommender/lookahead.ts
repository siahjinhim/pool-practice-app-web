import {
  cloneLayout,
  getCueBall,
  getSortedObjectBalls,
  type CueStrike,
  type Layout,
  type ObjectBallId,
  type PocketId,
  type Point,
} from '../table/model'
import { simulate } from '../physics'
import { buildPostShotLayout, isCleanDirectPot } from './directPot'
import { dist, evaluateNextBallPosition, findFeasiblePocketGeometries } from './geometry'
import { buildDirectPotReason } from './reason'
import type { LookaheadStep } from './types'

export interface RunoutPlanResult {
  steps: LookaheadStep[]
  /** Lowest remaining object ball where the run-out stalled (null if table cleared) */
  stalledAtBallId: ObjectBallId | null
  /** Cumulative difficulty score across the planned sequence (lower is easier/cleaner) */
  sequenceScore: number
}

interface LightweightPlannedShot {
  ballId: ObjectBallId
  pocketId: PocketId
  strike: CueStrike
  aimAngle: number
  ghostBall: Point
  cueStop: Point
  layoutBefore: Layout
  layoutAfter: Layout
  cueBallRailContacts: number
  hasNextDirectPot: boolean
  isLastBall: boolean
  nextBallId: ObjectBallId | null
  stepScore: number
}

interface BeamNode {
  layout: Layout
  shots: LightweightPlannedShot[]
  cumulativeScore: number
  stalledAtBallId: ObjectBallId | null
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

export interface PlanRunoutOptions {
  /** Beam width across intermediate balls (default 2; use 3 for deeper rack solving) */
  beamWidth?: number
  /** Maximum wall-clock time budget for this run-out search in ms (default 900 ms) */
  budgetMs?: number
}

/**
 * Multi-branch Beam Search across ALL remaining object balls on the table (up to all 9/10 balls).
 *
 * Key upgrades over single-path greedy search:
 * 1. Keeps multiple distinct cue-ball routes per ball (spatial diversity >= 14 cm) so if one
 *    route gets snookered or forced into a terrible angle 3 balls later, a surviving branch
 *    cleanly clears the rest of the rack.
 * 2. Uses key-ball angle alignment (evaluating the natural tangent line toward the ball after next).
 * 3. Runs fast (`recordPaths: false`) during beam expansion and hydrates full high-res physics paths
 *    ONLY for the winning run-out sequence at the end.
 */
export function planRunout(
  startLayout: Layout,
  maxDepth = 10,
  options: PlanRunoutOptions = {},
): RunoutPlanResult {
  const beamWidth = options.beamWidth ?? 2
  const budgetMs = options.budgetMs ?? 900
  const deadline = nowMs() + budgetMs

  let beam: BeamNode[] = [
    {
      layout: cloneLayout(startLayout),
      shots: [],
      cumulativeScore: 0,
      stalledAtBallId: null,
    },
  ]

  let bestFinishedOrDeepest: BeamNode = beam[0]!

  for (let depth = 0; depth < maxDepth; depth++) {
    const nextBeamCandidates: BeamNode[] = []
    let anyActive = false

    for (const node of beam) {
      if (node.stalledAtBallId !== null) continue

      const cue = getCueBall(node.layout)
      const objBalls = getSortedObjectBalls(node.layout)
      if (!cue || objBalls.length === 0) {
        // Node already cleared the entire table!
        if (isBetterNode(node, bestFinishedOrDeepest)) {
          bestFinishedOrDeepest = node
        }
        continue
      }

      anyActive = true
      const target = objBalls[0]!
      const nextAfterTarget = objBalls[1] ?? null
      const ballAfterNext = objBalls[2] ?? null
      const isLastBall = nextAfterTarget === null

      // If time budget exceeded, stop expanding deeper cleanly
      if (nowMs() > deadline) {
        const stalled: BeamNode = { ...node, stalledAtBallId: target.id }
        if (isBetterNode(stalled, bestFinishedOrDeepest)) {
          bestFinishedOrDeepest = stalled
        }
        continue
      }

      const pocketGeoms = findFeasiblePocketGeometries(
        cue.position,
        target.position,
        target.id,
        node.layout,
      )
      if (pocketGeoms.length === 0) {
        const stalled: BeamNode = { ...node, stalledAtBallId: target.id }
        if (isBetterNode(stalled, bestFinishedOrDeepest)) {
          bestFinishedOrDeepest = stalled
        }
        continue
      }

      // Richer strike exploration on early balls; fast focused strikes on deeper balls
      const strikes: CueStrike[] = isLastBall
        ? [
            { power: 4, tipsHigh: 0, tipsRight: 0 },
            { power: 5, tipsHigh: 0, tipsRight: 0 },
          ]
        : depth < 3
          ? [
              { power: 4, tipsHigh: 0, tipsRight: 0 },
              { power: 4, tipsHigh: 1.5, tipsRight: 0 },
              { power: 5, tipsHigh: 1.5, tipsRight: 0 },
              { power: 5, tipsHigh: -1.5, tipsRight: 0 },
              { power: 6, tipsHigh: -2.2, tipsRight: 0 },
            ]
          : [
              { power: 4, tipsHigh: 0, tipsRight: 0 },
              { power: 5, tipsHigh: 1.5, tipsRight: 0 },
              { power: 5, tipsHigh: -1.5, tipsRight: 0 },
            ]

      const pocketLimit = depth < 3 ? 2 : 1
      const shifts = [0, 0.0012, -0.0012, 0.0028, -0.0028]
      const expandedForNode: LightweightPlannedShot[] = []

      for (const pg of pocketGeoms.slice(0, pocketLimit)) {
        const d = Math.max(0.18, pg.cueToGhostDist)
        for (const strike of strikes) {
          for (const shift of shifts) {
            const aim = pg.aimAngle + shift / d
            const sim = simulate(node.layout, strike, aim, {
              recordPaths: false,
              maxTimeSeconds: depth < 3 ? 9 : 8,
            })
            if (!isCleanDirectPot(sim, target.id, pg.pocket.id, target.position)) continue
            const cueStop = sim.finalPositions['cue']
            if (!cueStop) continue

            const postLayout = buildPostShotLayout(node.layout, sim)

            // Penalize bumping non-target balls during mid-rack run-out
            let disturbed = 0
            for (const b of node.layout.balls) {
              if (b.id === 'cue' || b.id === target.id) continue
              const end = sim.finalPositions[String(b.id)]
              if (!end || dist(b.position, end) > 0.02) disturbed++
            }

            let nextPen = 0
            let hasNextDirectPot = true
            if (nextAfterTarget) {
              const rem = getSortedObjectBalls(postLayout)
              if (rem[0]) {
                const ev = evaluateNextBallPosition(
                  cueStop,
                  postLayout.balls,
                  rem[0].id,
                  ballAfterNext ? ballAfterNext.id : null,
                )
                nextPen = ev.penalty
                hasNextDirectPot = ev.hasDirectPot
                if (disturbed > 0 && !hasNextDirectPot) break
              }
            }

            const stepScore =
              pg.staticPotDifficulty +
              nextPen +
              sim.cueBallRailContacts * 8 +
              (strike.power - 3) * 2.2 +
              disturbed * 28

            expandedForNode.push({
              ballId: target.id,
              pocketId: pg.pocket.id,
              strike,
              aimAngle: aim,
              ghostBall: pg.ghostBall,
              cueStop,
              layoutBefore: cloneLayout(node.layout),
              layoutAfter: postLayout,
              cueBallRailContacts: sim.cueBallRailContacts,
              hasNextDirectPot,
              isLastBall,
              nextBallId: nextAfterTarget ? nextAfterTarget.id : null,
              stepScore,
            })
            break // Found potting aim for this strike
          }
        }
      }

      if (expandedForNode.length === 0) {
        const stalled: BeamNode = { ...node, stalledAtBallId: target.id }
        if (isBetterNode(stalled, bestFinishedOrDeepest)) {
          bestFinishedOrDeepest = stalled
        }
        continue
      }

      // Sort expansions for this node and select spatially diverse top children (different cue stops / pockets)
      expandedForNode.sort((a, b) => a.stepScore - b.stepScore)
      const chosenChildren: LightweightPlannedShot[] = []
      const perNodeLimit = depth < 3 ? beamWidth : Math.min(2, beamWidth)

      for (const cand of expandedForNode) {
        if (chosenChildren.length >= perNodeLimit) break
        const isDistinct = chosenChildren.every(
          (prev) =>
            prev.pocketId !== cand.pocketId || dist(prev.cueStop, cand.cueStop) >= 0.14,
        )
        if (chosenChildren.length === 0 || isDistinct) {
          chosenChildren.push(cand)
        }
      }

      for (const child of chosenChildren) {
        const childNode: BeamNode = {
          layout: child.layoutAfter,
          shots: [...node.shots, child],
          cumulativeScore: node.cumulativeScore + child.stepScore,
          stalledAtBallId: null,
        }
        nextBeamCandidates.push(childNode)
      }
    }

    if (!anyActive || nextBeamCandidates.length === 0) {
      break
    }

    // Prune global beam at this depth: keep top `beamWidth` nodes with diverse final cue positions
    nextBeamCandidates.sort((a, b) => a.cumulativeScore - b.cumulativeScore)
    const pruned: BeamNode[] = []
    for (const cand of nextBeamCandidates) {
      if (pruned.length >= beamWidth) break
      const lastCue = cand.shots[cand.shots.length - 1]!.cueStop
      const isDistinct = pruned.every(
        (p) => dist(p.shots[p.shots.length - 1]!.cueStop, lastCue) >= 0.12,
      )
      if (pruned.length === 0 || isDistinct) {
        pruned.push(cand)
      }
    }
    beam = pruned

    // Update best seen so far
    for (const bNode of beam) {
      const rem = getSortedObjectBalls(bNode.layout)
      const evaluated: BeamNode =
        rem.length === 0 ? { ...bNode, stalledAtBallId: null } : { ...bNode, stalledAtBallId: rem[0]!.id }
      if (isBetterNode(evaluated, bestFinishedOrDeepest)) {
        bestFinishedOrDeepest = evaluated
      }
    }
  }

  // Hydrate full physics-simulated paths ONLY for the single winning sequence
  const hydratedSteps: LookaheadStep[] = bestFinishedOrDeepest.shots.map((s) => {
    const fullSim = simulate(s.layoutBefore, s.strike, s.aimAngle, {
      recordPaths: true,
      maxTimeSeconds: 10,
      pathMinSpacing: 0.018,
    })
    const reason = buildDirectPotReason({
      targetBallId: s.ballId,
      pocketId: s.pocketId,
      nextBallId: s.nextBallId,
      hasNextDirectPot: s.hasNextDirectPot,
      cueRailContacts: fullSim.cueBallRailContacts,
      strike: s.strike,
      isLastBall: s.isLastBall,
      avoidedScratch: false,
    })
    return {
      ballId: s.ballId,
      pocketId: s.pocketId,
      strike: s.strike,
      aimAngle: s.aimAngle,
      cuePath: fullSim.paths['cue'] ?? [],
      objectPath: fullSim.paths[String(s.ballId)] ?? [],
      ghostBall: s.ghostBall,
      finalCuePosition: fullSim.finalPositions['cue'] ?? s.cueStop,
      layoutBefore: s.layoutBefore,
      layoutAfter: s.layoutAfter,
      reason,
      cueBallRailContacts: fullSim.cueBallRailContacts,
      isPot: true,
      contactState: fullSim.cueContactState,
    }
  })

  return {
    steps: hydratedSteps,
    stalledAtBallId: bestFinishedOrDeepest.stalledAtBallId,
    sequenceScore: bestFinishedOrDeepest.cumulativeScore,
  }
}

/** Prefer nodes that clear MORE balls first, then lower cumulative route difficulty */
function isBetterNode(a: BeamNode, b: BeamNode): boolean {
  if (a.shots.length !== b.shots.length) {
    return a.shots.length > b.shots.length
  }
  const aCleared = a.stalledAtBallId === null
  const bCleared = b.stalledAtBallId === null
  if (aCleared !== bCleared) return aCleared
  return a.cumulativeScore < b.cumulativeScore
}

/** Backwards-compatible helper returning the next 2 lookahead steps */
export function planNextTwoBalls(startLayout: Layout, maxDepth = 2): LookaheadStep[] {
  return planRunout(startLayout, maxDepth, { beamWidth: 2, budgetMs: 500 }).steps
}
