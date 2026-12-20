import {
  cloneLayout,
  getCueBall,
  getLowestObjectBall,
  getSortedObjectBalls,
  type Layout,
  type Point,
} from '../table/model'
import { setClothSpeed, simulate } from '../physics'
import { recommendBallInHand } from './ballInHand'
import { searchOneRailBank } from './banks'
import { searchTwoBallCombo, type ComboCandidate } from './combos'
import {
  buildPostShotLayout,
  isToughDirectPot,
  searchDirectPots,
  type DirectPotCandidate,
} from './directPot'
import { canCueReachTargetDirectly, dist, pocketLabel } from './geometry'
import { searchOneRailKick, searchSimpleLegalHit, searchTwoRailKick } from './kicks'
import { planRunout } from './lookahead'
import {
  formatRouteSummary,
  getSpinFamily,
  isMeaningfullyDifferentRoute,
} from './planSummary'
import {
  buildBankReason,
  buildComboReason,
  buildDirectPotReason,
  buildKickReason,
  buildLegalHitReason,
  buildSafetyReason,
} from './reason'
import { searchSmartSafety, type SafetyCandidate } from './safety'
import type {
  AlternativeRunout,
  LookaheadStep,
  RecommendOptions,
  ShotOption,
  ShotOptionKind,
  ShotRecommendation,
} from './types'
import { computeLandingZone } from './uncertainty'
import { SHOT_WEIGHTS } from './weights'

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

/**
 * Compute ghost ball contact point for a given simulation (the cue ball's exact position at first contact).
 */
function findGhostBallFromPath(
  cuePath: readonly Point[],
  objStart: Point,
): Point | undefined {
  if (cuePath.length === 0) return undefined
  let best = cuePath[0]!
  let bestD = Math.hypot(best.x - objStart.x, best.y - objStart.y)
  for (let i = 1; i < cuePath.length; i++) {
    const p = cuePath[i]!
    const d = Math.hypot(p.x - objStart.x, p.y - objStart.y)
    if (d < bestD) {
      bestD = d
      best = p
    }
  }
  return best
}

function buildSafetyOption(
  layout: Layout,
  lowestBallId: NonNullable<ReturnType<typeof getLowestObjectBall>>['id'],
  safety: SafetyCandidate,
): ShotOption {
  const cueStop = safety.sim.finalPositions['cue']
  const landing = cueStop
    ? computeLandingZone(layout, safety.strike, safety.aimAngle, cueStop)
    : undefined
  const reason = buildSafetyReason(
    lowestBallId,
    safety.opponentSnookered,
    safety.opponentHasDirectPot,
    safety.separationM,
  )
  const metaTag = safety.opponentSnookered
    ? 'Snooker'
    : !safety.opponentHasDirectPot
      ? `No pot · ${safety.separationM.toFixed(1)}m apart`
      : `${safety.separationM.toFixed(1)}m apart`

  return {
    id: 'safety',
    tabLabel: 'Safety',
    badgeLabel: safety.opponentSnookered ? 'Safety · Snooker' : 'Safety · Distance',
    meta: `${metaTag} · ${Math.round(safety.strike.power)}/10`,
    headline: safety.opponentSnookered
      ? `Play a snooker safety off the ${lowestBallId}-ball`
      : `Play a distance safety off the ${lowestBallId}-ball`,
    reason,
    strike: safety.strike,
    aimAngle: safety.aimAngle,
    ghostBall: safety.ghostBall,
    simulation: safety.sim,
    landingZone: landing?.polygon,
    contactState: safety.sim.cueContactState,
    isPot: false,
  }
}

