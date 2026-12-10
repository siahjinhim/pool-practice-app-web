import React, { useState } from 'react'
import { ALL_BALL_IDS, BALL_STYLES } from './constants'
import { resolveBallPosition } from './geometry'
import { clientToTablePoint } from './svgCoords'
import type { BallId, Layout, Point } from './types'

export interface BallTrayProps {
  layout: Layout
  tableSvgRef: React.RefObject<SVGSVGElement | null>
  onPlaceBall: (id: BallId, position: Point) => void
  onRemoveBall: (id: BallId) => void
  disabled?: boolean
}

/**
 * Interactive tray of Cue + Balls 1-10.
 * - Drag any unplaced ball directly onto the virtual table to place it.
 * - Or tap an unplaced ball to place it automatically in an open spot near the centre.
 * - Tap an already-placed ball in the tray to remove it from the table.
 */
export const BallTray: React.FC<BallTrayProps> = ({
  layout,
  tableSvgRef,
  onPlaceBall,
  onRemoveBall,
  disabled = false,
}) => {
  const placedIds = new Set(layout.balls.map((b) => b.id))
  const [dragging, setDragging] = useState<{
    id: BallId
    x: number
    y: number
    moved: boolean
    startX: number
    startY: number
    isTouch: boolean
  } | null>(null)

  const handlePointerDown = (id: BallId, e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled) return
    if (placedIds.has(id)) {
      onRemoveBall(id)
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    setDragging({
      id,
      x: e.clientX,
      y: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      isTouch: e.pointerType === 'touch',
    })
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragging) return
    const moved =
      dragging.moved || Math.hypot(e.clientX - dragging.startX, e.clientY - dragging.startY) > 8
    setDragging({ ...dragging, x: e.clientX, y: e.clientY, moved })
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragging) return
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
    const { id, moved, isTouch } = dragging
    setDragging(null)

    const svg = tableSvgRef.current
    if (moved && svg) {
      const rect = svg.getBoundingClientRect()
      const lift = isTouch ? 48 : 0
      const dropY = e.clientY - lift
      if (
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        dropY >= rect.top &&
        dropY <= rect.bottom
      ) {
        const pt = clientToTablePoint(svg, e.clientX, e.clientY, lift)
        if (pt) {
          onPlaceBall(id, pt)
          return
        }
      }
      // Dropped outside table -> cancel
      return
    }

    // Simple click/tap: place in a sensible default open spot
    const defaultSpot: Point =
      id === 'cue'
        ? { x: -0.635, y: 0 }
        : { x: 0.25 + ((typeof id === 'number' ? id : 0) % 5) * 0.12, y: 0 }
    const resolved = resolveBallPosition(defaultSpot, layout.balls, id)
    if (resolved) {
      onPlaceBall(id, resolved)
    }
  }

  return (
    <div className="ball-tray" role="group" aria-label="Ball tray">
      {ALL_BALL_IDS.map((id) => {
        const style = BALL_STYLES[id]
        const placed = placedIds.has(id)
        return (
          <button
            key={id}
            type="button"
            disabled={disabled}
            data-testid={`tray-ball-${id}`}
            className={`tray-ball-btn ${placed ? 'placed' : ''}`}
            title={
              placed
                ? `Remove ${id === 'cue' ? 'cue ball' : `ball ${id}`} from table`
                : `Drag or tap to place ${id === 'cue' ? 'cue ball' : `ball ${id}`}`
            }
            aria-pressed={placed}
            onPointerDown={(e) => handlePointerDown(id, e)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={() => setDragging(null)}
          >
            <span
              className={`tray-ball-icon ${style.striped ? 'striped' : ''}`}
              style={{ '--ball-color': style.color } as React.CSSProperties}
            >
              {id === 'cue' ? (
                <span className="tray-cue-dot" />
              ) : (
                <span className="tray-ball-num">{id}</span>
              )}
            </span>
          </button>
        )
      })}

      {/* Floating drag ghost when dragging a ball from tray onto the table */}
      {dragging?.moved && (
        <div
          className="tray-drag-ghost"
          style={{
            left: dragging.x,
            top: dragging.y - (dragging.isTouch ? 48 : 0),
          }}
        >
          <span
            className={`tray-ball-icon ${BALL_STYLES[dragging.id].striped ? 'striped' : ''}`}
            style={{ '--ball-color': BALL_STYLES[dragging.id].color } as React.CSSProperties}
          >
            {dragging.id === 'cue' ? (
              <span className="tray-cue-dot" />
            ) : (
              <span className="tray-ball-num">{dragging.id}</span>
            )}
          </span>
        </div>
      )}
    </div>
  )
}
