import React from 'react'
import { BALL_RADIUS, SVG_SCALE, getCueBall, tableToSvg, type ObjectBallId, type Point } from '../table'
import type { SimulationResult } from '../physics'
import { dist, normalizeAngle } from './geometry'
import type { LookaheadStep, ShotOption, ShotRecommendation } from './types'

function pointsToSvgPolyline(points: readonly Point[]): string {
  return points
    .map((p) => {
      const s = tableToSvg(p)
      return `${s.x.toFixed(1)},${s.y.toFixed(1)}`
    })
    .join(' ')
}

export interface SandboxOverlayData {
  sim: SimulationResult
  aimAngle: number
  cuePos: Point
  firstHitStartPos?: Point
  lowestBallId: ObjectBallId | null
}

export interface ShotOverlayProps {
  recommendation: ShotRecommendation | null
  /** Which shot in fullPlan is currently being viewed (0 = current Shot 1, 1 = planned Shot 2, etc.) */
  activeStepIndex?: number
  /** Optional override plan (used when toggling between Plan 1 and Plan 2) */
  planOverride?: LookaheadStep[] | null
  /** Optional active tactical choice (Safety / Early 9-Ball / Combo / 1-Rail Bank / Tough Cut) */
  optionOverride?: ShotOption | null
  /** Live interactive What-If Shot Tester simulation overlay */
  sandboxData?: SandboxOverlayData | null
}

/**
 * Renders physics-simulated shot paths on top of the cloth (under the balls):
 * - Next-two-ball rough plan after the active step (visually lighter)
 * - Shaded cue-ball landing zone
 * - Ghost ball aiming circle
 * - Object ball path to pocket
 * - Cue ball full path as a dotted line
 */
