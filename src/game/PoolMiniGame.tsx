import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BALL_RADIUS,
  BALL_STYLES,
  HALF_LENGTH,
  HALF_WIDTH,
  HEAD_SPOT,
  POCKETS,
  PoolTable,
  SVG_SCALE,
  SpinPowerDisplay,
  getCueBall,
  getSortedObjectBalls,
  resolveBallPosition,
  tableToSvg,
  type CueStrike,
  type Layout,
  type ObjectBallId,
  type Point,
} from '../table'
import { CLOTH_SPEED_PRESETS, simulate, type ClothSpeed, type SimulationFrame } from '../physics'
import { sampleFrameLayout } from '../recommender/playback'
import { computeMiniclipAimGuide } from './aimGuide'
import {
  GAME_CLOTH_FRICTION,
  POCKET_LABELS,
  ballGroupOf,
  createInitialGameState,
  evaluateGameShot,
  gamePowerToSpeedMs,
  getLegalTargetBallIds,
  type CallPocketSelection,
  type GameMode,
  type GameState,
} from './rules'

function defaultAimForState(state: GameState): number {
  const cue = getCueBall(state.layout)
  if (!cue) return 0
  if (state.isBreakShot) return 0 // straight toward the foot-spot rack!
  const legalIds = getLegalTargetBallIds(state)
  const target = state.layout.balls.find(
    (b) => b.id !== 'cue' && legalIds.includes(b.id),
  )
  if (!target) return 0
  return Math.atan2(target.position.y - cue.position.y, target.position.x - cue.position.x)
}

