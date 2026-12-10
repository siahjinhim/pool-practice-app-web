import React from 'react'
import { SVG_SCALE, tableToSvg, type Point } from '../table'
import type { DrawnPath, TableNote, TargetZone } from './types'

function toSvgPoints(points: readonly Point[]): string {
  return points
    .map((p) => {
      const s = tableToSvg(p)
      return `${s.x.toFixed(1)},${s.y.toFixed(1)}`
    })
    .join(' ')
}

export interface DrillUnderlayProps {
  paths: readonly DrawnPath[]
  targetZones: readonly TargetZone[]
  draftPath?: { kind: 'cue' | 'object'; style: 'solid' | 'dotted'; points: Point[] } | null
}

/** Renders drill target zones and drawn cue/object ball paths UNDER the balls */
export const DrillUnderlay: React.FC<DrillUnderlayProps> = ({
  paths,
  targetZones,
  draftPath,
}) => {
  return (
    <g className="drill-underlay" pointerEvents="none" data-testid="drill-underlay">
      <defs>
        <marker
          id="arrow-cue"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="5"
          markerHeight="5"
          orient="auto-start-reverse"
        >
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#f8fafc" />
        </marker>
        <marker
          id="arrow-obj"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="5"
          markerHeight="5"
          orient="auto-start-reverse"
        >
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#facc15" />
        </marker>
      </defs>

      {/* Target zones */}
      {targetZones.map((zone) => {
        const c = tableToSvg(zone.center)
        const rx = zone.radiusX * SVG_SCALE
        const ry = zone.radiusY * SVG_SCALE
        return (
          <g key={zone.id} data-testid={`target-zone-${zone.id}`}>
            <ellipse
              cx={c.x}
              cy={c.y}
              rx={rx}
              ry={ry}
              fill="rgba(56, 189, 248, 0.22)"
              stroke="#38bdf8"
              strokeWidth={5}
              strokeDasharray="14 8"
            />
            {zone.label && (
              <text
                x={c.x}
                y={c.y + ry + 34}
                textAnchor="middle"
                fontSize={34}
                fontWeight="700"
                fill="#bae6fd"
                stroke="#071914"
                strokeWidth={5}
                paintOrder="stroke"
                fontFamily="system-ui, -apple-system, sans-serif"
              >
                {zone.label}
              </text>
            )}
          </g>
        )
      })}

      {/* Saved drawn paths */}
      {paths.map((p) => {
        if (p.points.length < 2) return null
        const color = p.kind === 'cue' ? '#f8fafc' : '#facc15'
        const dash = p.style === 'dotted' ? '4 18' : undefined
        const marker = p.kind === 'cue' ? 'url(#arrow-cue)' : 'url(#arrow-obj)'
        return (
          <g key={p.id} data-testid={`drawn-path-${p.id}`}>
            <polyline
              points={toSvgPoints(p.points)}
              fill="none"
              stroke={color}
              strokeWidth={8}
              strokeDasharray={dash}
              strokeLinecap="round"
              strokeLinejoin="round"
              markerEnd={marker}
              opacity={0.92}
            />
            {/* Small bend vertices if path has bends */}
            {p.points.slice(1, -1).map((bend, bi) => {
              const s = tableToSvg(bend)
              return <circle key={bi} cx={s.x} cy={s.y} r={8} fill={color} opacity={0.8} />
            })}
          </g>
        )
      })}

      {/* Live draft path currently being clicked out */}
      {draftPath && draftPath.points.length >= 1 && (
        <g opacity={0.9}>
          {draftPath.points.length >= 2 && (
            <polyline
              points={toSvgPoints(draftPath.points)}
              fill="none"
              stroke={draftPath.kind === 'cue' ? '#ffffff' : '#fde047'}
              strokeWidth={8}
              strokeDasharray={draftPath.style === 'dotted' ? '4 18' : '18 10'}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {draftPath.points.map((pt, idx) => {
            const s = tableToSvg(pt)
            return (
              <circle
                key={idx}
                cx={s.x}
                cy={s.y}
                r={12}
                fill={draftPath.kind === 'cue' ? '#38bdf8' : '#facc15'}
                stroke="#0f172a"
                strokeWidth={3}
              />
            )
          })}
        </g>
      )}
    </g>
  )
}

export interface DrillNotesOverlayProps {
  notes: readonly TableNote[]
}

/** Renders text notes placed on the table OVER the balls */
export const DrillNotesOverlay: React.FC<DrillNotesOverlayProps> = ({ notes }) => {
  if (notes.length === 0) return null
  return (
    <g className="drill-notes-overlay" pointerEvents="none" data-testid="drill-notes-overlay">
      {notes.map((n) => {
        const s = tableToSvg(n.position)
        const approxW = Math.max(180, n.text.length * 22 + 36)
        return (
          <g key={n.id} transform={`translate(${s.x}, ${s.y})`}>
            <rect
              x={-approxW / 2}
              y={-28}
              width={approxW}
              height={52}
              rx={12}
              fill="rgba(10, 18, 15, 0.86)"
              stroke="rgba(226, 232, 240, 0.45)"
              strokeWidth={3}
            />
            <text
              x={0}
              y={10}
              textAnchor="middle"
              fontSize={32}
              fontWeight="600"
              fill="#f8fafc"
              fontFamily="system-ui, -apple-system, sans-serif"
            >
              {n.text}
            </text>
          </g>
        )
      })}
    </g>
  )
}