export const ShotOverlay: React.FC<ShotOverlayProps> = ({
  recommendation,
  activeStepIndex = 0,
  planOverride = null,
  optionOverride = null,
  sandboxData = null,
}) => {
  const ballR = BALL_RADIUS * SVG_SCALE

  // Interactive "What If?" Shot Tester overlay
  if (sandboxData) {
    const { sim, aimAngle, cuePos, firstHitStartPos } = sandboxData
    const cuePath = sim.paths['cue'] ?? []
    const firstHitId = sim.firstHitBallId
    const primaryObjPath = firstHitId !== null ? (sim.paths[String(firstHitId)] ?? []) : []

    // Find ghost ball (cue position closest to first-hit object ball along cue path)
    let ghostBall: Point | undefined
    if (firstHitStartPos && cuePath.length >= 2) {
      let best = cuePath[0]!
      let bestD = dist(best, firstHitStartPos)
      for (let i = 1; i < cuePath.length; i++) {
        const d = dist(cuePath[i]!, firstHitStartPos)
        if (d < bestD) {
          bestD = d
          best = cuePath[i]!
        }
      }
      if (bestD < BALL_RADIUS * 2.6) {
        ghostBall = best
      }
    }

    // Collect any OTHER object balls that moved noticeably (> 2 cm) — e.g. combos & breakouts
    const extraObjPaths: { id: string; points: Point[] }[] = []
    for (const [id, pts] of Object.entries(sim.paths)) {
      if (id === 'cue' || (firstHitId !== null && id === String(firstHitId))) continue
      if (pts.length >= 2 && dist(pts[0]!, pts[pts.length - 1]!) > 0.02) {
        extraObjPaths.push({ id, points: pts })
      }
    }

    const cueStopPt = sim.finalPositions['cue']
    const cueStopSvg = cueStopPt ? tableToSvg(cueStopPt) : null
    const ghostSvg = ghostBall ? tableToSvg(ghostBall) : null
    const cueSvg = tableToSvg(cuePos)
    const aimHandlePt: Point = {
      x: cuePos.x + Math.cos(aimAngle) * 0.45,
      y: cuePos.y + Math.sin(aimAngle) * 0.45,
    }
    const aimHandleSvg = tableToSvg(aimHandlePt)

    // 90-degree tangent reference at first contact
    let tangentLine: { start: Point; end: Point; labelPos: Point } | null = null
    if (ghostBall && firstHitStartPos) {
      const locDx = firstHitStartPos.x - ghostBall.x
      const locDy = firstHitStartPos.y - ghostBall.y
      if (Math.hypot(locDx, locDy) > 1e-4) {
        const locAngle = Math.atan2(locDy, locDx)
        const incomingAngle = Math.atan2(ghostBall.y - cuePos.y, ghostBall.x - cuePos.x)
        const signedCut = normalizeAngle(incomingAngle - locAngle)
        const cutDeg = (Math.abs(signedCut) * 180) / Math.PI
        const primaryDir = signedCut >= 0 ? locAngle + Math.PI / 2 : locAngle - Math.PI / 2
        const fwdLen = cutDeg < 2.5 ? 0.2 : 0.36
        const backLen = cutDeg < 2.5 ? 0.2 : 0.12
        tangentLine = {
          start: tableToSvg({
            x: ghostBall.x - Math.cos(primaryDir) * backLen,
            y: ghostBall.y - Math.sin(primaryDir) * backLen,
          }),
          end: tableToSvg({
            x: ghostBall.x + Math.cos(primaryDir) * fwdLen,
            y: ghostBall.y + Math.sin(primaryDir) * fwdLen,
          }),
          labelPos: tableToSvg({
            x: ghostBall.x + Math.cos(primaryDir) * (fwdLen + 0.055),
            y: ghostBall.y + Math.sin(primaryDir) * (fwdLen + 0.055),
          }),
        }
      }
    }

    return (
      <g className="shot-overlay" pointerEvents="none" data-testid="sandbox-overlay">
        {/* Aim ray & handle */}
        <line
          x1={cueSvg.x}
          y1={cueSvg.y}
          x2={aimHandleSvg.x}
          y2={aimHandleSvg.y}
          stroke="rgba(251, 191, 36, 0.55)"
          strokeWidth={5}
          strokeDasharray="12 10"
        />
        <circle
          cx={aimHandleSvg.x}
          cy={aimHandleSvg.y}
          r={14}
          fill="rgba(251, 191, 36, 0.28)"
          stroke="#fbbf24"
          strokeWidth={4}
        />

        {/* Secondary / combo object ball paths */}
        {extraObjPaths.map((p) => (
          <polyline
            key={`sandbox-extra-${p.id}`}
            points={pointsToSvgPolyline(p.points)}
            fill="none"
            stroke="#fb923c"
            strokeWidth={9}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={0.92}
            data-testid="combo-ball-path"
          />
        ))}

        {/* Primary object ball path */}
        {primaryObjPath.length >= 2 && (
          <polyline
            points={pointsToSvgPolyline(primaryObjPath)}
            fill="none"
            stroke="#facc15"
            strokeWidth={9}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={0.92}
            data-testid="object-ball-path"
          />
        )}

        {/* Cue ball dotted path */}
        {cuePath.length >= 2 && (
          <polyline
            points={pointsToSvgPolyline(cuePath)}
            fill="none"
            stroke={sim.cueBallScratched ? '#f87171' : '#f8fafc'}
            strokeWidth={8}
            strokeDasharray="2 18"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={0.95}
            data-testid="cue-ball-path"
          />
        )}

        {/* 90-degree tangent reference */}
        {tangentLine && (
          <g opacity={0.55} data-testid="tangent-line">
            <line
              x1={tangentLine.start.x}
              y1={tangentLine.start.y}
              x2={tangentLine.end.x}
              y2={tangentLine.end.y}
              stroke="#5eead4"
              strokeWidth={4}
              strokeDasharray="10 10"
              strokeLinecap="round"
            />
            <text
              x={tangentLine.labelPos.x}
              y={tangentLine.labelPos.y + 8}
              textAnchor="middle"
              fontSize={24}
              fontWeight="700"
              fill="#99f6e4"
              stroke="#06140f"
              strokeWidth={4}
              paintOrder="stroke"
              fontFamily="system-ui, -apple-system, sans-serif"
            >
              90°
            </text>
          </g>
        )}

        {/* Ghost ball */}
        {ghostSvg && (
          <g data-testid="ghost-ball">
            <circle
              cx={ghostSvg.x}
              cy={ghostSvg.y}
              r={ballR}
              fill="rgba(255, 255, 255, 0.14)"
              stroke="#ffffff"
              strokeWidth={4}
              strokeDasharray="10 8"
            />
            <circle cx={ghostSvg.x} cy={ghostSvg.y} r={5} fill="#ffffff" />
          </g>
        )}

        {/* Cue ball stop marker */}
        {cueStopSvg && (
          <g data-testid="cue-stop-marker">
            <circle
              cx={cueStopSvg.x}
              cy={cueStopSvg.y}
              r={ballR * 0.65}
              fill="rgba(56, 189, 248, 0.25)"
              stroke="#38bdf8"
              strokeWidth={4}
            />
            <circle cx={cueStopSvg.x} cy={cueStopSvg.y} r={5} fill="#e0f2fe" />
          </g>
        )}
      </g>
    )
  }

  if (!recommendation || recommendation.kind === 'no-shot') {
    return null
  }

  const fullPlan =
    planOverride && planOverride.length > 0
      ? planOverride
      : optionOverride
        ? (optionOverride.fullPlan ?? [])
        : recommendation.fullPlan
  const activeStep =
    fullPlan && fullPlan.length > 0
      ? (fullPlan[Math.min(activeStepIndex, fullPlan.length - 1)] ?? null)
      : null

  const sim = optionOverride ? optionOverride.simulation : recommendation.simulation
  if (!activeStep && !sim) return null

  const cuePath = activeStep ? activeStep.cuePath : (sim?.paths['cue'] ?? [])
  const objPath = activeStep
    ? activeStep.objectPath
    : recommendation.targetBallId !== null
      ? (sim?.paths[String(recommendation.targetBallId)] ?? [])
      : []
  const secondaryObjPath =
    !activeStep && optionOverride?.secondaryBallId !== undefined
      ? (sim?.paths[String(optionOverride.secondaryBallId)] ?? [])
      : []

  const ghostBall = activeStep
    ? activeStep.ghostBall
    : optionOverride
      ? optionOverride.ghostBall
      : recommendation.ghostBall
  const landingZone = activeStep
    ? activeStep.landingZone
    : optionOverride
      ? optionOverride.landingZone
      : recommendation.landingZone
  const cueStopPt = activeStep ? activeStep.finalCuePosition : sim?.finalPositions['cue']

  // Show up to the next 2 balls AFTER the currently viewed shot as visually lighter lines
  const followUps =
    fullPlan && fullPlan.length > 0
      ? fullPlan.slice(activeStepIndex + 1, activeStepIndex + 3)
      : optionOverride
        ? []
        : (recommendation.nextTwoBalls ?? []).slice(0, 2)

  const ghostSvg = ghostBall ? tableToSvg(ghostBall) : null
  const cueStop = cueStopPt ? tableToSvg(cueStopPt) : null

  // Compute faint 90-degree tangent reference line at the ghost ball so the player immediately sees
  // whether the simulated cue path rides the tangent (stun), bends forward (rolling), or pulls back (draw).
  let tangentLine: { start: Point; end: Point; labelPos: Point } | null = null
  const objStart = objPath[0]
  if (ghostBall && objStart && cuePath.length >= 2) {
    const locDx = objStart.x - ghostBall.x
    const locDy = objStart.y - ghostBall.y
    const locDist = Math.hypot(locDx, locDy)
    if (locDist > 1e-4) {
      const locAngle = Math.atan2(locDy, locDx)
      // Find cue-ball approach direction into the ghost ball
      const cueStart = cuePath[0]!
      const incomingAngle = Math.atan2(ghostBall.y - cueStart.y, ghostBall.x - cueStart.x)
      const signedCut = normalizeAngle(incomingAngle - locAngle)
      const cutDeg = (Math.abs(signedCut) * 180) / Math.PI
      const primaryDir = signedCut >= 0 ? locAngle + Math.PI / 2 : locAngle - Math.PI / 2
      const fwdLen = cutDeg < 2.5 ? 0.2 : 0.36
      const backLen = cutDeg < 2.5 ? 0.2 : 0.12
      const startPt: Point = {
        x: ghostBall.x - Math.cos(primaryDir) * backLen,
        y: ghostBall.y - Math.sin(primaryDir) * backLen,
      }
      const endPt: Point = {
        x: ghostBall.x + Math.cos(primaryDir) * fwdLen,
        y: ghostBall.y + Math.sin(primaryDir) * fwdLen,
      }
      const labelPt: Point = {
        x: ghostBall.x + Math.cos(primaryDir) * (fwdLen + 0.055),
        y: ghostBall.y + Math.sin(primaryDir) * (fwdLen + 0.055),
      }
      tangentLine = {
        start: tableToSvg(startPt),
        end: tableToSvg(endPt),
        labelPos: tableToSvg(labelPt),
      }
    }
  }
  const bihCuePos =
    recommendation.isBallInHand && activeStepIndex === 0
      ? (activeStep ? getCueBall(activeStep.layoutBefore)?.position : undefined) ??
        recommendation.recommendedCuePosition
      : null
  const bihCueSvg = bihCuePos ? tableToSvg(bihCuePos) : null

  return (
    <g className="shot-overlay" pointerEvents="none" data-testid="shot-overlay">
      {/* 0. Ball-in-hand cue ball placement ring */}
      {bihCueSvg && (
        <g data-testid="bih-placement-marker">
          <circle
            cx={bihCueSvg.x}
            cy={bihCueSvg.y}
            r={ballR + 18}
            fill="rgba(34, 197, 94, 0.2)"
            stroke="#4ade80"
            strokeWidth={6}
            strokeDasharray="12 8"
          />
          <text
            x={bihCueSvg.x}
            y={bihCueSvg.y - ballR - 26}
            textAnchor="middle"
            fontSize={32}
            fontWeight="800"
            fill="#86efac"
            stroke="#06140f"
            strokeWidth={5}
            paintOrder="stroke"
            fontFamily="system-ui, -apple-system, sans-serif"
          >
            Place cue here
          </text>
        </g>
      )}

      {/* 1. Rough position plan for next two balls — visually lighter than main shot */}
      {followUps.map((step, idx) => {
        const opacity = idx === 0 ? 0.42 : 0.25
        return (
          <g key={`lookahead-${step.ballId}-${idx}`} opacity={opacity} data-testid={`lookahead-${idx}`}>
            {step.objectPath.length >= 2 && (
              <polyline
                points={pointsToSvgPolyline(step.objectPath)}
                fill="none"
                stroke="#fde047"
                strokeWidth={6}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {step.cuePath.length >= 2 && (
              <polyline
                points={pointsToSvgPolyline(step.cuePath)}
                fill="none"
                stroke="#e2e8f0"
                strokeWidth={5}
                strokeDasharray="10 14"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {step.ghostBall && (() => {
              const g = tableToSvg(step.ghostBall)
              return (
                <circle
                  cx={g.x}
                  cy={g.y}
                  r={ballR}
                  fill="none"
                  stroke="#f8fafc"
                  strokeWidth={3}
                  strokeDasharray="8 8"
                />
              )
            })()}
          </g>
        )
      })}

      {/* 2. Shaded landing area showing roughly where the cue ball will stop */}
      {landingZone && landingZone.length >= 3 && (
        <polygon
          points={pointsToSvgPolyline(landingZone)}
          fill="rgba(56, 189, 248, 0.22)"
          stroke="rgba(125, 211, 252, 0.72)"
          strokeWidth={4}
          strokeDasharray="10 6"
          data-testid="landing-zone"
        />
      )}

      {/* 3. Object ball path to pocket (solid golden line from physics) */}
      {objPath.length >= 2 && (
        <polyline
          points={pointsToSvgPolyline(objPath)}
          fill="none"
          stroke="#facc15"
          strokeWidth={9}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={0.92}
          data-testid="object-ball-path"
        />
      )}

      {/* 3b. Secondary combo ball path (e.g. Early 9-Ball or 2-Ball Combo) */}
      {secondaryObjPath.length >= 2 && (
        <polyline
          points={pointsToSvgPolyline(secondaryObjPath)}
          fill="none"
          stroke="#fb923c"
          strokeWidth={9}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={0.95}
          data-testid="combo-ball-path"
        />
      )}

      {/* 4. Cue ball full path as a dotted line, including rail contacts */}
      {cuePath.length >= 2 && (
        <polyline
          points={pointsToSvgPolyline(cuePath)}
          fill="none"
          stroke="#f8fafc"
          strokeWidth={8}
          strokeDasharray="2 18"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={0.95}
          data-testid="cue-ball-path"
        />
      )}

      {/* 5. Faint 90-degree tangent reference tick at the ghost ball */}
      {tangentLine && (
        <g opacity={0.55} data-testid="tangent-line">
          <line
            x1={tangentLine.start.x}
            y1={tangentLine.start.y}
            x2={tangentLine.end.x}
            y2={tangentLine.end.y}
            stroke="#5eead4"
            strokeWidth={4}
            strokeDasharray="10 10"
            strokeLinecap="round"
          />
          <text
            x={tangentLine.labelPos.x}
            y={tangentLine.labelPos.y + 8}
            textAnchor="middle"
            fontSize={24}
            fontWeight="700"
            fill="#99f6e4"
            stroke="#06140f"
            strokeWidth={4}
            paintOrder="stroke"
            fontFamily="system-ui, -apple-system, sans-serif"
          >
            90°
          </text>
        </g>
      )}

      {/* 6. Ghost ball position so the player knows where to aim */}
      {ghostSvg && (
        <g data-testid="ghost-ball">
          <circle
            cx={ghostSvg.x}
            cy={ghostSvg.y}
            r={ballR}
            fill="rgba(255, 255, 255, 0.14)"
            stroke="#ffffff"
            strokeWidth={4}
            strokeDasharray="10 8"
          />
          <circle cx={ghostSvg.x} cy={ghostSvg.y} r={5} fill="#ffffff" />
        </g>
      )}

      {/* 6. Expected cue ball stopping marker */}
      {cueStop && (
        <g data-testid="cue-stop-marker">
          <circle
            cx={cueStop.x}
            cy={cueStop.y}
            r={ballR * 0.65}
            fill="rgba(56, 189, 248, 0.25)"
            stroke="#38bdf8"
            strokeWidth={4}
          />
          <circle cx={cueStop.x} cy={cueStop.y} r={5} fill="#e0f2fe" />
        </g>
      )}
    </g>
  )
}
