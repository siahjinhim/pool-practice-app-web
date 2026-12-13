import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ALL_BALL_IDS,
  BALL_STYLES,
  HALF_LENGTH,
  HALF_WIDTH,
  PoolTable,
  resolveBallPosition,
  type BallId,
  type BallPlacement,
  type Layout,
} from '../table'
import {
  detectBallsInQuad,
  detectTableCorners,
  extractRgbaFromImageElement,
  type PhotoGameMode,
} from './detect'
import {
  computeHomography,
  getCornerTargets,
  invertHomography,
  mapImagePointToTable,
  projectTablePointToImage,
  type ImagePoint,
  type PhotoViewMode,
} from './homography'

export interface PhotoTracerProps {
  onApplyLayout: (layout: Layout) => void
  onApplyAndSuggest?: (layout: Layout) => void
  onCancel: () => void
}

interface TappedBall {
  id: BallId
  imagePoint: ImagePoint
  autoDetected?: boolean
}

type DragTarget =
  | { kind: 'corner'; index: number; startX: number; startY: number; moved: boolean }
  | { kind: 'ball'; ballId: BallId; startX: number; startY: number; moved: boolean }
  | { kind: 'new-tap'; startX: number; startY: number; moved: boolean }

const CORNER_LABELS = ['1. Top-Left', '2. Top-Right', '3. Bottom-Right', '4. Bottom-Left'] as const
const MAGNIFIER_SIZE = 124
const MAGNIFIER_ZOOM = 3.2