function buildComboOption(layout: Layout, combo: ComboCandidate): ShotOption {
  const cueStop = combo.sim.finalPositions['cue']
  const landing = cueStop
    ? computeLandingZone(layout, combo.strike, combo.aimAngle, cueStop)
    : undefined
  const reason = buildComboReason(
    combo.firstBallId,
    combo.secondBallId,
    combo.pocketId,
    combo.isEarlyNineWin,
  )
  return {
    id: combo.isEarlyNineWin ? 'early-9' : 'combo',
    tabLabel: combo.isEarlyNineWin ? 'Early 9-Ball' : '2-Ball Combo',
    badgeLabel: combo.isEarlyNineWin ? 'Early 9-ball win!' : '2-ball combo',
    meta: `${combo.firstBallId}→${combo.secondBallId} · ${pocketLabel(combo.pocketId)} · ${Math.round(combo.strike.power)}/10`,
    headline: combo.isEarlyNineWin
      ? `Early 9-ball combo: ${combo.firstBallId}-ball → 9-ball into the ${pocketLabel(combo.pocketId)}`
      : `Combo: ${combo.firstBallId}-ball → ${combo.secondBallId}-ball into the ${pocketLabel(combo.pocketId)}`,
    reason,
    targetPocketId: combo.pocketId,
    secondaryBallId: combo.secondBallId,
    strike: combo.strike,
    aimAngle: combo.aimAngle,
    ghostBall: combo.ghostBall,
    simulation: combo.sim,
    landingZone: landing?.polygon,
    contactState: combo.sim.cueContactState,
    isPot: true,
  }
}

/**
 * Main shot recommender entry point (Section 4.3).
 * Every returned path comes strictly from the physics simulation.
 */
