import React, { useCallback, useRef, useState } from 'react'
import {
  BALL_RADIUS,
  BALL_STYLES,
  CENTER_SPOT,
  CUSHION_THICKNESS,
  FOOT_SPOT,
  HALF_LENGTH,
  HALF_WIDTH,
  HEAD_SPOT,
  POCKETS,
  RAIL_FRAME_WIDTH,
} from './constants'
import { resolveBallPosition } from './geometry'
import {
  SVG_SCALE,
  SVG_VIEWBOX,
  clientToTablePoint,
  tableToSvg,
} from './svgCoords'
import type { BallId, Layout, Point } from './types'

const TOUCH_LIFT_PX = 56

export interface PoolTableProps {
  layout: Layout
  /** Called continuously during drag for live feedback (does not push undo history) */
  onChangeLive?: (next: Layout) => void
  /** Called when a drag or placement finishes (commits to undo history) */
  onCommit?: (next: Layout) => void
  /** Called when a ball is removed by dragging outside the table */
  onRemoveBall?: (id: BallId) => void
  /** If true, balls cannot be dragged */
  readOnly?: boolean
  /** Highlighted ball id (e.g. lowest object ball or selected ball) */
  selectedBallId?: BallId | null
  onSelectBall?: (id: BallId | null) => void
  /** Optional SVG elements rendered UNDER the balls (paths, landing zones, ghost balls, drill drawings) */
  underlay?: React.ReactNode
  /** Optional SVG elements rendered OVER the balls (annotations, text notes, handles) */
  overlay?: React.ReactNode
  /** Optional click/pointer handlers on the table cloth (used by drill drawing tools) */
  onTablePointerDown?: (point: Point, e: React.PointerEvent<SVGSVGElement>) => void
  onTablePointerMove?: (point: Point, e: React.PointerEvent<SVGSVGElement>) => void
  onTablePointerUp?: (point: Point, e: React.PointerEvent<SVGSVGElement>) => void
  /** Ref forwarded to the underlying SVG for external drag-from-tray or screenshot capture */
  svgRef?: React.RefObject<SVGSVGElement | null>
  /** Optional cursor class when using drawing tools */
  cursorClass?: string
  ariaLabel?: string
}

/** Long-rail diamond x coordinates (1/8th increments along 2.54 m length) */
const LONG_DIAMONDS_X = [-0.9525, -0.635, -0.3175, 0.3175, 0.635, 0.9525]
/** Short-rail diamond y coordinates (1/4th increments along 1.27 m width) */
const SHORT_DIAMONDS_Y = [-0.3175, 0, 0.3175]