export const PhotoTracer: React.FC<PhotoTracerProps> = ({
  onApplyLayout,
  onApplyAndSuggest,
  onCancel,
}) => {
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [imageDims, setImageDims] = useState<{ w: number; h: number } | null>(null)
  const [viewMode, setViewMode] = useState<PhotoViewMode>('side')
  const [gameMode, setGameMode] = useState<PhotoGameMode>('9ball')
  const [quarterTurns, setQuarterTurns] = useState(0)
  const [mirrorX, setMirrorX] = useState(false)

  const [corners, setCorners] = useState<ImagePoint[]>([])
  const [tappedBalls, setTappedBalls] = useState<TappedBall[]>([])
  const [activeBallId, setActiveBallId] = useState<BallId>('cue')
  const [editingBallId, setEditingBallId] = useState<BallId | null>(null)
  const [detectStatus, setDetectStatus] = useState<{
    kind: 'info' | 'warn' | 'success'
    text: string
  } | null>(null)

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
  const dragRef = useRef<DragTarget | null>(null)
  const autoDetectedUrlRef = useRef<string | null>(null)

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
    setEditingBallId(null)
    setDetectStatus(null)
  }

  const homography = useMemo(() => {
    if (corners.length !== 4) return null
    const src = corners as [ImagePoint, ImagePoint, ImagePoint, ImagePoint]
    const dst = getCornerTargets(viewMode, quarterTurns, mirrorX)
    return computeHomography(src, dst)
  }, [corners, viewMode, quarterTurns, mirrorX])

  const inverseHomography = useMemo(() => {
    if (!homography) return null
    return invertHomography(homography)
  }, [homography])

  // Projected reference markers (side pockets, head string, centre & foot spots) so user can visually verify alignment
  const projectedGuides = useMemo(() => {
    if (!inverseHomography) return null
    const topMid = projectTablePointToImage(inverseHomography, { x: 0, y: HALF_WIDTH })
    const botMid = projectTablePointToImage(inverseHomography, { x: 0, y: -HALF_WIDTH })
    const headTop = projectTablePointToImage(inverseHomography, { x: -HALF_LENGTH / 2, y: HALF_WIDTH })
    const headBot = projectTablePointToImage(inverseHomography, { x: -HALF_LENGTH / 2, y: -HALF_WIDTH })
    const centerSpot = projectTablePointToImage(inverseHomography, { x: 0, y: 0 })
    const footSpot = projectTablePointToImage(inverseHomography, { x: HALF_LENGTH / 2, y: 0 })
    if (!topMid || !botMid || !headTop || !headBot || !centerSpot || !footSpot) return null
    return { topMid, botMid, headTop, headBot, centerSpot, footSpot }
  }, [inverseHomography])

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

  const getHitRadiusInImagePx = (): number => {
    const img = imgRef.current
    if (!img || !imageDims) return 24
    const rect = img.getBoundingClientRect()
    if (rect.width <= 0) return 24
    // 22 screen pixels converted into natural image pixel space
    return (22 / rect.width) * imageDims.w
  }

  const runAutoDetectAll = (imgOverride?: HTMLImageElement, modeOverride?: PhotoGameMode) => {
    const img = imgOverride ?? imgRef.current
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) return
    const activeMode = modeOverride ?? gameMode
    const extracted = extractRgbaFromImageElement(img, 800)
    if (!extracted) {
      setDetectStatus({
        kind: 'warn',
        text: 'Could not read image pixels. Please tap the 4 corner pockets manually.',
      })
      return
    }

    const { rgba, scaleToNatural } = extracted
    const table = detectTableCorners(rgba)
    if (!table) {
      setDetectStatus({
        kind: 'warn',
        text: 'Could not isolate the table cloth automatically. Tap the 4 corner pockets manually, then press Detect balls.',
      })
      return
    }

    const naturalCorners = table.corners.map((c) => ({
      u: c.u * scaleToNatural,
      v: c.v * scaleToNatural,
    })) as [ImagePoint, ImagePoint, ImagePoint, ImagePoint]

    setViewMode(table.suggestedViewMode)
    setQuarterTurns(0)
    setMirrorX(false)
    setCorners(naturalCorners)
    setEditingBallId(null)

    const detectedBalls = detectBallsInQuad(
      rgba,
      table.corners,
      table.suggestedViewMode,
      0,
      false,
      activeMode,
    )
    const nextBalls: TappedBall[] = detectedBalls.map((b) => ({
      id: b.id,
      imagePoint: {
        u: b.imagePoint.u * scaleToNatural,
        v: b.imagePoint.v * scaleToNatural,
      },
      autoDetected: true,
    }))
    setTappedBalls(nextBalls)

    const placedSet = new Set(nextBalls.map((b) => b.id))
    const nextFree = ALL_BALL_IDS.find((id) => !placedSet.has(id))
    if (nextFree !== undefined) setActiveBallId(nextFree)

    setDetectStatus({
      kind: 'success',
      text: `Detected ${table.suggestedViewMode}-view table and ${nextBalls.length} ball${nextBalls.length === 1 ? '' : 's'}! Check the dots (drag to move, tap to swap number), then press Place & Suggest Shot.`,
    })
  }

  const runAutoDetectBallsOnly = (modeOverride?: PhotoGameMode) => {
    const img = imgRef.current
    if (!img || !imageDims || corners.length !== 4) return
    const activeMode = modeOverride ?? gameMode
    const extracted = extractRgbaFromImageElement(img, 800)
    if (!extracted) return

    const { rgba, scaleToNatural } = extracted
    const scaledCorners = corners.map((c) => ({
      u: c.u / scaleToNatural,
      v: c.v / scaleToNatural,
    })) as [ImagePoint, ImagePoint, ImagePoint, ImagePoint]

    const detectedBalls = detectBallsInQuad(
      rgba,
      scaledCorners,
      viewMode,
      quarterTurns,
      mirrorX,
      activeMode,
    )
    const nextBalls: TappedBall[] = detectedBalls.map((b) => ({
      id: b.id,
      imagePoint: {
        u: b.imagePoint.u * scaleToNatural,
        v: b.imagePoint.v * scaleToNatural,
      },
      autoDetected: true,
    }))
    setTappedBalls(nextBalls)
    setEditingBallId(null)

    const placedSet = new Set(nextBalls.map((b) => b.id))
    const nextFree = ALL_BALL_IDS.find((id) => !placedSet.has(id))
    if (nextFree !== undefined) setActiveBallId(nextFree)

    setDetectStatus({
      kind: nextBalls.length > 0 ? 'success' : 'warn',
      text:
        nextBalls.length > 0
          ? `Found ${nextBalls.length} ball${nextBalls.length === 1 ? '' : 's'} inside your 4 corners. Tap any ball dot to fix its number or remove false matches.`
          : 'No balls stood out clearly inside the quad — tap each ball manually where it touches the cloth.',
    })
  }

  const placeTapPoint = (pt: ImagePoint) => {
    if (corners.length < 4) {
      setCorners((prev) => [...prev, pt])
      return
    }
    const next = tappedBalls.filter((b) => b.id !== activeBallId)
    next.push({ id: activeBallId, imagePoint: pt })
    setTappedBalls(next)
    setEditingBallId(null)

    const placedSet = new Set(next.map((b) => b.id))
    const nextFree = ALL_BALL_IDS.find((id) => !placedSet.has(id))
    if (nextFree !== undefined) {
      setActiveBallId(nextFree)
    }
  }

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const pt = clientToImageCoords(e.clientX, e.clientY)
    if (!pt) return
    e.currentTarget.setPointerCapture(e.pointerId)
    setLoupe({ u: pt.u, v: pt.v, clientX: e.clientX, clientY: e.clientY, active: true })

    const hitR = getHitRadiusInImagePx()

    // 1. Check if grabbing an existing corner handle to drag/refine it
    let hitCornerIdx = -1
    let bestCornerD = hitR
    for (let i = 0; i < corners.length; i++) {
      const c = corners[i]!
      const d = Math.hypot(c.u - pt.u, c.v - pt.v)
      if (d < bestCornerD) {
        bestCornerD = d
        hitCornerIdx = i
      }
    }
    if (hitCornerIdx >= 0) {
      dragRef.current = {
        kind: 'corner',
        index: hitCornerIdx,
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
      }
      return
    }

    // 2. If 4 corners are locked, check if grabbing/tapping an existing ball marker
    if (corners.length === 4) {
      let hitBallId: BallId | null = null
      let bestBallD = hitR
      for (const tb of tappedBalls) {
        const d = Math.hypot(tb.imagePoint.u - pt.u, tb.imagePoint.v - pt.v)
        if (d < bestBallD) {
          bestBallD = d
          hitBallId = tb.id
        }
      }
      if (hitBallId !== null) {
        dragRef.current = {
          kind: 'ball',
          ballId: hitBallId,
          startX: e.clientX,
          startY: e.clientY,
          moved: false,
        }
        return
      }
    }

    // 3. Otherwise treat as placing a new corner or new ball
    dragRef.current = {
      kind: 'new-tap',
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
    }
  }

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pt = clientToImageCoords(e.clientX, e.clientY)
    if (!pt) {
      if (e.buttons === 0) setLoupe(null)
      return
    }
    setLoupe({ u: pt.u, v: pt.v, clientX: e.clientX, clientY: e.clientY, active: true })

    const drag = dragRef.current
    if (!drag) return
    const moveDist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY)
    if (moveDist > 5) drag.moved = true

    if (drag.kind === 'corner') {
      setCorners((prev) => prev.map((c, idx) => (idx === drag.index ? pt : c)))
    } else if (drag.kind === 'ball' && drag.moved) {
      setTappedBalls((prev) =>
        prev.map((b) => (b.id === drag.ballId ? { ...b, imagePoint: pt } : b)),
      )
    }
  }

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    const pt = clientToImageCoords(e.clientX, e.clientY)
    const drag = dragRef.current
    dragRef.current = null
    setLoupe(null)

    if (!drag) {
      if (pt) placeTapPoint(pt)
      return
    }

    if (drag.kind === 'corner') {
      return
    }
    if (drag.kind === 'ball') {
      if (!drag.moved) {
        setEditingBallId((prev) => (prev === drag.ballId ? null : drag.ballId))
      }
      return
    }
    if (pt) {
      placeTapPoint(pt)
    }
  }

  const handleReassignBall = (fromId: BallId, toId: BallId) => {
    if (fromId === toId) {
      setEditingBallId(null)
      return
    }
    setTappedBalls((prev) => {
      const hasTarget = prev.some((b) => b.id === toId)
      return prev.map((b) => {
        if (b.id === fromId) return { ...b, id: toId }
        if (hasTarget && b.id === toId) return { ...b, id: fromId }
        return b
      })
    })
    setEditingBallId(null)
  }

  const handleRemoveTappedBall = (id: BallId) => {
    setTappedBalls((prev) => prev.filter((b) => b.id !== id))
    setEditingBallId(null)
    setActiveBallId(id)
  }

  // Sync edits made directly on the right-hand live 2D PoolTable preview back onto the photo
  const handlePreviewTableCommit = (nextLayout: Layout) => {
    if (!inverseHomography) return
    const updated: TappedBall[] = []
    for (const ball of nextLayout.balls) {
      const projected = projectTablePointToImage(inverseHomography, ball.position)
      if (!projected) continue
      const existing = tappedBalls.find((tb) => tb.id === ball.id)
      updated.push({
        id: ball.id,
        imagePoint: projected,
        autoDetected: existing?.autoDetected,
      })
    }
    setTappedBalls(updated)
  }

  const placedBallSet = new Set(tappedBalls.map((b) => b.id))
  const stepText =
    corners.length < 4
      ? `Step 1 of 2: Tap corner pocket ${CORNER_LABELS[corners.length]} (or press Auto-detect)`
      : `Step 2 of 2: Tap cloth contact for ${activeBallId === 'cue' ? 'cue ball' : `${activeBallId}-ball`}, or drag any dot to fine-tune`

  const hasApplyableBalls = Boolean(homography && mappedLayout.balls.length > 0)
  const hasCueBall = mappedLayout.balls.some((b) => b.id === 'cue')
  const hasObjectBalls = mappedLayout.balls.some((b) => b.id !== 'cue')
  const canSuggestShot = Boolean(homography && hasObjectBalls)
  const suggestButtonLabel = hasCueBall ? 'Place & Suggest Shot' : 'Place & Plan Ball in Hand'

  const handleGameModeSwitch = (nextMode: PhotoGameMode) => {
    setGameMode(nextMode)
    if (corners.length === 4 && imageDims) {
      runAutoDetectBallsOnly(nextMode)
    }
  }

  return (
    <section className="photo-tracer" data-testid="photo-tracer" aria-label="Photo tracing">
      <div className="editor-header">
        <div>
          <h2>Trace a Table Photo</h2>
          <p className="muted-text">
            Runs 100% on your device — your pool hall photo is never uploaded.
          </p>
        </div>
        <div className="toolbar-group">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!hasApplyableBalls}
            onClick={() => onApplyLayout(mappedLayout)}
            data-testid="apply-traced-layout-btn"
          >
            Place {mappedLayout.balls.length} balls on table
          </button>
          {onApplyAndSuggest && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canSuggestShot}
              onClick={() => onApplyAndSuggest(mappedLayout)}
              data-testid="apply-and-suggest-btn"
            >
              {suggestButtonLabel}
            </button>
          )}
        </div>
      </div>

      {!imageUrl ? (
        <div className="card upload-dropzone">
          <p className="dropzone-lead">
            Snap a photo of the 9 ft pool table from the side or end so all 4 corner pockets are
            visible.
          </p>
          <div className="dropzone-actions">
            <label className="btn btn-primary btn-lg file-btn" data-testid="photo-tracer-camera-btn">
              Take table photo
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>
            <label className="btn btn-secondary btn-lg file-btn">
              Choose from gallery
              <input
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                className="sr-only"
                data-testid="photo-tracer-file-input"
              />
            </label>
          </div>
          <p className="muted-text" style={{ marginTop: '0.85rem' }}>
            Works with tournament blue, classic green, or grey cloth. Auto-detects the 4 rails and
            balls in a split second, and lets you drag any dot to fine-tune.
          </p>
        </div>
      ) : (
        <div className="tracer-grid">
          <div className="card tracer-photo-card">
            <div className="tracer-banner" role="status" data-testid="tracer-step-banner">
              <strong>{stepText}</strong>
            </div>

            {/* One-tap on-device CV auto-detect bar */}
            <div className="tracer-auto-bar">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!imageDims}
                onClick={() => runAutoDetectAll()}
                data-testid="auto-detect-all-btn"
              >
                Auto-detect table &amp; balls
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={!imageDims || corners.length !== 4}
                onClick={() => runAutoDetectBallsOnly()}
                data-testid="auto-detect-balls-btn"
              >
                Detect balls in frame
              </button>
              <div className="toolbar-group" role="group" aria-label="Game type for ball labels">
                <button
                  type="button"
                  className={`btn btn-sm ${gameMode === '9ball' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => handleGameModeSwitch('9ball')}
                  data-testid="tracer-game-9ball"
                >
                  9-Ball
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${gameMode === '10ball' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => handleGameModeSwitch('10ball')}
                  data-testid="tracer-game-10ball"
                >
                  10-Ball
                </button>
              </div>
              <label className="btn btn-ghost btn-sm file-btn">
                New photo
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleFileChange}
                  className="sr-only"
                />
              </label>
            </div>

            {detectStatus && (
              <div
                className={
                  detectStatus.kind === 'success'
                    ? 'alert-success'
                    : detectStatus.kind === 'warn'
                      ? 'alert-warn'
                      : 'alert-info'
                }
                style={{ marginBottom: '0.65rem' }}
                role="status"
                data-testid="detect-status-msg"
              >
                {detectStatus.text}
              </div>
            )}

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
                    onClick={() => {
                      setCorners((prev) => prev.slice(0, -1))
                      setEditingBallId(null)
                    }}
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
                    setActiveBallId('cue')
                    setEditingBallId(null)
                    setDetectStatus(null)
                  }}
                  data-testid="tracer-reset-taps-btn"
                >
                  Reset taps
                </button>
              </div>
            </div>

            {/* Interactive photo stage with draggable corners, projected verification grid, ball markers & zoom loupe */}
            <div
              ref={stageRef}
              className="tracer-stage"
              onPointerDown={handleStagePointerDown}
              onPointerMove={handleStagePointerMove}
              onPointerUp={handleStagePointerUp}
              onPointerLeave={() => {
                if (!dragRef.current) setLoupe(null)
              }}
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
                  if (imageUrl && autoDetectedUrlRef.current !== imageUrl) {
                    autoDetectedUrlRef.current = imageUrl
                    runAutoDetectAll(el)
                  }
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
                      fill={corners.length === 4 ? 'rgba(56, 189, 248, 0.10)' : 'none'}
                      stroke="#38bdf8"
                      strokeWidth={Math.max(3, imageDims.w * 0.004)}
                    />
                  )}

                  {/* Projected table reference guides (head string, centre line, side pockets, spots) */}
                  {projectedGuides && (
                    <g opacity={0.85} data-testid="tracer-projected-guides">
                      <line
                        x1={projectedGuides.headTop.u}
                        y1={projectedGuides.headTop.v}
                        x2={projectedGuides.headBot.u}
                        y2={projectedGuides.headBot.v}
                        stroke="rgba(255, 255, 255, 0.5)"
                        strokeWidth={Math.max(1.5, imageDims.w * 0.002)}
                        strokeDasharray="8 8"
                      />
                      <line
                        x1={projectedGuides.topMid.u}
                        y1={projectedGuides.topMid.v}
                        x2={projectedGuides.botMid.u}
                        y2={projectedGuides.botMid.v}
                        stroke="rgba(56, 189, 248, 0.45)"
                        strokeWidth={Math.max(1.5, imageDims.w * 0.002)}
                        strokeDasharray="6 6"
                      />
                      {[projectedGuides.topMid, projectedGuides.botMid].map((sp, i) => (
                        <circle
                          key={`side-pocket-guide-${i}`}
                          cx={sp.u}
                          cy={sp.v}
                          r={Math.max(7, imageDims.w * 0.01)}
                          fill="rgba(56, 189, 248, 0.22)"
                          stroke="#38bdf8"
                          strokeWidth={Math.max(2, imageDims.w * 0.0025)}
                        />
                      ))}
                      {[projectedGuides.centerSpot, projectedGuides.footSpot].map((pt, i) => (
                        <circle
                          key={`spot-guide-${i}`}
                          cx={pt.u}
                          cy={pt.v}
                          r={Math.max(3, imageDims.w * 0.004)}
                          fill="#ffffff"
                          opacity={0.7}
                        />
                      ))}
                    </g>
                  )}

                  {/* Draggable corner handles */}
                  {corners.map((c, idx) => (
                    <g key={`corner-${idx}`} data-testid={`tracer-corner-${idx}`}>
                      <circle
                        cx={c.u}
                        cy={c.v}
                        r={Math.max(11, imageDims.w * 0.014)}
                        fill="#0284c7"
                        stroke="#ffffff"
                        strokeWidth={Math.max(2.5, imageDims.w * 0.003)}
                      />
                      <text
                        x={c.u}
                        y={c.v + Math.max(4, imageDims.w * 0.005)}
                        textAnchor="middle"
                        fontSize={Math.max(12, imageDims.w * 0.015)}
                        fontWeight="800"
                        fill="#ffffff"
                      >
                        {idx + 1}
                      </text>
                    </g>
                  ))}

                  {/* Draggable / tappable ball markers */}
                  {tappedBalls.map((tb) => {
                    const isEditing = editingBallId === tb.id
                    return (
                      <g key={`tb-${tb.id}`} data-testid={`tracer-marker-${tb.id}`}>
                        {isEditing && (
                          <circle
                            cx={tb.imagePoint.u}
                            cy={tb.imagePoint.v}
                            r={Math.max(15, imageDims.w * 0.019)}
                            fill="none"
                            stroke="#facc15"
                            strokeWidth={Math.max(3, imageDims.w * 0.004)}
                          />
                        )}
                        <circle
                          cx={tb.imagePoint.u}
                          cy={tb.imagePoint.v}
                          r={Math.max(10, imageDims.w * 0.012)}
                          fill={BALL_STYLES[tb.id].color}
                          stroke={isEditing ? '#facc15' : '#ffffff'}
                          strokeWidth={Math.max(2, imageDims.w * 0.003)}
                        />
                        <text
                          x={tb.imagePoint.u}
                          y={tb.imagePoint.v + Math.max(4, imageDims.w * 0.0045)}
                          textAnchor="middle"
                          fontSize={Math.max(10, imageDims.w * 0.012)}
                          fontWeight="800"
                          fill={
                            tb.id === 'cue' || tb.id === 1 || tb.id === 9 ? '#111111' : '#ffffff'
                          }
                        >
                          {tb.id === 'cue' ? 'C' : tb.id}
                        </text>
                      </g>
                    )
                  })}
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

            {/* Quick inline editor when user taps an existing ball dot (fix number or remove) */}
            {editingBallId !== null && (
              <div className="tracer-edit-ball-bar" data-testid="tracer-edit-ball-bar">
                <div className="tracer-edit-ball-top">
                  <strong>
                    Editing {editingBallId === 'cue' ? 'Cue ball' : `${editingBallId}-ball`} — swap
                    number or remove:
                  </strong>
                  <div className="toolbar-group">
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => handleRemoveTappedBall(editingBallId)}
                      data-testid="tracer-remove-editing-ball-btn"
                    >
                      Remove ball
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setEditingBallId(null)}
                    >
                      Done
                    </button>
                  </div>
                </div>
                <div className="tracer-ball-picker" style={{ marginBottom: 0 }}>
                  {ALL_BALL_IDS.map((id) => (
                    <button
                      key={`reassign-${id}`}
                      type="button"
                      className={`btn btn-sm ${id === editingBallId ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => handleReassignBall(editingBallId, id)}
                      data-testid={`tracer-reassign-${id}`}
                    >
                      {BALL_STYLES[id].label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {corners.length === 4 && (
              <>
                <p className="alert-info" style={{ marginTop: '0.65rem' }}>
                  Tip: drag corners 1–4 until the cyan side-pocket rings match your photo. Tap
                  empty cloth to add the selected ball, drag any dot to move it, or tap an existing
                  dot to fix its number.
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
                        onClick={() => {
                          setActiveBallId(id)
                          setEditingBallId(null)
                        }}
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
                      onClick={() => {
                        setTappedBalls((prev) => prev.slice(0, -1))
                        setEditingBallId(null)
                      }}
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
                Press <strong>Auto-detect table &amp; balls</strong> or tap all four corner pockets
                ({corners.length}/4 done) to correct the photo angle.
              </p>
            ) : (
              <>
                <PoolTable
                  layout={mappedLayout}
                  onCommit={handlePreviewTableCommit}
                  onRemoveBall={handleRemoveTappedBall}
                  ariaLabel="Mapped photo tracing preview"
                />
                <p className="muted-text" style={{ marginTop: '0.5rem' }}>
                  You can also drag balls directly on this preview table to fine-tune their spots
                  before sending them to Shot Helper.
                </p>
                <div className="toolbar-group" style={{ marginTop: '0.75rem' }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={!hasApplyableBalls}
                    onClick={() => onApplyLayout(mappedLayout)}
                  >
                    Place {mappedLayout.balls.length} balls
                  </button>
                  {onApplyAndSuggest && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={!canSuggestShot}
                      onClick={() => onApplyAndSuggest(mappedLayout)}
                      data-testid="preview-apply-and-suggest-btn"
                    >
                      {suggestButtonLabel}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
