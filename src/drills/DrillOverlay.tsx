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

export type CanvasSelection =
  | { type: 'path'; id: string }
  | { type: 'zone'; id: string }
  | { type: 'note'; id: string }
  | null

export interface DrillUnderlayProps {
  paths: readonly DrawnPath[]
  targetZones: readonly TargetZone[]
  draftPath?: { kind: 'cue' | 'object'; style: 'solid' | 'dotted'; points: Point[] } | null
  /** Live cursor point for rubber-band preview while drawing a line */
  draftHoverPoint?: Point | null
  /** Enable interactive click-to-select & drag-to-edit handles (used inside DrillEditor) */
  interactive?: boolean
  selected?: CanvasSelection
  onPathPointerDown?: (pathId: string, e: React.PointerEvent<SVGElement>) => void
  onPathVertexPointerDown?: (pathId: string, vertexIndex: number, e: React.PointerEvent<SVGElement>) => void
  onPathInsertBend?: (pathId: string, insertAtIndex: number, midpoint: Point, e: React.PointerEvent<SVGElement>) => void
  onZonePointerDown?: (zoneId: string, e: React.PointerEvent<SVGElement>) => void
  onZoneResizePointerDown?: (zoneId: string, e: React.PointerEvent<SVGElement>) => void
}

/** Renders drill target zones and drawn cue/object ball paths UNDER the balls */
export const DrillUnderlay: React.FC<DrillUnderlayProps> = ({
  paths,
  targetZones,
  draftPath,
  draftHoverPoint = null,
  interactive = false,
  selected = null,
  onPathPointerDown,
  onPathVertexPointerDown,
  onPathInsertBend,
  onZonePointerDown,
  onZoneResizePointerDown,
}) => {
  return (
    <g
      className="drill-underlay"
      pointerEvents={interactive ? 'auto' : 'none'}
      data-testid="drill-underlay"
    >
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
        const isSelected = interactive && selected?.type === 'zone' && selected.id === zone.id
        return (
          <g
            key={zone.id}
            data-testid={`target-zone-${zone.id}`}
            className={interactive ? 'drill-interactive-el' : undefined}
            style={interactive ? { cursor: 'move' } : undefined}
            onPointerDown={
              interactive
                ? (e) => {
                    e.stopPropagation()
                    onZonePointerDown?.(zone.id, e)
                  }
                : undefined
            }
          >
            {isSelected && (
              <ellipse
                cx={c.x}
                cy={c.y}
                rx={rx + 10}
                ry={ry + 10}
                fill="none"
                stroke="#facc15"
                strokeWidth={5}
                opacity={0.9}
              />
            )}
            <ellipse
              cx={c.x}
              cy={c.y}
              rx={rx}
              ry={ry}
              fill={isSelected ? 'rgba(56, 189, 248, 0.30)' : 'rgba(56, 189, 248, 0.22)'}
              stroke={isSelected ? '#7dd3fc' : '#38bdf8'}
              strokeWidth={isSelected ? 6 : 5}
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
                pointerEvents="none"
              >
                {zone.label}
              </text>
            )}
            {/* Draggable resize handle on right edge when selected */}
            {isSelected && (
              <g
                style={{ cursor: 'ew-resize' }}
                data-testid={`zone-resize-handle-${zone.id}`}
                onPointerDown={(e) => {
                  e.stopPropagation()
                  onZoneResizePointerDown?.(zone.id, e)
                }}
              >
                <circle cx={c.x + rx} cy={c.y} r={26} fill="transparent" />
                <circle
                  cx={c.x + rx}
                  cy={c.y}
                  r={14}
                  fill="#38bdf8"
                  stroke="#06140f"
                  strokeWidth={4}
                />
              </g>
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
        const isSelected = interactive && selected?.type === 'path' && selected.id === p.id
        const svgPts = toSvgPoints(p.points)

        return (
          <g key={p.id} data-testid={`drawn-path-${p.id}`}>
            {/* Wide invisible hit-target stroke for effortless click/tap selection */}
            {interactive && (
              <polyline
                points={svgPts}
                fill="none"
                stroke="transparent"
                strokeWidth={38}
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ cursor: 'move' }}
                onPointerDown={(e) => {
                  e.stopPropagation()
                  onPathPointerDown?.(p.id, e)
                }}
              />
            )}

            {/* Glow highlight behind selected line */}
            {isSelected && (
              <polyline
                points={svgPts}
                fill="none"
                stroke="rgba(56, 189, 248, 0.45)"
                strokeWidth={22}
                strokeLinecap="round"
                strokeLinejoin="round"
                pointerEvents="none"
              />
            )}

            <polyline
              points={svgPts}
              fill="none"
              stroke={color}
              strokeWidth={8}
              strokeDasharray={dash}
              strokeLinecap="round"
              strokeLinejoin="round"
              markerEnd={marker}
              opacity={0.95}
              pointerEvents="none"
            />

            {/* Small bend vertices when not selected */}
            {!isSelected &&
              p.points.slice(1, -1).map((bend, bi) => {
                const s = tableToSvg(bend)
                return (
                  <circle
                    key={bi}
                    cx={s.x}
                    cy={s.y}
                    r={8}
                    fill={color}
                    opacity={0.8}
                    pointerEvents="none"
                  />
                )
              })}

            {/* Interactive handles when selected: drag any endpoint/bend OR click '+' midpoint to add a bend */}
            {isSelected && (
              <>
                {p.points.slice(0, -1).map((ptA, segIdx) => {
                  const ptB = p.points[segIdx + 1]!
                  const mid: Point = {
                    x: (ptA.x + ptB.x) / 2,
                    y: (ptA.y + ptB.y) / 2,
                  }
                  const midSvg = tableToSvg(mid)
                  return (
                    <g
                      key={`mid-${segIdx}`}
                      style={{ cursor: 'copy' }}
                      data-testid={`path-add-bend-${segIdx}`}
                      onPointerDown={(e) => {
                        e.stopPropagation()
                        onPathInsertBend?.(p.id, segIdx + 1, mid, e)
                      }}
                    >
                      <circle cx={midSvg.x} cy={midSvg.y} r={22} fill="transparent" />
                      <circle
                        cx={midSvg.x}
                        cy={midSvg.y}
                        r={12}
                        fill="#10b981"
                        stroke="#06140f"
                        strokeWidth={3}
                        opacity={0.9}
                      />
                      <text
                        x={midSvg.x}
                        y={midSvg.y + 7}
                        textAnchor="middle"
                        fontSize={22}
                        fontWeight="800"
                        fill="#06140f"
                        pointerEvents="none"
                      >
                        +
                      </text>
                    </g>
                  )
                })}

                {p.points.map((pt, vi) => {
                  const s = tableToSvg(pt)
                  const isEndpoint = vi === 0 || vi === p.points.length - 1
                  return (
                    <g
                      key={`vertex-${vi}`}
                      style={{ cursor: 'grab' }}
                      data-testid={`path-vertex-${vi}`}
                      onPointerDown={(e) => {
                        e.stopPropagation()
                        onPathVertexPointerDown?.(p.id, vi, e)
                      }}
                    >
                      <circle cx={s.x} cy={s.y} r={26} fill="transparent" />
                      <circle
                        cx={s.x}
                        cy={s.y}
                        r={isEndpoint ? 14 : 12}
                        fill={vi === p.points.length - 1 ? '#facc15' : '#38bdf8'}
                        stroke="#06140f"
                        strokeWidth={4}
                      />
                    </g>
                  )
                })}
              </>
            )}
          </g>
        )
      })}

      {/* Live draft path currently being clicked out (+ rubber-band preview to cursor) */}
      {draftPath && draftPath.points.length >= 1 && (
        <g opacity={0.95} pointerEvents="none" data-testid="draft-path-preview">
          {draftPath.points.length >= 2 && (
            <polyline
              points={toSvgPoints(draftPath.points)}
              fill="none"
              stroke={draftPath.kind === 'cue' ? '#ffffff' : '#fde047'}
              strokeWidth={8}
              strokeDasharray={draftPath.style === 'dotted' ? '4 18' : undefined}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {draftHoverPoint && (() => {
            const last = tableToSvg(draftPath.points[draftPath.points.length - 1]!)
            const cur = tableToSvg(draftHoverPoint)
            return (
              <line
                x1={last.x}
                y1={last.y}
                x2={cur.x}
                y2={cur.y}
                stroke={draftPath.kind === 'cue' ? '#7dd3fc' : '#fde047'}
                strokeWidth={5}
                strokeDasharray="10 10"
                opacity={0.7}
              />
            )
          })()}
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
  interactive?: boolean
  selected?: CanvasSelection
  onNotePointerDown?: (noteId: string, e: React.PointerEvent<SVGElement>) => void
}

/** Renders text notes placed on the table OVER the balls (selectable & draggable in edit mode) */
export const DrillNotesOverlay: React.FC<DrillNotesOverlayProps> = ({
  notes,
  interactive = false,
  selected = null,
  onNotePointerDown,
}) => {
  if (notes.length === 0) return null
  return (
    <g
      className="drill-notes-overlay"
      pointerEvents={interactive ? 'auto' : 'none'}
      data-testid="drill-notes-overlay"
    >
      {notes.map((n) => {
        const s = tableToSvg(n.position)
        const displayText = n.text || 'Type note…'
        const approxW = Math.max(180, displayText.length * 22 + 40)
        const isSelected = interactive && selected?.type === 'note' && selected.id === n.id
        return (
          <g
            key={n.id}
            transform={`translate(${s.x}, ${s.y})`}
            data-testid={`table-note-${n.id}`}
            style={interactive ? { cursor: 'move' } : undefined}
            onPointerDown={
              interactive
                ? (e) => {
                    e.stopPropagation()
                    onNotePointerDown?.(n.id, e)
                  }
                : undefined
            }
          >
            <rect
              x={-approxW / 2}
              y={-30}
              width={approxW}
              height={56}
              rx={12}
              fill={isSelected ? 'rgba(20, 42, 34, 0.96)' : 'rgba(10, 18, 15, 0.88)'}
              stroke={isSelected ? '#facc15' : 'rgba(226, 232, 240, 0.5)'}
              strokeWidth={isSelected ? 5 : 3}
            />
            <text
              x={0}
              y={10}
              textAnchor="middle"
              fontSize={32}
              fontWeight="600"
              fill={n.text ? '#f8fafc' : '#94a3b8'}
              fontFamily="system-ui, -apple-system, sans-serif"
              pointerEvents="none"
            >
              {displayText}
            </text>
          </g>
        )
      })}
    </g>
  )
}
