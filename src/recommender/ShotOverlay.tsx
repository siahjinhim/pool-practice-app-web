import React from 'react'
import { BALL_RADIUS, SVG_SCALE, tableToSvg, type Point } from '../table'
import type { ShotRecommendation } from './types'

function pointsToSvgPolyline(points: readonly Point[]): string {
  return points
    .map((p) => {
      const s = tableToSvg(p)
      return `${s.x.toFixed(1)},${s.y.toFixed(1)}`
    })
    .join(' ')
}

export interface ShotOverlayProps {
  recommendation: ShotRecommendation | null
}

/**
 * Renders physics-simulated shot paths on top of the cloth (under the balls):
 * - Next-two-ball rough plan (visually lighter)
 * - Shaded cue-ball landing zone
 * - Ghost ball aiming circle
 * - Object ball path to pocket
 * - Cue ball full path as a dotted line
 */
export const ShotOverlay: React.FC<ShotOverlayProps> = ({ recommendation }) => {
  if (!recommendation || recommendation.kind === 'no-shot' || !recommendation.simulation) {
    return null
  }

  const sim = recommendation.simulation
  const cuePath = sim.paths['cue'] ?? []
  const objPath =
    recommendation.targetBallId !== null
      ? (sim.paths[String(recommendation.targetBallId)] ?? [])
      : []

  const ballR = BALL_RADIUS * SVG_SCALE
  const ghostSvg = recommendation.ghostBall ? tableToSvg(recommendation.ghostBall) : null
  const cueStop = sim.finalPositions['cue'] ? tableToSvg(sim.finalPositions['cue']) : null

  return (
    <g className="shot-overlay" pointerEvents="none" data-testid="shot-overlay">
      {/* 1. Rough position plan for next two balls — visually lighter than main shot */}
      {recommendation.nextTwoBalls &&
        recommendation.nextTwoBalls.map((step, idx) => {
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
      {recommendation.landingZone && recommendation.landingZone.length >= 3 && (
        <polygon
          points={pointsToSvgPolyline(recommendation.landingZone)}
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

      {/* 5. Ghost ball position so the player knows where to aim */}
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