export function recommendShot(
  layout: Layout,
  options: RecommendOptions = {},
): ShotRecommendation {
  const start = nowMs()
  setClothSpeed(options.clothSpeed ?? 'medium')

  if (options.ballInHand) {
    return recommendBallInHand(layout, start)
  }

  const cueBall = getCueBall(layout)
  const lowestBall = getLowestObjectBall(layout)

  if (!cueBall || !lowestBall) {
    return {
      kind: 'no-shot',
      label: 'Place the cue ball and at least one object ball',
      reason: 'Add a cue ball and an object ball on the table to get a shot suggestion.',
      isApproximate: true,
      targetBallId: null,
      computeTimeMs: nowMs() - start,
    }
  }

  const sortedObjs = getSortedObjectBalls(layout)
  const isLastBall = sortedObjs.length === 1
  const nextBallId = sortedObjs.length > 1 ? sortedObjs[1]!.id : null

  // Step 1: check whether the cue ball can reach the lowest-numbered ball directly
  const reachability = canCueReachTargetDirectly(
    cueBall.position,
    lowestBall.position,
    lowestBall.id,
    layout,
  )

  // Step 2a: directly reachable -> search direct pots
  if (reachability.reachable) {
    const directCandidates = searchDirectPots(layout, cueBall.position, lowestBall)

    if (directCandidates.length > 0) {
      // Pick up to 3 genuinely diverse Shot-1 finalists (preferring different pockets, rails, or spin families)
      // so beam search compares truly different routes (e.g. follow vs draw vs 1-rail)!
      const remainingAfterFirst = Math.max(0, sortedObjs.length - 1)
      const topCandidates: DirectPotCandidate[] = []
      const maxFinalists = isLastBall ? 1 : 3
      for (const c of directCandidates) {
        if (topCandidates.length >= maxFinalists) break
        const cStop = c.sim.finalPositions['cue']
        const isDistinct =
          topCandidates.length === 0 ||
          topCandidates.every((prev) => {
            if (prev.pocketGeom.pocket.id !== c.pocketGeom.pocket.id) return true
            if (prev.sim.cueBallRailContacts !== c.sim.cueBallRailContacts) return true
            if (getSpinFamily(prev.strike) !== getSpinFamily(c.strike)) return true
            const pStop = prev.sim.finalPositions['cue']
            if (cStop && pStop && dist(cStop, pStop) >= 0.25 && Math.abs(prev.strike.power - c.strike.power) >= 2) {
              return true
            }
            return false
          })
        if (isDistinct) topCandidates.push(c)
      }
      // Fallback: if all direct candidates shared one spin/rail family, still allow a second spatially distinct finalist
      if (topCandidates.length < 2 && !isLastBall) {
        for (const c of directCandidates) {
          if (topCandidates.includes(c)) continue
          const cStop = c.sim.finalPositions['cue']
          const pStop = topCandidates[0]!.sim.finalPositions['cue']
          if (cStop && pStop && dist(cStop, pStop) >= 0.18) {
            topCandidates.push(c)
            break
          }
        }
      }

      const scoreWithRunout = (
        baseScore: number,
        stepsCount: number,
        stalledAtBallId: number | null,
        sequenceScore: number,
      ): number => {
        const clearedWholeTable = stalledAtBallId === null && remainingAfterFirst > 0
        // Tie-break smoothly by cumulative route difficulty (scaled mildly so Shot 1 safety still leads)
        const seqContribution = stepsCount > 0 ? (sequenceScore / stepsCount) * 0.25 : 0
        return (
          baseScore +
          seqContribution +
          (stepsCount >= 2 ? SHOT_WEIGHTS.lookaheadSecondBallBonus : 0) +
          stepsCount * SHOT_WEIGHTS.lookaheadPerBallBonus +
          (clearedWholeTable ? SHOT_WEIGHTS.lookaheadFullClearBonus : 0)
        )
      }

      const evaluated = topCandidates.map((cand) => {
        const runout = isLastBall
          ? { steps: [] as LookaheadStep[], stalledAtBallId: null, sequenceScore: 0 }
          : planRunout(buildPostShotLayout(layout, cand.sim), remainingAfterFirst, {
              beamWidth: remainingAfterFirst >= 4 ? 2 : 3,
              budgetMs: 650,
            })
        const combinedScore = scoreWithRunout(
          cand.finalScore,
          runout.steps.length,
          runout.stalledAtBallId,
          runout.sequenceScore,
        )
        return { cand, runout, combinedScore }
      })

      evaluated.sort((a, b) => a.combinedScore - b.combinedScore)
      const bestEntry = evaluated[0]!
      const winner = bestEntry.cand
      const winnerRunout = bestEntry.runout

      const hydrateFirstStep = (
        cand: DirectPotCandidate,
        avoidedScratch: boolean,
        computeCloud: boolean,
      ) => {
        const fullSim = simulate(layout, cand.strike, cand.aimAngle, {
          recordPaths: true,
          maxTimeSeconds: 12,
        })
        const cueStop = fullSim.finalPositions['cue']
        const landing =
          computeCloud && cueStop
            ? computeLandingZone(layout, cand.strike, cand.aimAngle, cueStop)
            : undefined
        const reason = buildDirectPotReason({
          targetBallId: lowestBall.id,
          pocketId: cand.pocketGeom.pocket.id,
          nextBallId,
          hasNextDirectPot: cand.hasNextDirectPot,
          cueRailContacts: fullSim.cueBallRailContacts,
          strike: cand.strike,
          isLastBall,
          avoidedScratch,
        })
        const step: LookaheadStep = {
          ballId: lowestBall.id,
          pocketId: cand.pocketGeom.pocket.id,
          strike: cand.strike,
          aimAngle: cand.aimAngle,
          cuePath: fullSim.paths['cue'] ?? [],
          objectPath: fullSim.paths[String(lowestBall.id)] ?? [],
          ghostBall: cand.pocketGeom.ghostBall,
          finalCuePosition: cueStop,
          landingZone: landing?.polygon,
          layoutBefore: cloneLayout(layout),
          layoutAfter: buildPostShotLayout(layout, fullSim),
          reason,
          cueBallRailContacts: fullSim.cueBallRailContacts,
          isPot: true,
          contactState: fullSim.cueContactState,
        }
        return { fullSim, landing, reason, step }
      }

      const avoidedScratch =
        directCandidates.some((c) => c.scratchRiskCount > 0) && winner.scratchRiskCount === 0
      const mainHydrated = hydrateFirstStep(winner, avoidedScratch, true)
      const fullPlan: LookaheadStep[] = [mainHydrated.step, ...winnerRunout.steps]

      // Build optional Plan B (Alternative route) ONLY if a genuinely distinct runner-up exists
      let alternativePlan: AlternativeRunout | null = null
      if (!isLastBall) {
        for (const runnerUp of evaluated.slice(1)) {
          if (runnerUp.cand.scratchRiskCount > 0) continue
          if (
            runnerUp.combinedScore > bestEntry.combinedScore + 55 &&
            runnerUp.runout.steps.length < winnerRunout.steps.length
          ) {
            continue
          }
          const altHydrated = hydrateFirstStep(runnerUp.cand, false, false)
          if (!isMeaningfullyDifferentRoute(mainHydrated.step, altHydrated.step, false)) {
            continue
          }
          alternativePlan = {
            summary: formatRouteSummary(altHydrated.step, mainHydrated.step),
            fullPlan: [altHydrated.step, ...runnerUp.runout.steps],
            stalledAtBallId: runnerUp.runout.stalledAtBallId,
            totalScore: runnerUp.combinedScore,
          }
          break
        }
      }

      // Check whether this direct pot is a low-percentage tough cut (e.g. long thin cut down the rail)
      // Also check for a wired Early 9-Ball game-winning combo (even on easy racks!) or general 2-ball combo on tough cuts.
      const isToughPot = isToughDirectPot(winner)
      let shotOptions: ShotOption[] | undefined
      let defaultOptionId: ShotOptionKind | undefined

      const combo = searchTwoBallCombo(layout, cueBall.position, lowestBall, {
        earlyNineOnly: !isToughPot,
      })

      if (isToughPot) {
        const options: ShotOption[] = []
        if (combo) {
          options.push(buildComboOption(layout, combo))
        }
        const safety = searchSmartSafety(
          layout,
          lowestBall.position,
          lowestBall.id,
          reachability.clearAimAngles,
        )
        if (safety) {
          options.push(buildSafetyOption(layout, lowestBall.id, safety))
        }

        const bank = searchOneRailBank(layout, cueBall.position, lowestBall)
        if (bank) {
          const bankSim = simulate(layout, bank.strike, bank.aimAngle, {
            recordPaths: true,
            maxTimeSeconds: 12,
          })
          const bankCueStop = bankSim.finalPositions['cue']
          const bankLanding = bankCueStop
            ? computeLandingZone(layout, bank.strike, bank.aimAngle, bankCueStop)
            : undefined
          const bankReason = buildBankReason(
            lowestBall.id,
            bank.pocketId,
            nextBallId,
            bank.hasNextDirectPot,
          )
          options.push({
            id: 'bank-1-rail',
            tabLabel: '1-Rail Bank',
            badgeLabel: '1-rail bank (approximate)',
            meta: `${pocketLabel(bank.pocketId)} · ${Math.round(bank.strike.power)}/10`,
            headline: `1-rail bank on the ${lowestBall.id}-ball into the ${pocketLabel(bank.pocketId)} (approximate)`,
            reason: bankReason,
            targetPocketId: bank.pocketId,
            strike: bank.strike,
            aimAngle: bank.aimAngle,
            ghostBall: bank.ghostBall,
            simulation: bankSim,
            landingZone: bankLanding?.polygon,
            contactState: bankSim.cueContactState,
            isPot: true,
          })
        }

        if (options.length > 0) {
          options.push({
            id: 'tough-cut',
            tabLabel: 'Tough Cut',
            badgeLabel: 'Low-percentage cut',
            meta: `${Math.round(winner.pocketGeom.cutAngleDeg)}° cut · ${Math.round(winner.strike.power)}/10`,
            headline: `Tough cut: pot the ${lowestBall.id}-ball into the ${pocketLabel(winner.pocketGeom.pocket.id)}`,
            reason: mainHydrated.reason,
            targetPocketId: winner.pocketGeom.pocket.id,
            strike: winner.strike,
            aimAngle: winner.aimAngle,
            ghostBall: winner.pocketGeom.ghostBall,
            simulation: mainHydrated.fullSim,
            landingZone: mainHydrated.landing?.polygon,
            contactState: mainHydrated.fullSim.cueContactState,
            fullPlan,
            stalledAtBallId: winnerRunout.stalledAtBallId,
            isPot: true,
          })
          shotOptions = options
          defaultOptionId = combo?.isEarlyNineWin
            ? 'early-9'
            : safety && (safety.opponentSnookered || !safety.opponentHasDirectPot || safety.separationM >= 1.2)
              ? 'safety'
              : 'tough-cut'
        }
      } else if (combo?.isEarlyNineWin) {
        // Easy direct pot exists, AND a dead early 9-ball winning combo is ALSO wired -> show Run-Out + Early 9-Ball tabs!
        shotOptions = [
          {
            id: 'run-out',
            tabLabel: 'Run-Out',
            badgeLabel: 'Recommended pot',
            meta: `${pocketLabel(winner.pocketGeom.pocket.id)} · ${Math.round(winner.strike.power)}/10`,
            headline: `Pot the ${lowestBall.id}-ball into the ${pocketLabel(winner.pocketGeom.pocket.id)}`,
            reason: mainHydrated.reason,
            targetPocketId: winner.pocketGeom.pocket.id,
            strike: winner.strike,
            aimAngle: winner.aimAngle,
            ghostBall: winner.pocketGeom.ghostBall,
            simulation: mainHydrated.fullSim,
            landingZone: mainHydrated.landing?.polygon,
            contactState: mainHydrated.fullSim.cueContactState,
            fullPlan,
            stalledAtBallId: winnerRunout.stalledAtBallId,
            isPot: true,
          },
          buildComboOption(layout, combo),
        ]
        defaultOptionId = 'run-out'
      }

      return {
        kind: 'direct-pot',
        label: `Pot the ${lowestBall.id}-ball into the ${pocketLabel(winner.pocketGeom.pocket.id)}`,
        reason: mainHydrated.reason,
        isApproximate: true,
        targetBallId: lowestBall.id,
        targetPocketId: winner.pocketGeom.pocket.id,
        strike: winner.strike,
        aimAngle: winner.aimAngle,
        ghostBall: winner.pocketGeom.ghostBall,
        simulation: mainHydrated.fullSim,
        landingZone: mainHydrated.landing?.polygon,
        nextTwoBalls: winnerRunout.steps.slice(0, 2),
        fullPlan,
        stalledAtBallId: winnerRunout.stalledAtBallId,
        alternativePlan,
        isToughPot,
        shotOptions,
        defaultOptionId,
        contactState: mainHydrated.fullSim.cueContactState,
        computeTimeMs: nowMs() - start,
      }
    }

    // Step 2b-bank & combo: directly reachable with no clean direct pot -> check for a kiss-free 1-rail bank & wired 2-ball combo
    const noPotCombo = searchTwoBallCombo(layout, cueBall.position, lowestBall)
    const bank = searchOneRailBank(layout, cueBall.position, lowestBall)
    if (bank) {
      const fullSim = simulate(layout, bank.strike, bank.aimAngle, {
        recordPaths: true,
        maxTimeSeconds: 12,
      })
      const cueStop = fullSim.finalPositions['cue']
      const landing = cueStop
        ? computeLandingZone(layout, bank.strike, bank.aimAngle, cueStop)
        : undefined
      const remainingAfterFirst = Math.max(0, sortedObjs.length - 1)
      const runout = isLastBall
        ? { steps: [] as LookaheadStep[], stalledAtBallId: null }
        : planRunout(buildPostShotLayout(layout, fullSim), remainingAfterFirst)

      const mainReason = buildBankReason(
        lowestBall.id,
        bank.pocketId,
        nextBallId,
        bank.hasNextDirectPot,
      )
      const firstStep: LookaheadStep = {
        ballId: lowestBall.id,
        pocketId: bank.pocketId,
        strike: bank.strike,
        aimAngle: bank.aimAngle,
        cuePath: fullSim.paths['cue'] ?? [],
        objectPath: fullSim.paths[String(lowestBall.id)] ?? [],
        ghostBall: bank.ghostBall,
        finalCuePosition: cueStop,
        landingZone: landing?.polygon,
        layoutBefore: cloneLayout(layout),
        layoutAfter: buildPostShotLayout(layout, fullSim),
        reason: mainReason,
        cueBallRailContacts: fullSim.cueBallRailContacts,
        isPot: true,
        contactState: fullSim.cueContactState,
      }

      const fullBankPlan = [firstStep, ...runout.steps]
      const bankSafety = searchSmartSafety(
        layout,
        lowestBall.position,
        lowestBall.id,
        reachability.clearAimAngles,
      )
      const bankOptionsList: ShotOption[] = [
        {
          id: 'bank-1-rail',
          tabLabel: '1-Rail Bank',
          badgeLabel: '1-rail bank (approximate)',
          meta: `${pocketLabel(bank.pocketId)} · ${Math.round(bank.strike.power)}/10`,
          headline: `1-rail bank on the ${lowestBall.id}-ball into the ${pocketLabel(bank.pocketId)} (approximate)`,
          reason: mainReason,
          targetPocketId: bank.pocketId,
          strike: bank.strike,
          aimAngle: bank.aimAngle,
          ghostBall: bank.ghostBall,
          simulation: fullSim,
          landingZone: landing?.polygon,
          contactState: fullSim.cueContactState,
          fullPlan: fullBankPlan,
          stalledAtBallId: runout.stalledAtBallId,
          isPot: true,
        },
      ]
      if (noPotCombo) {
        bankOptionsList.unshift(buildComboOption(layout, noPotCombo))
      }
      if (bankSafety) {
        bankOptionsList.push(buildSafetyOption(layout, lowestBall.id, bankSafety))
      }
      const bankOptions = bankOptionsList.length > 1 ? bankOptionsList : undefined

      return {
        kind: 'bank-1-rail',
        label: `1-rail bank on the ${lowestBall.id}-ball into the ${pocketLabel(bank.pocketId)} (approximate)`,
        reason: mainReason,
        isApproximate: true,
        targetBallId: lowestBall.id,
        targetPocketId: bank.pocketId,
        strike: bank.strike,
        aimAngle: bank.aimAngle,
        ghostBall: bank.ghostBall,
        simulation: fullSim,
        landingZone: landing?.polygon,
        nextTwoBalls: runout.steps.slice(0, 2),
        fullPlan: fullBankPlan,
        stalledAtBallId: runout.stalledAtBallId,
        shotOptions: bankOptions,
        defaultOptionId: noPotCombo?.isEarlyNineWin ? 'early-9' : bankOptions ? 'bank-1-rail' : undefined,
        contactState: fullSim.cueContactState,
        computeTimeMs: nowMs() - start,
      }
    }

    // Step 2c: directly reachable, no clean direct pot or kiss-free bank -> prefer Smart Safety (+ wired Combo tab if available), else simplest legal hit
    const smartSafety = searchSmartSafety(
      layout,
      lowestBall.position,
      lowestBall.id,
      reachability.clearAimAngles,
    )
    if (smartSafety) {
      const safetyOpt = buildSafetyOption(layout, lowestBall.id, smartSafety)
      const noPotOptions = noPotCombo ? [buildComboOption(layout, noPotCombo), safetyOpt] : undefined
      return {
        kind: 'legal-hit-only',
        label: `No good pot found — ${safetyOpt.headline.toLowerCase()}`,
        reason: safetyOpt.reason,
        isApproximate: true,
        targetBallId: lowestBall.id,
        strike: smartSafety.strike,
        aimAngle: smartSafety.aimAngle,
        ghostBall: smartSafety.ghostBall,
        simulation: smartSafety.sim,
        landingZone: safetyOpt.landingZone,
        shotOptions: noPotOptions,
        defaultOptionId: noPotCombo ? (noPotCombo.isEarlyNineWin ? 'early-9' : 'combo') : undefined,
        contactState: smartSafety.sim.cueContactState,
        nextTwoBalls: [],
        computeTimeMs: nowMs() - start,
      }
    }

    const legalHit = searchSimpleLegalHit(
      layout,
      cueBall.position,
      lowestBall.position,
      lowestBall.id,
      reachability.clearAimAngles,
    )

    if (legalHit) {
      const fullSim = simulate(layout, legalHit.strike, legalHit.aimAngle, {
        recordPaths: true,
        maxTimeSeconds: 12,
      })
      const cueStop = fullSim.finalPositions['cue']
      const landing = cueStop
        ? computeLandingZone(layout, legalHit.strike, legalHit.aimAngle, cueStop)
        : undefined
      const ghostBall = findGhostBallFromPath(fullSim.paths['cue'] ?? [], lowestBall.position)

      return {
        kind: 'legal-hit-only',
        label: `No good pot found — legal hit only on the ${lowestBall.id}-ball`,
        reason: buildLegalHitReason(lowestBall.id),
        isApproximate: true,
        targetBallId: lowestBall.id,
        strike: legalHit.strike,
        aimAngle: legalHit.aimAngle,
        ghostBall,
        simulation: fullSim,
        landingZone: landing?.polygon,
        contactState: fullSim.cueContactState,
        nextTwoBalls: [],
        computeTimeMs: nowMs() - start,
      }
    }

    return {
      kind: 'no-shot',
      label: 'No good pot found',
      reason: `No clean direct pot or simple legal hit could be found on the ${lowestBall.id}-ball.`,
      isApproximate: true,
      targetBallId: lowestBall.id,
      computeTimeMs: nowMs() - start,
    }
  }

  // Step 2b: snookered -> try 1-rail kick, then 2-rail kick
  const kick1 = searchOneRailKick(layout, cueBall.position, lowestBall.position, lowestBall.id)
  if (kick1) {
    const fullSim = simulate(layout, kick1.strike, kick1.aimAngle, {
      recordPaths: true,
      maxTimeSeconds: 12,
    })
    const cueStop = fullSim.finalPositions['cue']
    const landing = cueStop
      ? computeLandingZone(layout, kick1.strike, kick1.aimAngle, cueStop)
      : undefined
    const ghostBall = findGhostBallFromPath(fullSim.paths['cue'] ?? [], lowestBall.position)

    return {
      kind: 'kick-1-rail',
      label: `1-rail kick at the ${lowestBall.id}-ball (approximate)`,
      reason: buildKickReason(lowestBall.id, 1, kick1.pottedTarget),
      isApproximate: true,
      targetBallId: lowestBall.id,
      strike: kick1.strike,
      aimAngle: kick1.aimAngle,
      ghostBall,
      simulation: fullSim,
      landingZone: landing?.polygon,
      contactState: fullSim.cueContactState,
      nextTwoBalls: [],
      computeTimeMs: nowMs() - start,
    }
  }

  const kick2 = searchTwoRailKick(layout, cueBall.position, lowestBall.position, lowestBall.id)
  if (kick2) {
    const fullSim = simulate(layout, kick2.strike, kick2.aimAngle, {
      recordPaths: true,
      maxTimeSeconds: 12,
    })
    const cueStop = fullSim.finalPositions['cue']
    const landing = cueStop
      ? computeLandingZone(layout, kick2.strike, kick2.aimAngle, cueStop)
      : undefined
    const ghostBall = findGhostBallFromPath(fullSim.paths['cue'] ?? [], lowestBall.position)

    return {
      kind: 'kick-2-rail',
      label: `2-rail kick at the ${lowestBall.id}-ball (approximate)`,
      reason: buildKickReason(lowestBall.id, 2, kick2.pottedTarget),
      isApproximate: true,
      targetBallId: lowestBall.id,
      strike: kick2.strike,
      aimAngle: kick2.aimAngle,
      ghostBall,
      simulation: fullSim,
      landingZone: landing?.polygon,
      contactState: fullSim.cueContactState,
      nextTwoBalls: [],
      computeTimeMs: nowMs() - start,
    }
  }

  return {
    kind: 'no-shot',
    label: `No valid kick found for the ${lowestBall.id}-ball`,
    reason: `The ${lowestBall.id}-ball is snookered and no reliable 1-rail or 2-rail kick was found.`,
    isApproximate: true,
    targetBallId: lowestBall.id,
    computeTimeMs: nowMs() - start,
  }
}