export const PoolTable: React.FC<PoolTableProps> = ({
  layout,
  onChangeLive,
  onCommit,
  onRemoveBall,
  readOnly = false,
  selectedBallId = null,
  onSelectBall,
  underlay,
  overlay,
  onTablePointerDown,
  onTablePointerMove,
  onTablePointerUp,
  svgRef: externalRef,
  cursorClass,
  ariaLabel = '9-foot pool table',
}) => {
  const internalRef = useRef<SVGSVGElement | null>(null)
  const svgRef = externalRef ?? internalRef

  const [dragState, setDragState] = useState<{
    ballId: BallId
    pointerId: number
    isTouch: boolean
    fingerPoint: Point
    ballPoint: Point
    willRemove: boolean
  } | null>(null)

  const latestLayoutRef = useRef<Layout>(layout)
  latestLayoutRef.current = layout

  const dragStartLayoutRef = useRef<Layout | null>(null)

  const handleBallPointerDown = useCallback(
    (ballId: BallId, e: React.PointerEvent<SVGGElement>) => {
      if (readOnly) {
        onSelectBall?.(ballId)
        return
      }
      e.stopPropagation()
      const svg = svgRef.current
      if (!svg) return
      const isTouch = e.pointerType === 'touch'
      const fingerPt = clientToTablePoint(svg, e.clientX, e.clientY, 0)
      const liftedPt = clientToTablePoint(svg, e.clientX, e.clientY, isTouch ? TOUCH_LIFT_PX : 0)
      if (!fingerPt || !liftedPt) return

      e.currentTarget.setPointerCapture(e.pointerId)
      onSelectBall?.(ballId)
      dragStartLayoutRef.current = latestLayoutRef.current

      const existing = latestLayoutRef.current.balls.find((b) => b.id === ballId)
      const startPos = existing?.position ?? liftedPt

      setDragState({
        ballId,
        pointerId: e.pointerId,
        isTouch,
        fingerPoint: fingerPt,
        ballPoint: startPos,
        willRemove: false,
      })
    },
    [readOnly, svgRef, onSelectBall],
  )

  const handleBallPointerMove = useCallback(
    (e: React.PointerEvent<SVGGElement>) => {
      if (!dragState || e.pointerId !== dragState.pointerId) return
      e.stopPropagation()
      const svg = svgRef.current
      if (!svg) return
      const fingerPt = clientToTablePoint(svg, e.clientX, e.clientY, 0)
      const liftedPt = clientToTablePoint(
        svg,
        e.clientX,
        e.clientY,
        dragState.isTouch ? TOUCH_LIFT_PX : 0,
      )
      if (!fingerPt || !liftedPt) return

      // Check if dragged clearly outside the wooden rail frame to remove
      const removeMarginX = HALF_LENGTH + RAIL_FRAME_WIDTH + 0.04
      const removeMarginY = HALF_WIDTH + RAIL_FRAME_WIDTH + 0.04
      const outside =
        Math.abs(fingerPt.x) > removeMarginX || Math.abs(fingerPt.y) > removeMarginY

      if (outside && onRemoveBall) {
        setDragState((prev) =>
          prev ? { ...prev, fingerPoint: fingerPt, willRemove: true } : null,
        )
        return
      }

      const currentBalls = latestLayoutRef.current.balls
      const resolved = resolveBallPosition(
        liftedPt,
        currentBalls,
        dragState.ballId,
        dragState.ballPoint,
      )
      if (!resolved) return

      const nextLayout: Layout = {
        balls: currentBalls.map((b) =>
          b.id === dragState.ballId ? { ...b, position: resolved } : b,
        ),
      }
      latestLayoutRef.current = nextLayout
      onChangeLive?.(nextLayout)
      setDragState((prev) =>
        prev
          ? { ...prev, fingerPoint: fingerPt, ballPoint: resolved, willRemove: false }
          : null,
      )
    },
    [dragState, svgRef, onChangeLive, onRemoveBall],
  )

  const handleBallPointerUp = useCallback(
    (e: React.PointerEvent<SVGGElement>) => {
      if (!dragState || e.pointerId !== dragState.pointerId) return
      e.stopPropagation()
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {
        // Ignore if capture already released
      }

      if (dragState.willRemove && onRemoveBall) {
        onRemoveBall(dragState.ballId)
      } else {
        onCommit?.(latestLayoutRef.current)
      }
      dragStartLayoutRef.current = null
      setDragState(null)
    },
    [dragState, onCommit, onRemoveBall],
  )

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current
    if (!svg) return
    if (onTablePointerDown) {
      const pt = clientToTablePoint(svg, e.clientX, e.clientY, 0)
      if (pt) onTablePointerDown(pt, e)
    } else {
      onSelectBall?.(null)
    }
  }

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!onTablePointerMove) return
    const svg = svgRef.current
    if (!svg) return
    const pt = clientToTablePoint(svg, e.clientX, e.clientY, 0)
    if (pt) onTablePointerMove(pt, e)
  }

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!onTablePointerUp) return
    const svg = svgRef.current
    if (!svg) return
    const pt = clientToTablePoint(svg, e.clientX, e.clientY, 0)
    if (pt) onTablePointerUp(pt, e)
  }

  const playX = -HALF_LENGTH * SVG_SCALE
  const playY = -HALF_WIDTH * SVG_SCALE
  const playW = HALF_LENGTH * 2 * SVG_SCALE
  const playH = HALF_WIDTH * 2 * SVG_SCALE

  const cushionPad = CUSHION_THICKNESS * SVG_SCALE
  const railPad = RAIL_FRAME_WIDTH * SVG_SCALE
  const ballR = BALL_RADIUS * SVG_SCALE

  const headSvg = tableToSvg(HEAD_SPOT)
  const centerSvg = tableToSvg(CENTER_SPOT)
  const footSvg = tableToSvg(FOOT_SPOT)
  const diamondOffsetLong = (HALF_WIDTH + CUSHION_THICKNESS + (RAIL_FRAME_WIDTH - CUSHION_THICKNESS) * 0.5) * SVG_SCALE
  const diamondOffsetShort = (HALF_LENGTH + CUSHION_THICKNESS + (RAIL_FRAME_WIDTH - CUSHION_THICKNESS) * 0.5) * SVG_SCALE

  return (
    <div className="pool-table-container">
      <svg
        ref={svgRef}
        viewBox={SVG_VIEWBOX}
        className={`pool-table-svg ${cursorClass ?? ''}`}
        role="application"
        aria-label={ariaLabel}
        data-testid="pool-table-svg"
        onPointerDown={handleSvgPointerDown}
        onPointerMove={handleSvgPointerMove}
        onPointerUp={handleSvgPointerUp}
      >
        <defs>
          <radialGradient id="clothGrad" cx="50%" cy="50%" r="65%">
            <stop offset="0%" stopColor="#1b7454" />
            <stop offset="70%" stopColor="#145c43" />
            <stop offset="100%" stopColor="#0e4532" />
          </radialGradient>
          <linearGradient id="woodRailGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#5d3a24" />
            <stop offset="50%" stopColor="#432818" />
            <stop offset="100%" stopColor="#2e1a0f" />
          </linearGradient>
          <filter id="ballShadow" x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="4" dy="6" stdDeviation="5" floodColor="#000000" floodOpacity="0.45" />
          </filter>
          {/* Clip paths for striped balls 9 and 10 */}
          {layout.balls.map((b) => {
            const style = BALL_STYLES[b.id]
            if (!style.striped) return null
            const pos = tableToSvg(b.position)
            return (
              <clipPath key={`clip-${b.id}`} id={`ball-clip-${b.id}`}>
                <circle cx={pos.x} cy={pos.y} r={ballR} />
              </clipPath>
            )
          })}
        </defs>

        {/* Outer wooden rail frame */}
        <rect
          x={playX - railPad}
          y={playY - railPad}
          width={playW + railPad * 2}
          height={playH + railPad * 2}
          rx={56}
          ry={56}
          fill="url(#woodRailGrad)"
          stroke="#1a0f08"
          strokeWidth={8}
        />

        {/* Inner cushion rubber rails */}
        <rect
          x={playX - cushionPad}
          y={playY - cushionPad}
          width={playW + cushionPad * 2}
          height={playH + cushionPad * 2}
          rx={18}
          ry={18}
          fill="#0d3d2c"
          stroke="#08281d"
          strokeWidth={4}
        />

        {/* Playing surface (exact 2.54 m x 1.27 m between cushion noses) */}
        <rect
          x={playX}
          y={playY}
          width={playW}
          height={playH}
          fill="url(#clothGrad)"
          stroke="#0a3325"
          strokeWidth={3}
          data-testid="playing-surface"
        />

        {/* Head string (baulk/kitchen line) */}
        <line
          x1={headSvg.x}
          y1={playY}
          x2={headSvg.x}
          y2={playY + playH}
          stroke="rgba(255, 255, 255, 0.14)"
          strokeWidth={3}
          strokeDasharray="14 10"
        />

        {/* Head, centre, and foot spots */}
        {[headSvg, centerSvg, footSvg].map((spot, idx) => (
          <circle
            key={idx}
            cx={spot.x}
            cy={spot.y}
            r={idx === 1 ? 6 : 8}
            fill="rgba(255, 255, 255, 0.35)"
          />
        ))}

        {/* Rail diamonds */}
        {LONG_DIAMONDS_X.map((x) => (
          <React.Fragment key={`ld-${x}`}>
            <polygon
              points={`${x * SVG_SCALE},${-diamondOffsetLong - 10} ${x * SVG_SCALE + 10},${-diamondOffsetLong} ${x * SVG_SCALE},${-diamondOffsetLong + 10} ${x * SVG_SCALE - 10},${-diamondOffsetLong}`}
              fill="#e2d4b7"
              opacity={0.85}
            />
            <polygon
              points={`${x * SVG_SCALE},${diamondOffsetLong - 10} ${x * SVG_SCALE + 10},${diamondOffsetLong} ${x * SVG_SCALE},${diamondOffsetLong + 10} ${x * SVG_SCALE - 10},${diamondOffsetLong}`}
              fill="#e2d4b7"
              opacity={0.85}
            />
          </React.Fragment>
        ))}
        {SHORT_DIAMONDS_Y.map((y) => (
          <React.Fragment key={`sd-${y}`}>
            <polygon
              points={`${-diamondOffsetShort - 10},${-y * SVG_SCALE} ${-diamondOffsetShort},${-y * SVG_SCALE - 10} ${-diamondOffsetShort + 10},${-y * SVG_SCALE} ${-diamondOffsetShort},${-y * SVG_SCALE + 10}`}
              fill="#e2d4b7"
              opacity={0.85}
            />
            <polygon
              points={`${diamondOffsetShort - 10},${-y * SVG_SCALE} ${diamondOffsetShort},${-y * SVG_SCALE - 10} ${diamondOffsetShort + 10},${-y * SVG_SCALE} ${diamondOffsetShort},${-y * SVG_SCALE + 10}`}
              fill="#e2d4b7"
              opacity={0.85}
            />
          </React.Fragment>
        ))}

        {/* Six pockets */}
        {POCKETS.map((pocket) => {
          const pos = tableToSvg(pocket.center)
          const r = pocket.radius * SVG_SCALE
          return (
            <g key={pocket.id} data-pocket={pocket.id}>
              <circle cx={pos.x} cy={pos.y} r={r + 10} fill="#1f140d" />
              <circle cx={pos.x} cy={pos.y} r={r} fill="#060908" stroke="#3c2a1e" strokeWidth={4} />
            </g>
          )
        })}

        {/* Feature-specific underlay (shot paths, ghost ball, landing zone, drill lines/zones) */}
        {underlay}

        {/* Touch drag finger indicator (so ball stays visible above finger on phone) */}
        {dragState?.isTouch && !dragState.willRemove && (() => {
          const fingerSvg = tableToSvg(dragState.fingerPoint)
          const ballSvg = tableToSvg(dragState.ballPoint)
          return (
            <g className="touch-drag-guide" pointerEvents="none">
              <line
                x1={fingerSvg.x}
                y1={fingerSvg.y}
                x2={ballSvg.x}
                y2={ballSvg.y}
                stroke="rgba(255,255,255,0.65)"
                strokeWidth={4}
                strokeDasharray="10 8"
              />
              <circle
                cx={fingerSvg.x}
                cy={fingerSvg.y}
                r={26}
                fill="rgba(255,255,255,0.14)"
                stroke="rgba(255,255,255,0.6)"
                strokeWidth={3}
              />
            </g>
          )
        })()}

        {/* Balls */}
        {layout.balls.map((ball) => {
          const style = BALL_STYLES[ball.id]
          const pos = tableToSvg(ball.position)
          const isDragging = dragState?.ballId === ball.id
          const isSelected = selectedBallId === ball.id
          const willRemove = isDragging && dragState?.willRemove

          return (
            <g
              key={ball.id}
              data-testid={`ball-${ball.id}`}
              data-ball-id={ball.id}
              className={`pool-ball ${readOnly ? '' : 'draggable'} ${isDragging ? 'dragging' : ''}`}
              opacity={willRemove ? 0.38 : 1}
              onPointerDown={(e) => handleBallPointerDown(ball.id, e)}
              onPointerMove={handleBallPointerMove}
              onPointerUp={handleBallPointerUp}
              onPointerCancel={handleBallPointerUp}
            >
              {/* Generous invisible hit area for touch ergonomics */}
              {!readOnly && (
                <circle cx={pos.x} cy={pos.y} r={ballR * 1.45} fill="transparent" />
              )}

              {/* Selection / active ring */}
              {(isSelected || isDragging) && (
                <circle
                  cx={pos.x}
                  cy={pos.y}
                  r={ballR + 10}
                  fill="none"
                  stroke={willRemove ? '#ef4444' : '#facc15'}
                  strokeWidth={5}
                  strokeDasharray={willRemove ? '10 6' : undefined}
                />
              )}

              {/* Ball body */}
              <circle
                cx={pos.x}
                cy={pos.y}
                r={ballR}
                fill={style.striped ? '#f7f5ee' : style.color}
                stroke={ball.id === 8 ? '#64748b' : '#111827'}
                strokeWidth={3}
                filter="url(#ballShadow)"
              />

              {/* Stripe band for balls 9 and 10 */}
              {style.striped && (
                <rect
                  x={pos.x - ballR}
                  y={pos.y - ballR * 0.56}
                  width={ballR * 2}
                  height={ballR * 1.12}
                  fill={style.color}
                  clipPath={`url(#ball-clip-${ball.id})`}
                />
              )}

              {/* Specular highlight */}
              <circle
                cx={pos.x - ballR * 0.3}
                cy={pos.y - ballR * 0.3}
                r={ballR * 0.24}
                fill="rgba(255, 255, 255, 0.34)"
                pointerEvents="none"
              />

              {/* Number disc and numeral for object balls */}
              {ball.id !== 'cue' ? (
                <>
                  <circle cx={pos.x} cy={pos.y} r={ballR * 0.48} fill="#ffffff" />
                  <text
                    x={pos.x}
                    y={pos.y + ballR * 0.2}
                    textAnchor="middle"
                    fontSize={ball.id === 10 ? ballR * 0.54 : ballR * 0.64}
                    fontWeight="800"
                    fill="#111111"
                    fontFamily="system-ui, -apple-system, sans-serif"
                    pointerEvents="none"
                  >
                    {ball.id}
                  </text>
                </>
              ) : (
                /* Subtle red training dot on cue ball */
                <circle cx={pos.x} cy={pos.y} r={ballR * 0.14} fill="#dc2626" opacity={0.7} />
              )}
            </g>
          )
        })}

        {/* Feature-specific overlay (notes, interactive handles) */}
        {overlay}
      </svg>
    </div>
  )
}
