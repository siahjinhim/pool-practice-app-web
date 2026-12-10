import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ALL_BALL_IDS,
  BALL_STYLES,
  PoolTable,
  resolveBallPosition,
  type BallId,
  type BallPlacement,
  type Layout,
} from '../table'
import {
  computeHomography,
  getCornerTargets,
  mapImagePointToTable,
  type ImagePoint,
  type PhotoViewMode,
} from './homography'

export interface PhotoTracerProps {
  onApplyLayout: (layout: Layout) => void
  onCancel: () => void
}

interface TappedBall {
  id: BallId
  imagePoint: ImagePoint
}

const CORNER_LABELS = ['1. Top-Left', '2. Top-Right', '3. Bottom-Right', '4. Bottom-Left'] as const
const MAGNIFIER_SIZE = 124
const MAGNIFIER_ZOOM = 3.2

export const PhotoTracer: React.FC<PhotoTracerProps> = ({ onApplyLayout, onCancel }) => {
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [imageDims, setImageDims] = useState<{ w: number; h: number } | null>(null)
  const [viewMode, setViewMode] = useState<PhotoViewMode>('side')
  const [quarterTurns, setQuarterTurns] = useState(0)
  const [mirrorX, setMirrorX] = useState(false)

  const [corners, setCorners] = useState<ImagePoint[]>([])
  const [tappedBalls, setTappedBalls] = useState<TappedBall[]>([])
  const [activeBallId, setActiveBallId] = useState<BallId>('cue')

  const [loupe, setLoupe] = useState<{
    u: number
    v: number
    clientX: number
    clientY: number
    active: boolean
  } | null>(null)

  const imgRef = useRef<HTMLImageElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null)

  // Clean up object URL on unmount or photo change
  useEffect(() => {
    return () => {
      if (imageUrl) URL.revokeObjectURL(imageUrl)
    }
  }, [imageUrl])

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (imageUrl) URL.revokeObjectURL(imageUrl)
    const nextUrl = URL.createObjectURL(file)
    setImageUrl(nextUrl)
    setImageDims(null)
    setCorners([])
    setTappedBalls([])
    setActiveBallId('cue')
  }

  const homography = useMemo(() => {
    if (corners.length !== 4) return null
    const src = corners as [ImagePoint, ImagePoint, ImagePoint, ImagePoint]
    const dst = getCornerTargets(viewMode, quarterTurns, mirrorX)
    return computeHomography(src, dst)
  }, [corners, viewMode, quarterTurns, mirrorX])

  const mappedLayout: Layout = useMemo(() => {
    if (!homography) return { balls: [] }
    const balls: BallPlacement[] = []
    for (const tb of tappedBalls) {
      const pt = mapImagePointToTable(homography, tb.imagePoint)
      if (!pt) continue
      const resolved = resolveBallPosition(pt, balls, tb.id)
      if (resolved) {
        balls.push({ id: tb.id, position: resolved })
      }
    }
    return { balls }
  }, [homography, tappedBalls])

  // Draw live zoomed magnifier loupe whenever cursor/finger moves over the photo
  useEffect(() => {
    if (!loupe?.active || !imgRef.current || !loupeCanvasRef.current || !imageDims) return
    const ctx = loupeCanvasRef.current.getContext('2d')
    if (!ctx) return

    ctx.clearRect(0, 0, MAGNIFIER_SIZE, MAGNIFIER_SIZE)
    ctx.fillStyle = '#09110e'
    ctx.fillRect(0, 0, MAGNIFIER_SIZE, MAGNIFIER_SIZE)

    const sampleSpan = MAGNIFIER_SIZE / MAGNIFIER_ZOOM
    const sx = loupe.u - sampleSpan / 2
    const sy = loupe.v - sampleSpan / 2
    ctx.drawImage(
      imgRef.current,
      sx,
      sy,
      sampleSpan,
      sampleSpan,
      0,
      0,
      MAGNIFIER_SIZE,
      MAGNIFIER_SIZE,
    )

    // Precision crosshair
    const mid = MAGNIFIER_SIZE / 2
    ctx.strokeStyle = '#facc15'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(mid - 16, mid)
    ctx.lineTo(mid + 16, mid)
    ctx.moveTo(mid, mid - 16)
    ctx.lineTo(mid, mid + 16)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(mid, mid, 5, 0, Math.PI * 2)
    ctx.stroke()
  }, [loupe, imageDims])

  const clientToImageCoords = (clientX: number, clientY: number): ImagePoint | null => {
    const img = imgRef.current
    if (!img || !imageDims) return null
    const rect = img.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    const u = ((clientX - rect.left) / rect.width) * imageDims.w
    const v = ((clientY - rect.top) / rect.height) * imageDims.h
    if (u < 0 || u > imageDims.w || v < 0 || v > imageDims.h) return null
    return { u, v }
  }

  const placeTapPoint = (pt: ImagePoint) => {
    if (corners.length < 4) {
      setCorners((prev) => [...prev, pt])
      return
    }
    setTappedBalls((prev) => {
      const next = prev.filter((b) => b.id !== activeBallId)
      next.push({ id: activeBallId, imagePoint: pt })
      // Auto-advance activeBallId to the next unplaced ball for fast tracing
      const placedSet = new Set(next.map((b) => b.id))
      const nextFree = ALL_BALL_IDS.find((id) => !placedSet.has(id))
      if (nextFree !== undefined) {
        setActiveBallId(nextFree)
      }
      return next
    })
  }

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const pt = clientToImageCoords(e.clientX, e.clientY)
    if (!pt) return
    e.currentTarget.setPointerCapture(e.pointerId)
    setLoupe({ u: pt.u, v: pt.v, clientX: e.clientX, clientY: e.clientY, active: true })
  }

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pt = clientToImageCoords(e.clientX, e.clientY)
    if (!pt) {
      if (e.buttons === 0) setLoupe(null)
      return
    }
    setLoupe({ u: pt.u, v: pt.v, clientX: e.clientX, clientY: e.clientY, active: true })
  }

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    const pt = clientToImageCoords(e.clientX, e.clientY)
    setLoupe(null)
    if (pt) {
      placeTapPoint(pt)
    }
  }

  const placedBallSet = new Set(tappedBalls.map((b) => b.id))
  const stepText =
    corners.length < 4
      ? `Step 1 of 2: Tap corner pocket ${CORNER_LABELS[corners.length]}`
      : `Step 2 of 2: Tap where the ${activeBallId === 'cue' ? 'cue ball' : `${activeBallId}-ball`} touches the cloth (not the top of the ball)`

  return (
    <section className="photo-tracer" data-testid="photo-tracer" aria-label="Photo tracing">
      <div className="editor-header">
        <div>
          <h2>Trace a Table Photo</h2>
          <p className="muted-text">
            Tracing runs completely on your device. This photo is never uploaded.
          </p>
        </div>
        <div className="toolbar-group">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!homography || mappedLayout.balls.length === 0}
            onClick={() => onApplyLayout(mappedLayout)}
            data-testid="apply-traced-layout-btn"
          >
            Place {mappedLayout.balls.length} balls on table
          </button>
        </div>
      </div>

      {!imageUrl ? (
        <div className="card upload-dropzone">
          <p>Take or choose a photo of a 9 ft pool table (from the side or from the end).</p>
          <label className="btn btn-primary btn-lg file-btn">
            Choose table photo
            <input
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="sr-only"
              data-testid="photo-tracer-file-input"
            />
          </label>
        </div>
      ) : (
        <div className="tracer-grid">
          <div className="card tracer-photo-card">
            <div className="tracer-banner" role="status" data-testid="tracer-step-banner">
              <strong>{stepText}</strong>
            </div>

            {/* Orientation & corner controls */}
            <div className="tracer-controls">
              <div className="toolbar-group">
                <button
                  type="button"
                  className={`btn btn-sm ${viewMode === 'side' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setViewMode('side')}
                  data-testid="tracer-mode-side"
                >
                  Photo from side
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${viewMode === 'end' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setViewMode('end')}
                  data-testid="tracer-mode-end"
                >
                  Photo from end
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setQuarterTurns((q) => (q + 2) % 4)}
                  data-testid="tracer-rotate-btn"
                >
                  Rotate 180°
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setMirrorX((m) => !m)}
                  data-testid="tracer-mirror-btn"
                >
                  Swap sides
                </button>
              </div>

              <div className="toolbar-group">
                {corners.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setCorners((prev) => prev.slice(0, -1))}
                  >
                    Undo corner
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setCorners([])
                    setTappedBalls([])
                  }}
                >
                  Reset taps
                </button>
                <label className="btn btn-ghost btn-sm file-btn">
                  Change photo
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleFileChange}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>

            {/* Interactive photo stage with SVG markers & magnifier (kept above ball picker so photo never jumps) */}
            <div
              ref={stageRef}
              className="tracer-stage"
              onPointerDown={handleStagePointerDown}
              onPointerMove={handleStagePointerMove}
              onPointerUp={handleStagePointerUp}
              onPointerLeave={() => setLoupe(null)}
              data-testid="tracer-stage"
            >
              <img
                ref={imgRef}
                src={imageUrl}
                alt="Pool table photo to trace"
                className="tracer-img"
                draggable={false}
                onLoad={(e) => {
                  const el = e.currentTarget
                  setImageDims({ w: el.naturalWidth, h: el.naturalHeight })
                }}
              />

              {imageDims && (
                <svg
                  className="tracer-overlay-svg"
                  viewBox={`0 0 ${imageDims.w} ${imageDims.h}`}
                  preserveAspectRatio="none"
                >
                  {/* Perspective quad connecting corner pockets */}
                  {corners.length >= 2 && (
                    <polygon
                      points={corners.map((c) => `${c.u},${c.v}`).join(' ')}
                      fill={corners.length === 4 ? 'rgba(56, 189, 248, 0.14)' : 'none'}
                      stroke="#38bdf8"
                      strokeWidth={Math.max(3, imageDims.w * 0.004)}
                    />
                  )}
                  {corners.map((c, idx) => (
                    <g key={`corner-${idx}`}>
                      <circle
                        cx={c.u}
                        cy={c.v}
                        r={Math.max(10, imageDims.w * 0.012)}
                        fill="#0284c7"
                        stroke="#ffffff"
                        strokeWidth={Math.max(2, imageDims.w * 0.003)}
                      />
                      <text
                        x={c.u}
                        y={c.v + Math.max(4, imageDims.w * 0.005)}
                        textAnchor="middle"
                        fontSize={Math.max(12, imageDims.w * 0.014)}
                        fontWeight="800"
                        fill="#ffffff"
                      >
                        {idx + 1}
                      </text>
                    </g>
                  ))}

                  {tappedBalls.map((tb) => (
                    <g key={`tb-${tb.id}`}>
                      <circle
                        cx={tb.imagePoint.u}
                        cy={tb.imagePoint.v}
                        r={Math.max(9, imageDims.w * 0.011)}
                        fill={BALL_STYLES[tb.id].color}
                        stroke="#ffffff"
                        strokeWidth={Math.max(2, imageDims.w * 0.003)}
                      />
                      <text
                        x={tb.imagePoint.u}
                        y={tb.imagePoint.v + Math.max(4, imageDims.w * 0.004)}
                        textAnchor="middle"
                        fontSize={Math.max(10, imageDims.w * 0.011)}
                        fontWeight="800"
                        fill={tb.id === 'cue' || tb.id === 1 || tb.id === 9 ? '#111111' : '#ffffff'}
                      >
                        {tb.id === 'cue' ? 'C' : tb.id}
                      </text>
                    </g>
                  ))}
                </svg>
              )}

              {/* Live magnifier loupe */}
              {loupe?.active && (
                <div
                  className="tracer-loupe"
                  style={{
                    left: loupe.clientX,
                    top: Math.max(80, loupe.clientY - 96),
                  }}
                  aria-hidden="true"
                >
                  <canvas
                    ref={loupeCanvasRef}
                    width={MAGNIFIER_SIZE}
                    height={MAGNIFIER_SIZE}
                  />
                </div>
              )}
            </div>

            {corners.length === 4 && (
              <>
                <p className="alert-info" style={{ marginTop: '0.65rem' }}>
                  Tip: tap where the bottom of each ball touches the cloth, because tapping the top
                  of the ball shifts its position in perspective.
                </p>
                <div className="tracer-ball-picker" role="group" aria-label="Select ball to tap">
                  {ALL_BALL_IDS.map((id) => {
                    const style = BALL_STYLES[id]
                    const isPlaced = placedBallSet.has(id)
                    const isActive = activeBallId === id
                    return (
                      <button
                        key={id}
                        type="button"
                        className={`btn btn-sm ${isActive ? 'btn-primary' : isPlaced ? 'btn-secondary' : 'btn-ghost'}`}
                        onClick={() => setActiveBallId(id)}
                        data-testid={`tracer-pick-${id}`}
                      >
                        {style.label} {isPlaced ? '✓' : ''}
                      </button>
                    )
                  })}
                  {tappedBalls.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setTappedBalls((prev) => prev.slice(0, -1))}
                    >
                      Undo ball
                    </button>
                  )}
                </div>
              </>
            )}
          </div>

          <div className="card tracer-preview-card">
            <h3>Live Mapped Table Preview</h3>
            {!homography ? (
              <p className="muted-text">
                Tap all four corner pockets ({corners.length}/4 done) to correct the photo angle.
              </p>
            ) : (
              <>
                <PoolTable
                  layout={mappedLayout}
                  readOnly
                  ariaLabel="Mapped photo tracing preview"
                />
                <p className="muted-text" style={{ marginTop: '0.5rem' }}>
                  After placing the balls on the virtual table, you can drag any ball to fine-tune
                  its position.
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