export const PoolMiniGame: React.FC = () => {
  const [game, setGame] = useState<GameState>(() => createInitialGameState('8-ball'))
  const [clothSpeed, setClothSpeed] = useState<ClothSpeed>('medium')
  const [animSpeed, setAnimSpeed] = useState<1 | 2>(1)

  const [aimAngle, setAimAngle] = useState<number>(0)
  const [fineAimDeg, setFineAimDeg] = useState<number>(0)
  const [strike, setStrike] = useState<CueStrike>({ tipsRight: 0, tipsHigh: 0, power: 9 })
  const [calledPocket, setCalledPocket] = useState<CallPocketSelection | null>(null)
  const [isAimDragging, setIsAimDragging] = useState(false)

  // Live animation state while balls are rolling after a shot
  const [animLayout, setAnimLayout] = useState<Layout | null>(null)
  const [cueStrikeOffset, setCueStrikeOffset] = useState<number | null>(null)

  const tableSvgRef = useRef<SVGSVGElement | null>(null)
  const rafRef = useRef<number | null>(null)
  const animSpeedRef = useRef<1 | 2>(animSpeed)
  animSpeedRef.current = animSpeed
  const isAnimating = animLayout !== null

  const stopAnimation = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    setAnimLayout(null)
    setCueStrikeOffset(null)
  }, [])

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current)
      }
    }
  }, [])

  const startNewGame = (nextMode: GameMode) => {
    stopAnimation()
    const fresh = createInitialGameState(nextMode)
    setGame(fresh)
    setAimAngle(0)
    setFineAimDeg(0)
    setCalledPocket(null)
    setStrike({ tipsRight: 0, tipsHigh: 0, power: 9 }) // explosive break power default!
  }

  const cueBall = getCueBall(game.layout)
  const legalTargets = useMemo(() => getLegalTargetBallIds(game), [game])
  const effectiveAimAngle = aimAngle + (fineAimDeg * Math.PI) / 180
  const needsPocketCall = game.mode === '10-ball' && !game.isBreakShot && game.winner === null
  const canShoot =
    !isAnimating && game.winner === null && Boolean(cueBall) && (!needsPocketCall || calledPocket !== null)
  const clothFriction = GAME_CLOTH_FRICTION[clothSpeed]
  const shotSpeedMs = gamePowerToSpeedMs(strike.power, game.isBreakShot)

  const aimGuide = useMemo(() => {
    if (!cueBall || isAnimating || game.winner !== null) return null
    return computeMiniclipAimGuide(cueBall.position, effectiveAimAngle, game.layout.balls, legalTargets, {
      strike,
      speedMsOverride: shotSpeedMs,
      rollingMuOverride: clothFriction.rollingMu,
      slidingMuSOverride: clothFriction.slidingMuS,
    })
  }, [
    clothFriction.rollingMu,
    clothFriction.slidingMuS,
    cueBall,
    effectiveAimAngle,
    game.layout.balls,
    game.winner,
    isAnimating,
    legalTargets,
    shotSpeedMs,
    strike,
  ])

  const aimTowardPoint = (pt: Point) => {
    if (!cueBall || isAnimating || game.winner !== null) return
    if (Math.hypot(pt.x - cueBall.position.x, pt.y - cueBall.position.y) < 0.025) return
    setAimAngle(Math.atan2(pt.y - cueBall.position.y, pt.x - cueBall.position.x))
    setFineAimDeg(0)
  }

  // Handle Ball-in-Hand cue ball dragging cleanly (only allow moving cue ball; enforce kitchen on break)
  const handleBallInHandMove = (nextLayout: Layout) => {
    if (!game.ballInHand || isAnimating) return
    const movedCue = getCueBall(nextLayout)
    if (!movedCue) return
    const targetPos: Point = game.kitchenOnly
      ? { x: Math.min(HEAD_SPOT.x, movedCue.position.x), y: movedCue.position.y }
      : movedCue.position
    const others = game.layout.balls.filter((b) => b.id !== 'cue')
    const resolved = resolveBallPosition(targetPos, others, 'cue', cueBall?.position)
    if (!resolved) return
    setGame((prev) => ({
      ...prev,
      layout: { balls: [{ id: 'cue', position: resolved }, ...others] },
    }))
  }

  // Execute shot with full physics & smooth 60fps cue-strike + rolling animation
  const handleShoot = useCallback(() => {
    if (!canShoot || !cueBall) return

    const sim = simulate(game.layout, strike, effectiveAimAngle, {
      recordPaths: false,
      recordFrames: true,
      frameIntervalMs: 16,
      maxTimeSeconds: 16,
      clothSpeed,
      speedMsOverride: shotSpeedMs,
      rollingMuOverride: clothFriction.rollingMu,
      slidingMuSOverride: clothFriction.slidingMuS,
    })

    const frames: SimulationFrame[] = sim.frames ?? []
    const durationMs = Math.max(250, sim.durationMs ?? 800)
    const nextGame = evaluateGameShot(game, sim, needsPocketCall ? calledPocket : null)

    // Brief 90 ms forward cue-stick strike animation followed by physics ball playback
    const strikeAnimMs = 90
    const startPullback = 18 + (strike.power - 1) * 18
    let elapsedMs = 0
    let lastTs: number | null = null

    setCueStrikeOffset(startPullback)
    setAnimLayout(game.layout)

    const tick = (now: number) => {
      const dt = lastTs === null ? 0 : Math.min(80, Math.max(0, now - lastTs))
      lastTs = now
      elapsedMs += dt * animSpeedRef.current

      if (elapsedMs < strikeAnimMs) {
        const t = elapsedMs / strikeAnimMs
        setCueStrikeOffset(startPullback * (1 - t))
        rafRef.current = requestAnimationFrame(tick)
        return
      }

      setCueStrikeOffset(null)
      const ballTimeMs = elapsedMs - strikeAnimMs
      if (ballTimeMs >= durationMs) {
        rafRef.current = null
        setAnimLayout(null)
        setGame(nextGame)
        setAimAngle(defaultAimForState(nextGame))
        setFineAimDeg(0)
        setCalledPocket(null)
        // Reset spin back to centre and comfortable medium power after break
        setStrike((prev) => ({
          tipsRight: 0,
          tipsHigh: 0,
          power: game.isBreakShot ? 5 : prev.power,
        }))
        return
      }

      setAnimLayout(sampleFrameLayout(frames, ballTimeMs))
      rafRef.current = requestAnimationFrame(tick)
    }

    rafRef.current = requestAnimationFrame(tick)
  }, [
    calledPocket,
    canShoot,
    clothFriction.rollingMu,
    clothFriction.slidingMuS,
    clothSpeed,
    cueBall,
    effectiveAimAngle,
    game,
    needsPocketCall,
    shotSpeedMs,
    strike,
  ])

  // Spacebar shortcut to shoot when not focused in a form field
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.tagName === 'BUTTON')
      ) {
        return
      }
      if (e.code === 'Space' && canShoot) {
        e.preventDefault()
        handleShoot()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [canShoot, handleShoot])

  // Remaining balls helper for scoreboard pills
  const remainingObjects = useMemo(
    () => getSortedObjectBalls(game.layout).map((b) => b.id),
    [game.layout],
  )
  const p1Balls: ObjectBallId[] = useMemo(() => {
    if (game.mode !== '8-ball') return remainingObjects
    const g = game.groups[1]
    if (!g) return []
    const own = remainingObjects.filter((id) => ballGroupOf(id) === g)
    return own.length > 0 ? own : remainingObjects.includes(8) ? [8] : []
  }, [game.groups, game.mode, remainingObjects])

  const p2Balls: ObjectBallId[] = useMemo(() => {
    if (game.mode !== '8-ball') return remainingObjects
    const g = game.groups[2]
    if (!g) return []
    const own = remainingObjects.filter((id) => ballGroupOf(id) === g)
    return own.length > 0 ? own : remainingObjects.includes(8) ? [8] : []
  }, [game.groups, game.mode, remainingObjects])

  const displayedLayout = animLayout ?? game.layout
  const ballR = BALL_RADIUS * SVG_SCALE

  // Build SVG overlay: Miniclip aiming guideline + wooden pool cue stick + Ball-in-Hand highlight
  const renderCueAndGuideOverlay = () => {
    if (!cueBall || game.winner !== null) return null

    const cueSvg = tableToSvg(cueBall.position)
    const pullbackPx =
      cueStrikeOffset !== null ? cueStrikeOffset : 18 + (strike.power - 1) * 18

    // Cue stick extends opposite to aimAngle (+y is up in table metres -> -y in SVG!)
    const svgAngleDeg = (-effectiveAimAngle * 180) / Math.PI
    const cueLengthPx = 880
    const showCue = !isAnimating || cueStrikeOffset !== null

    return (
      <g pointerEvents="none" data-testid="miniclip-overlay">
        {/* Kitchen break zone tint when placing cue ball on opening break */}
        {game.ballInHand && game.kitchenOnly && !isAnimating && (() => {
          const leftX = -HALF_LENGTH * SVG_SCALE
          const headX = HEAD_SPOT.x * SVG_SCALE
          const topY = -HALF_WIDTH * SVG_SCALE
          const height = HALF_WIDTH * 2 * SVG_SCALE
          return (
            <rect
              x={leftX}
              y={topY}
              width={headX - leftX}
              height={height}
              fill="rgba(74, 222, 128, 0.08)"
              stroke="rgba(74, 222, 128, 0.35)"
              strokeWidth={4}
              strokeDasharray="14 10"
            />
          )
        })()}

        {/* Ball-in-hand cue ball ring */}
        {game.ballInHand && !isAnimating && (
          <g data-testid="game-bih-ring">
            <circle
              cx={cueSvg.x}
              cy={cueSvg.y}
              r={ballR + 18}
              fill="rgba(74, 222, 128, 0.16)"
              stroke="#4ade80"
              strokeWidth={5}
              strokeDasharray="12 8"
            />
          </g>
        )}

        {/* Highlight single required target ball (lowest ball in 9/10-ball, or the 8-ball when on the 8) */}
        {!isAnimating && !game.isBreakShot && legalTargets.length === 1 && (() => {
          const targetBall = game.layout.balls.find((b) => b.id === legalTargets[0])
          if (!targetBall) return null
          const tSvg = tableToSvg(targetBall.position)
          return (
            <circle
              cx={tSvg.x}
              cy={tSvg.y}
              r={ballR + 14}
              fill="none"
              stroke="#facc15"
              strokeWidth={4}
              strokeDasharray="10 8"
              opacity={0.78}
            />
          )
        })()}

        {/* Interactive 10-Ball Call Pocket target rings right on the 6 table pockets */}
        {needsPocketCall && !isAnimating && (
          <g data-testid="table-call-pocket-rings">
            {POCKETS.map((p) => {
              const pSvg = tableToSvg(p.center)
              const isSelected = calledPocket === p.id
              const ringR = p.radius * SVG_SCALE + (isSelected ? 18 : 10)
              return (
                <g
                  key={p.id}
                  pointerEvents="auto"
                  style={{ cursor: 'pointer' }}
                  onPointerDown={(e) => {
                    e.stopPropagation()
                    setCalledPocket(p.id)
                  }}
                  onClick={(e) => {
                    e.stopPropagation()
                    setCalledPocket(p.id)
                  }}
                  data-testid={`table-pocket-call-${p.id}`}
                >
                  <circle
                    cx={pSvg.x}
                    cy={pSvg.y}
                    r={ringR + 18}
                    fill="transparent"
                  />
                  <circle
                    cx={pSvg.x}
                    cy={pSvg.y}
                    r={ringR}
                    fill={isSelected ? 'rgba(250, 204, 21, 0.28)' : 'rgba(255, 255, 255, 0.06)'}
                    stroke={isSelected ? '#facc15' : 'rgba(250, 204, 21, 0.55)'}
                    strokeWidth={isSelected ? 9 : 4}
                    strokeDasharray={isSelected ? undefined : '12 10'}
                  />
                  {isSelected && (
                    <text
                      x={pSvg.x}
                      y={p.center.y > 0 ? pSvg.y + ringR + 36 : pSvg.y - ringR - 14}
                      textAnchor="middle"
                      fontSize={28}
                      fontWeight="900"
                      fill="#fef08a"
                      stroke="#090d0b"
                      strokeWidth={6}
                      paintOrder="stroke"
                    >
                      CALLED
                    </text>
                  )}
                </g>
              )
            })}
          </g>
        )}

        {/* Miniclip live aim guideline */}
        {aimGuide && !isAnimating && (() => {
          const impactSvg = tableToSvg(aimGuide.impactPoint)
          const objEndSvg = aimGuide.objectRayEnd ? tableToSvg(aimGuide.objectRayEnd) : null
          const deflectSvg = aimGuide.cueDeflectEnd ? tableToSvg(aimGuide.cueDeflectEnd) : null
          const bounceSvg = aimGuide.railBounceEnd ? tableToSvg(aimGuide.railBounceEnd) : null
          const guideColor = aimGuide.isLegalHit ? '#ffffff' : '#f87171'

          return (
            <g data-testid="miniclip-aim-guide">
              {/* Primary aim ray from cue ball to contact */}
              <line
                x1={cueSvg.x}
                y1={cueSvg.y}
                x2={impactSvg.x}
                y2={impactSvg.y}
                stroke={guideColor}
                strokeWidth={5}
                strokeDasharray="14 10"
                opacity={0.9}
              />

              {/* Object ball target path ray */}
              {objEndSvg && aimGuide.hitBallId !== null && (() => {
                const hitBall = game.layout.balls.find((b) => b.id === aimGuide.hitBallId)
                if (!hitBall) return null
                const hitSvg = tableToSvg(hitBall.position)
                return (
                  <line
                    x1={hitSvg.x}
                    y1={hitSvg.y}
                    x2={objEndSvg.x}
                    y2={objEndSvg.y}
                    stroke={aimGuide.isLegalHit ? '#facc15' : '#f87171'}
                    strokeWidth={7}
                    strokeLinecap="round"
                    opacity={0.92}
                  />
                )
              })()}

              {/* Cue ball tangent deflection ray */}
              {deflectSvg && (
                <line
                  x1={impactSvg.x}
                  y1={impactSvg.y}
                  x2={deflectSvg.x}
                  y2={deflectSvg.y}
                  stroke="#7dd3fc"
                  strokeWidth={4}
                  strokeDasharray="8 8"
                  strokeLinecap="round"
                  opacity={0.8}
                />
              )}

              {/* Rail bounce preview ray (for kicks) */}
              {bounceSvg && (
                <line
                  x1={impactSvg.x}
                  y1={impactSvg.y}
                  x2={bounceSvg.x}
                  y2={bounceSvg.y}
                  stroke="#cbd5e1"
                  strokeWidth={4}
                  strokeDasharray="10 10"
                  opacity={0.7}
                />
              )}

              {/* Ghost ball circle at impact */}
              <circle
                cx={impactSvg.x}
                cy={impactSvg.y}
                r={ballR}
                fill={aimGuide.isLegalHit ? 'rgba(255,255,255,0.14)' : 'rgba(239,68,68,0.22)'}
                stroke={guideColor}
                strokeWidth={4}
              />
              {!aimGuide.isLegalHit && (
                <text
                  x={impactSvg.x}
                  y={impactSvg.y + 12}
                  textAnchor="middle"
                  fontSize={34}
                  fontWeight="900"
                  fill="#fecaca"
                >
                  ✕
                </text>
              )}
            </g>
          )
        })()}

        {/* Wooden pool cue stick (pulls back smoothly with power!) */}
        {showCue && (
          <g
            transform={`translate(${cueSvg.x}, ${cueSvg.y}) rotate(${svgAngleDeg})`}
            data-testid="miniclip-cue-stick"
          >
            {/* Cue shadow */}
            <line
              x1={-(ballR + pullbackPx)}
              y1={6}
              x2={-(ballR + pullbackPx + cueLengthPx)}
              y2={6}
              stroke="rgba(0,0,0,0.4)"
              strokeWidth={18}
              strokeLinecap="round"
            />
            {/* Main maple shaft */}
            <line
              x1={-(ballR + pullbackPx + 14)}
              y1={0}
              x2={-(ballR + pullbackPx + cueLengthPx * 0.56)}
              y2={0}
              stroke="#e7cfa0"
              strokeWidth={12}
              strokeLinecap="round"
            />
            {/* Dark walnut butt */}
            <line
              x1={-(ballR + pullbackPx + cueLengthPx * 0.54)}
              y1={0}
              x2={-(ballR + pullbackPx + cueLengthPx)}
              y2={0}
              stroke={game.currentPlayer === 1 ? '#1e3a5f' : '#5b1e2d'}
              strokeWidth={17}
              strokeLinecap="round"
            />
            {/* Linen wrap grip */}
            <line
              x1={-(ballR + pullbackPx + cueLengthPx * 0.62)}
              y1={0}
              x2={-(ballR + pullbackPx + cueLengthPx * 0.86)}
              y2={0}
              stroke="#18181b"
              strokeWidth={16}
            />
            {/* Ivory ferrule */}
            <line
              x1={-(ballR + pullbackPx + 6)}
              y1={0}
              x2={-(ballR + pullbackPx + 18)}
              y2={0}
              stroke="#f8fafc"
              strokeWidth={11}
            />
            {/* Blue chalked leather tip */}
            <line
              x1={-(ballR + pullbackPx)}
              y1={0}
              x2={-(ballR + pullbackPx + 7)}
              y2={0}
              stroke="#38bdf8"
              strokeWidth={11}
              strokeLinecap="round"
            />
          </g>
        )}
      </g>
    )
  }

  return (
    <section className="pool-game-layout" aria-label="Play Pool Mini-Game" data-testid="pool-mini-game">
      {/* Top Miniclip-style Scoreboard & Mode Switcher */}
      <div className="game-scoreboard-bar">
        {/* Player 1 Card */}
        <div
          className={`player-card player-1 ${game.currentPlayer === 1 && !game.winner ? 'active' : ''} ${game.winner === 1 ? 'winner' : ''}`}
          data-testid="player-1-card"
        >
          <div className="player-card-top">
            <span className="player-name">Player 1</span>
            <span className="player-group-tag">
              {game.mode === '8-ball'
                ? game.groups[1] === 'solids'
                  ? 'Solids (1–7)'
                  : game.groups[1] === 'stripes'
                    ? 'Stripes (9–15)'
                    : 'Open'
                : `Potted: ${game.pocketedByPlayer[1].length}`}
            </span>
          </div>
          <div className="player-ball-dots">
            {game.mode === '8-ball' ? (
              p1Balls.length > 0 ? (
                p1Balls.map((id) => (
                  <span
                    key={`p1-${id}`}
                    className={`mini-ball-dot ${BALL_STYLES[id].striped ? 'striped' : ''}`}
                    style={{ background: BALL_STYLES[id].color }}
                    title={`${id}-ball`}
                  >
                    {id}
                  </span>
                ))
              ) : (
                <span className="muted-text" style={{ fontSize: '0.76rem' }}>
                  Sink any group to claim
                </span>
              )
            ) : (
              <span className="muted-text" style={{ fontSize: '0.78rem' }}>
                Next ball: <strong>{remainingObjects[0] ? `${remainingObjects[0]}-ball` : '—'}</strong>
              </span>
            )}
          </div>
        </div>

        {/* Center Rules & Settings Controls */}
        <div className="game-center-controls">
          <div className="line-style-toggle" role="group" aria-label="Pool game rules">
            {(['8-ball', '9-ball', '10-ball'] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={`line-style-btn ${game.mode === m ? 'active' : ''}`}
                aria-pressed={game.mode === m}
                onClick={() => startNewGame(m)}
                data-testid={`game-mode-${m}`}
              >
                {m === '8-ball' ? '8-Ball' : m === '9-ball' ? '9-Ball' : '10-Ball'}
              </button>
            ))}
          </div>

          <div className="toolbar-group" style={{ justifyContent: 'center' }}>
            <div className="cloth-speed-bar" role="group" aria-label="Game cloth speed">
              {(['slow', 'medium', 'fast'] as const).map((sp) => (
                <button
                  key={sp}
                  type="button"
                  className={`cloth-speed-btn ${clothSpeed === sp ? 'active' : ''}`}
                  onClick={() => setClothSpeed(sp)}
                  disabled={isAnimating}
                  title={CLOTH_SPEED_PRESETS[sp].description}
                >
                  {CLOTH_SPEED_PRESETS[sp].label}
                </button>
              ))}
            </div>

            <button
              type="button"
              className={`btn btn-sm ${animSpeed === 2 ? 'btn-bih-active' : 'btn-secondary'}`}
              onClick={() => setAnimSpeed((s) => (s === 1 ? 2 : 1))}
              aria-pressed={animSpeed === 2}
              title="Toggle 2x fast ball animation"
              data-testid="game-speed-btn"
            >
              {animSpeed === 2 ? '2×' : '1×'}
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => startNewGame(game.mode)}
              data-testid="game-new-btn"
            >
              New Rack
            </button>
          </div>
        </div>

        {/* Player 2 Card */}
        <div
          className={`player-card player-2 ${game.currentPlayer === 2 && !game.winner ? 'active' : ''} ${game.winner === 2 ? 'winner' : ''}`}
          data-testid="player-2-card"
        >
          <div className="player-card-top">
            <span className="player-name">Player 2</span>
            <span className="player-group-tag">
              {game.mode === '8-ball'
                ? game.groups[2] === 'solids'
                  ? 'Solids (1–7)'
                  : game.groups[2] === 'stripes'
                    ? 'Stripes (9–15)'
                    : 'Open'
                : `Potted: ${game.pocketedByPlayer[2].length}`}
            </span>
          </div>
          <div className="player-ball-dots">
            {game.mode === '8-ball' ? (
              p2Balls.length > 0 ? (
                p2Balls.map((id) => (
                  <span
                    key={`p2-${id}`}
                    className={`mini-ball-dot ${BALL_STYLES[id].striped ? 'striped' : ''}`}
                    style={{ background: BALL_STYLES[id].color }}
                    title={`${id}-ball`}
                  >
                    {id}
                  </span>
                ))
              ) : (
                <span className="muted-text" style={{ fontSize: '0.76rem' }}>
                  Sink any group to claim
                </span>
              )
            ) : (
              <span className="muted-text" style={{ fontSize: '0.78rem' }}>
                {game.mode === '10-ball' ? (
                  <>
                    <strong>Call Pocket</strong> · No early 10
                  </>
                ) : (
                  <>
                    Target: <strong>9-ball</strong> to win
                  </>
                )}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Turn / Foul / Winner Status Banner */}
      <div
        className={`game-status-banner ${
          game.winner !== null
            ? 'status-winner'
            : game.lastShotFoul
              ? 'status-foul'
              : game.ballInHand
                ? 'status-bih'
                : 'status-normal'
        }`}
        role="status"
        data-testid="game-status-banner"
      >
        <span>{isAnimating ? `Player ${game.currentPlayer} shoots…` : game.statusMessage}</span>
        {game.winner !== null && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => startNewGame(game.mode)}
            data-testid="game-play-again-btn"
          >
            Play Again
          </button>
        )}
      </div>

      {/* 10-Ball Official WPA Call Pocket Bar */}
      {needsPocketCall && (
        <div
          className={`call-pocket-bar ${calledPocket ? 'called' : 'pending'}`}
          role="group"
          aria-label="10-Ball call pocket"
          data-testid="call-pocket-bar"
        >
          <span className="call-pocket-label">
            {calledPocket === 'safety'
              ? '10-Ball Call: Safe (No Call)'
              : calledPocket
                ? `10-Ball Called Pocket: ${POCKET_LABELS[calledPocket]}`
                : '10-Ball Call Pocket (tap a pocket on the table or pick below):'}
          </span>
          <div className="call-pocket-chips">
            {POCKETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`btn btn-sm ${calledPocket === p.id ? 'btn-primary' : 'btn-secondary'}`}
                aria-pressed={calledPocket === p.id}
                disabled={isAnimating}
                onClick={() => setCalledPocket(p.id)}
                data-testid={`call-pocket-${p.id}`}
              >
                {POCKET_LABELS[p.id]}
              </button>
            ))}
            <button
              type="button"
              className={`btn btn-sm ${calledPocket === 'safety' ? 'btn-bih-active' : 'btn-ghost'}`}
              aria-pressed={calledPocket === 'safety'}
              disabled={isAnimating}
              onClick={() => setCalledPocket('safety')}
              data-testid="call-pocket-safety"
            >
              Safe (No Call)
            </button>
          </div>
        </div>
      )}

      {/* Interactive Pool Table with Miniclip Cue Stick & Aiming Guide */}
      <PoolTable
        layout={displayedLayout}
        svgRef={tableSvgRef}
        readOnly={isAnimating || !game.ballInHand || game.winner !== null}
        onChangeLive={handleBallInHandMove}
        onCommit={handleBallInHandMove}
        cursorClass={!isAnimating && game.winner === null ? 'cursor-crosshair' : undefined}
        onTablePointerDown={(pt) => {
          setIsAimDragging(true)
          aimTowardPoint(pt)
        }}
        onTablePointerMove={(pt) => {
          if (isAimDragging) aimTowardPoint(pt)
        }}
        onTablePointerUp={() => setIsAimDragging(false)}
        overlay={renderCueAndGuideOverlay()}
        ariaLabel={`Play ${game.mode} pool table`}
      />

      {/* Bottom Miniclip Shot Control Deck (Power Pullback + Shoot + Fine Aim + Spin) */}
      <div className="card game-control-deck">
        <div className="game-power-col">
          <div className="game-power-header">
            <span className="meta-label">
              {game.isBreakShot ? 'Break Power' : 'Shot Power'}
            </span>
            <strong className="game-power-readout" data-testid="game-power-readout">
              {strike.power % 1 === 0 ? strike.power : strike.power.toFixed(1)} / 10
              {game.isBreakShot
                ? ` · ~${Math.round(gamePowerToSpeedMs(strike.power, true) * 2.237)} mph`
                : ''}
            </strong>
          </div>

          <input
            type="range"
            min={1}
            max={10}
            step={0.5}
            value={strike.power}
            disabled={isAnimating || game.winner !== null}
            onChange={(e) => setStrike((prev) => ({ ...prev, power: Number(e.target.value) }))}
            className="game-power-slider"
            aria-label="Shot power"
            data-testid="game-power-slider"
          />

          <div className="quick-aim-chips" style={{ marginTop: '0.15rem' }}>
            {[
              { label: 'Touch 1', p: 1 },
              { label: 'Soft 3', p: 3 },
              { label: 'Med 5', p: 5 },
              { label: 'Firm 7', p: 7 },
              { label: game.isBreakShot ? 'Max Break 10' : 'Max 10', p: 10 },
            ].map((preset) => (
              <button
                key={preset.p}
                type="button"
                className={`btn btn-sm ${Math.abs(strike.power - preset.p) < 0.25 ? 'btn-bih-active' : 'btn-ghost'}`}
                disabled={isAnimating || game.winner !== null}
                onClick={() => setStrike((prev) => ({ ...prev, power: preset.p }))}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <label className="sandbox-aim-slider" style={{ marginTop: '0.25rem' }}>
            <span className="meta-label">
              Fine aim: {fineAimDeg > 0 ? `+${fineAimDeg.toFixed(1)}°` : `${fineAimDeg.toFixed(1)}°`}
            </span>
            <input
              type="range"
              min={-2.5}
              max={2.5}
              step={0.1}
              value={fineAimDeg}
              disabled={isAnimating || game.winner !== null}
              onChange={(e) => setFineAimDeg(Number(e.target.value))}
              className="power-slider"
              data-testid="game-fine-aim-slider"
            />
          </label>

          <div className="game-shoot-row">
            <button
              type="button"
              className="btn btn-primary btn-lg game-shoot-btn"
              onClick={handleShoot}
              disabled={!canShoot}
              data-testid="game-shoot-btn"
            >
              {isAnimating
                ? 'Rolling…'
                : needsPocketCall && !calledPocket
                  ? 'Call a Pocket (or Safe) First'
                  : `SHOOT (Player ${game.currentPlayer})`}
            </button>
          </div>
          <p className="muted-text" style={{ margin: '0.25rem 0 0', fontSize: '0.78rem' }}>
            Click or drag on the table to aim the cue stick, adjust power &amp; spin, then press{' '}
            <strong>SHOOT</strong> (or Spacebar).
            {game.ballInHand ? ' Drag the cue ball to place it first.' : ''}
          </p>
        </div>

        <div className="game-spin-col">
          <SpinPowerDisplay
            strike={strike}
            interactive={!isAnimating && game.winner === null}
            compact
            onChange={setStrike}
          />
        </div>
      </div>
    </section>
  )
}
