import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BallTray,
  PoolTable,
  SpinPowerDisplay,
  createLayoutHistory,
  createSavedLayoutRecord,
  getCueBall,
  getLowestObjectBall,
  getSortedObjectBalls,
  loadSavedLayouts,
  pushLayout,
  redoLayout,
  removeBall,
  replacePresentLayout,
  saveSavedLayouts,
  undoLayout,
  upsertBall,
  type BallId,
  type CueStrike,
  type Layout,
  type Point,
  type SavedLayout,
} from '../table'
import { CLOTH_SPEED_PRESETS, simulate, type ClothSpeed } from '../physics'
import { recommendShotAsync } from './client'
import { buildPostShotLayout } from './directPot'
import { findFeasiblePocketGeometries, pocketLabel } from './geometry'
import { formatRouteSummary } from './planSummary'
import {
  buildRunoutPlayback,
  buildSingleShotPlayback,
  samplePlaybackTimeline,
  type PlaybackTimeline,
} from './playback'
import { ShotOverlay, type SandboxOverlayData } from './ShotOverlay'
import type { ShotOptionKind, ShotRecommendation } from './types'

const CLOTH_SPEED_STORAGE_KEY = 'pool_practice_cloth_speed_v1'

function loadStoredClothSpeed(): ClothSpeed {
  try {
    const raw = localStorage.getItem(CLOTH_SPEED_STORAGE_KEY)
    if (raw === 'slow' || raw === 'medium' || raw === 'fast') return raw
  } catch {
    // Ignore storage access errors
  }
  return 'medium'
}

export interface ShotHelperProps {
  /** Last edited layout preserved across tab switches */
  initialLayout?: Layout | null
  onLayoutChange?: (layout: Layout) => void
  /** Initial layout passed in (e.g., from a drill's "Open in Shot Helper" or Photo Tracing) */
  externalLayout: Layout | null
  externalLayoutVersion: number
  /** When true, automatically calculate a shot suggestion as soon as externalLayout arrives */
  externalAutoSuggest?: boolean
  onConsumeExternalLayout?: () => void
  onOpenPhotoTracer: () => void
  /** Optional synced cloud saved & traced table layouts (coordinates only) */
  cloudSavedLayouts?: SavedLayout[]
  onCloudSaveLayout?: (record: SavedLayout) => Promise<void>
  onCloudDeleteLayout?: (id: string) => Promise<void>
}

const DEFAULT_SHOT_LAYOUT: Layout = {
  balls: [
    { id: 'cue', position: { x: -0.35, y: 0.08 } },
    { id: 1, position: { x: 0.45, y: 0.22 } },
    { id: 2, position: { x: 0.35, y: -0.28 } },
    { id: 3, position: { x: -0.5, y: -0.2 } },
  ],
}

export const ShotHelper: React.FC<ShotHelperProps> = ({
  initialLayout,
  onLayoutChange,
  externalLayout,
  externalLayoutVersion,
  externalAutoSuggest = false,
  onConsumeExternalLayout,
  onOpenPhotoTracer,
  cloudSavedLayouts,
  onCloudSaveLayout,
  onCloudDeleteLayout,
}) => {
  const [history, setHistory] = useState(() =>
    createLayoutHistory(initialLayout ?? DEFAULT_SHOT_LAYOUT),
  )
  const [selectedBallId, setSelectedBallId] = useState<BallId | null>(null)
  const [ballInHand, setBallInHand] = useState(false)
  const [clothSpeed, setClothSpeed] = useState<ClothSpeed>(() => loadStoredClothSpeed())
  const [recommendation, setRecommendation] = useState<ShotRecommendation | null>(null)
  const [selectedOptionId, setSelectedOptionId] = useState<ShotOptionKind | null>(null)
  const [planChoice, setPlanChoice] = useState<'primary' | 'alternative'>('primary')
  const [activeStepIndex, setActiveStepIndex] = useState(0)
  const [adjustPrompt, setAdjustPrompt] = useState<string | null>(null)
  const [isSearching, setIsSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [savedLayouts, setSavedLayouts] = useState<SavedLayout[]>(() => loadSavedLayouts())
  const [saveName, setSaveName] = useState('')
  const [showSavedPanel, setShowSavedPanel] = useState(false)

  // Interactive "What If I Play This Instead?" Shot Tester (Manual Sandbox) state
  const [sandboxMode, setSandboxMode] = useState(false)
  const [sandboxStrike, setSandboxStrike] = useState<CueStrike>({
    tipsRight: 0,
    tipsHigh: 0,
    power: 4,
  })
  const [sandboxAimAngle, setSandboxAimAngle] = useState<number>(0)
  const [sandboxAimOffsetDeg, setSandboxAimOffsetDeg] = useState<number>(0)
  const [isDraggingAim, setIsDraggingAim] = useState(false)

  // Animated shot playback state (60fps physics frame interpolation)
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 0.5>(1)
  const [playbackState, setPlaybackState] = useState<{
    layout: Layout
    stepIndex: number
    progress: number
    isFullRunout: boolean
    totalSteps: number
  } | null>(null)

  const tableSvgRef = useRef<SVGSVGElement | null>(null)
  const activeSearchIdRef = useRef(0)
  const lastAppliedExternalVersionRef = useRef(0)
  const clothSpeedRef = useRef<ClothSpeed>(clothSpeed)
  clothSpeedRef.current = clothSpeed
  const playbackSpeedRef = useRef<1 | 0.5>(playbackSpeed)
  playbackSpeedRef.current = playbackSpeed
  const rafIdRef = useRef<number | null>(null)
  const playbackTimelineRef = useRef<PlaybackTimeline | null>(null)
  const playbackTimeMsRef = useRef(0)
  const lastRafTsRef = useRef<number | null>(null)

  const stopPlayback = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current)
      rafIdRef.current = null
    }
    playbackTimelineRef.current = null
    playbackTimeMsRef.current = 0
    lastRafTsRef.current = null
    setPlaybackState(null)
  }, [])

  const startPlayback = useCallback(
    (timeline: PlaybackTimeline | null) => {
      stopPlayback()
      if (!timeline) return

      playbackTimelineRef.current = timeline
      playbackTimeMsRef.current = 0
      lastRafTsRef.current = null

      const initialSample = samplePlaybackTimeline(timeline, 0)
      if (timeline.isFullRunout) {
        setActiveStepIndex(initialSample.stepIndex)
      }
      setPlaybackState({
        layout: initialSample.layout,
        stepIndex: initialSample.stepIndex,
        progress: 0,
        isFullRunout: timeline.isFullRunout,
        totalSteps: timeline.segments.length,
      })

      const tick = (now: number) => {
        const activeTimeline = playbackTimelineRef.current
        if (!activeTimeline) return

        const dt = lastRafTsRef.current === null ? 0 : Math.min(80, Math.max(0, now - lastRafTsRef.current))
        lastRafTsRef.current = now
        playbackTimeMsRef.current += dt * playbackSpeedRef.current

        const sample = samplePlaybackTimeline(activeTimeline, playbackTimeMsRef.current)
        if (activeTimeline.isFullRunout) {
          setActiveStepIndex(sample.stepIndex)
        }
        setPlaybackState({
          layout: sample.layout,
          stepIndex: sample.stepIndex,
          progress: sample.progress,
          isFullRunout: activeTimeline.isFullRunout,
          totalSteps: activeTimeline.segments.length,
        })

        if (sample.finished) {
          const wasRunout = activeTimeline.isFullRunout
          stopPlayback()
          if (wasRunout) {
            setActiveStepIndex(0)
          }
          return
        }

        rafIdRef.current = requestAnimationFrame(tick)
      }

      rafIdRef.current = requestAnimationFrame(tick)
    },
    [stopPlayback],
  )

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current)
      }
    }
  }, [])

  const runSearchForLayout = useCallback(
    async (targetLayout: Layout, useBallInHand = false, speedOverride?: ClothSpeed) => {
      stopPlayback()
      const searchId = ++activeSearchIdRef.current
      setIsSearching(true)
      setSearchError(null)
      setAdjustPrompt(null)
      setSandboxMode(false)
      try {
        const rec = await recommendShotAsync(targetLayout, {
          ballInHand: useBallInHand,
          clothSpeed: speedOverride ?? clothSpeedRef.current,
        })
        if (activeSearchIdRef.current !== searchId) return
        setRecommendation(rec)
        setSelectedOptionId(rec.defaultOptionId ?? rec.shotOptions?.[0]?.id ?? null)
        setPlanChoice('primary')
        setActiveStepIndex(0)
      } catch (err) {
        if (activeSearchIdRef.current !== searchId) return
        setSearchError(err instanceof Error ? err.message : 'Could not calculate shot')
      } finally {
        if (activeSearchIdRef.current === searchId) {
          setIsSearching(false)
        }
      }
    },
    [stopPlayback],
  )

  const layout = history.present
  const cueBall = getCueBall(layout)
  const lowestBall = getLowestObjectBall(layout)
  const totalObjectBalls = getSortedObjectBalls(layout).length

  const shotOptions = recommendation?.shotOptions ?? []
  const activeOption =
    shotOptions.length > 0
      ? (shotOptions.find((o) => o.id === selectedOptionId) ??
          shotOptions.find((o) => o.id === recommendation?.defaultOptionId) ??
          shotOptions[0] ??
          null)
      : null

  const isOptionSafetyOrBank = Boolean(
    activeOption && activeOption.id !== 'tough-cut' && activeOption.id !== 'run-out',
  )
  const primaryFullPlan = activeOption
    ? (activeOption.fullPlan ?? [])
    : (recommendation?.fullPlan ?? [])
  const altPlan = isOptionSafetyOrBank ? null : (recommendation?.alternativePlan ?? null)
  const hasAlternativePlan = Boolean(altPlan && altPlan.fullPlan.length > 0)
  const useAltPlan = planChoice === 'alternative' && hasAlternativePlan
  const fullPlan = useAltPlan ? altPlan!.fullPlan : primaryFullPlan
  const activeStalledBallId = useAltPlan
    ? (altPlan!.stalledAtBallId ?? null)
    : activeOption
      ? (activeOption.stalledAtBallId ?? null)
      : (recommendation?.stalledAtBallId ?? null)

  const clampedStepIdx = fullPlan.length > 0 ? Math.min(activeStepIndex, fullPlan.length - 1) : 0
  const activePlanStep = fullPlan.length > 0 ? (fullPlan[clampedStepIdx] ?? null) : null
  const isPreviewingFutureShot = activePlanStep !== null && clampedStepIdx > 0
  const isPreviewingBallInHand =
    activePlanStep !== null && clampedStepIdx === 0 && Boolean(recommendation?.isBallInHand)
  const totalPlanRails = fullPlan.reduce((sum, step) => sum + step.cueBallRailContacts, 0)

  const primaryFirstStep = primaryFullPlan[0]
  const altFirstStep = altPlan?.fullPlan[0] ?? null
  const primarySummary = primaryFirstStep
    ? formatRouteSummary(primaryFirstStep, altFirstStep)
    : ''

  // Table displays the animated frame during playback, real editable layout on Shot 1/Sandbox, or simulated layout on Shot 2+ / Ball in Hand
  const displayedLayout = playbackState
    ? playbackState.layout
    : !sandboxMode && (isPreviewingFutureShot || isPreviewingBallInHand)
      ? activePlanStep.layoutBefore
      : layout

  // Quick-aim pockets for the lowest ball in Sandbox mode
  const sandboxQuickPockets = useMemo(() => {
    if (!sandboxMode || !cueBall || !lowestBall) return []
    return findFeasiblePocketGeometries(
      cueBall.position,
      lowestBall.position,
      lowestBall.id,
      layout,
    )
  }, [sandboxMode, cueBall, lowestBall, layout])

  // Live physics simulation for the interactive What-If Shot Tester
  const effectiveSandboxAim = sandboxAimAngle + (sandboxAimOffsetDeg * Math.PI) / 180
  const sandboxOverlayData: SandboxOverlayData | null = useMemo(() => {
    if (!sandboxMode || !cueBall) return null
    const sim = simulate(layout, sandboxStrike, effectiveSandboxAim, {
      recordPaths: true,
      maxTimeSeconds: 10,
      pathMinSpacing: 0.014,
      clothSpeed,
    })
    const firstHitBall =
      sim.firstHitBallId !== null
        ? layout.balls.find((b) => b.id === sim.firstHitBallId)
        : undefined
    return {
      sim,
      aimAngle: effectiveSandboxAim,
      cuePos: cueBall.position,
      firstHitStartPos: firstHitBall?.position,
      lowestBallId: lowestBall ? lowestBall.id : null,
    }
  }, [sandboxMode, cueBall, lowestBall, layout, sandboxStrike, effectiveSandboxAim, clothSpeed])

  const handleChangeClothSpeed = (nextSpeed: ClothSpeed) => {
    stopPlayback()
    setClothSpeed(nextSpeed)
    try {
      localStorage.setItem(CLOTH_SPEED_STORAGE_KEY, nextSpeed)
    } catch {
      // Ignore storage errors
    }
    if (recommendation && !sandboxMode) {
      setRecommendation(null)
      setSelectedOptionId(null)
      setPlanChoice('primary')
      setActiveStepIndex(0)
      setAdjustPrompt(
        `Cloth speed changed to ${CLOTH_SPEED_PRESETS[nextSpeed].label}. Press Suggest a shot to recalculate for this table.`,
      )
    }
  }

  const pickDefaultSandboxAim = (targetLayout: Layout): number => {
    const cb = getCueBall(targetLayout)
    const lb = getLowestObjectBall(targetLayout)
    if (!cb || !lb) return 0
    const pots = findFeasiblePocketGeometries(cb.position, lb.position, lb.id, targetLayout)
    if (pots.length > 0) return pots[0]!.aimAngle
    return Math.atan2(lb.position.y - cb.position.y, lb.position.x - cb.position.x)
  }

  const handleToggleSandbox = () => {
    stopPlayback()
    if (sandboxMode) {
      setSandboxMode(false)
      setIsDraggingAim(false)
      return
    }
    if (!cueBall) {
      setAdjustPrompt('Place the cue ball on the table first to use the Shot Tester.')
      return
    }
    const startAim =
      activePlanStep?.aimAngle ??
      activeOption?.aimAngle ??
      recommendation?.aimAngle ??
      pickDefaultSandboxAim(layout)
    const startStrike =
      activePlanStep?.strike ??
      activeOption?.strike ??
      recommendation?.strike ?? { tipsRight: 0, tipsHigh: 0, power: 4 }
    setSandboxAimAngle(startAim)
    setSandboxAimOffsetDeg(0)
    setSandboxStrike({ ...startStrike })
    setBallInHand(false)
    setActiveStepIndex(0)
    setAdjustPrompt(null)
    setSandboxMode(true)
  }

  const handleTweakRecommendedInSandbox = () => {
    stopPlayback()
    if (!cueBall) return
    const startAim =
      activePlanStep?.aimAngle ??
      activeOption?.aimAngle ??
      recommendation?.aimAngle ??
      pickDefaultSandboxAim(layout)
    const startStrike =
      activePlanStep?.strike ??
      activeOption?.strike ??
      recommendation?.strike ?? { tipsRight: 0, tipsHigh: 0, power: 4 }
    setSandboxAimAngle(startAim)
    setSandboxAimOffsetDeg(0)
    setSandboxStrike({ ...startStrike })
    setActiveStepIndex(0)
    setAdjustPrompt(null)
    setSandboxMode(true)
  }

  const aimSandboxTowardPoint = (pt: Point) => {
    if (!cueBall) return
    if (Math.hypot(pt.x - cueBall.position.x, pt.y - cueBall.position.y) < 0.02) return
    stopPlayback()
    const nextAngle = Math.atan2(pt.y - cueBall.position.y, pt.x - cueBall.position.x)
    setSandboxAimAngle(nextAngle)
    setSandboxAimOffsetDeg(0)
  }

  const handleApplySandboxResult = () => {
    stopPlayback()
    if (!sandboxOverlayData) return
    const nextLayout = buildPostShotLayout(layout, sandboxOverlayData.sim)
    commitLayout(nextLayout)
    const nextAim = pickDefaultSandboxAim(nextLayout)
    setSandboxAimAngle(nextAim)
    setSandboxAimOffsetDeg(0)
  }

  const handlePlayCurrentShot = () => {
    if (playbackState) {
      stopPlayback()
      return
    }
    if (sandboxMode && cueBall) {
      const tl = buildSingleShotPlayback(layout, sandboxStrike, effectiveSandboxAim, clothSpeed, 0)
      startPlayback(tl)
      return
    }
    if (activePlanStep) {
      const tl = buildSingleShotPlayback(
        activePlanStep.layoutBefore,
        activePlanStep.strike,
        activePlanStep.aimAngle,
        clothSpeed,
        clampedStepIdx,
      )
      startPlayback(tl)
      return
    }
    const targetStrike = activeOption?.strike ?? recommendation?.strike
    const targetAim = activeOption?.aimAngle ?? recommendation?.aimAngle
    if (targetStrike && targetAim !== undefined) {
      const tl = buildSingleShotPlayback(layout, targetStrike, targetAim, clothSpeed, 0)
      startPlayback(tl)
    }
  }

  const handlePlayFullRunout = () => {
    if (playbackState?.isFullRunout) {
      stopPlayback()
      return
    }
    if (fullPlan.length === 0) return
    const tl = buildRunoutPlayback(fullPlan, clothSpeed)
    startPlayback(tl)
  }

  const isCloudSyncedLayouts = cloudSavedLayouts !== undefined
  const activeSavedLayouts = cloudSavedLayouts ?? savedLayouts

  // Refresh local saved/traced list whenever a traced photo pushes a new layout in offline mode
  useEffect(() => {
    if (!isCloudSyncedLayouts) {
      setSavedLayouts(loadSavedLayouts())
    }
  }, [externalLayoutVersion, isCloudSyncedLayouts])

  // Sync current layout back to App so switching tabs never loses your table edits
  useEffect(() => {
    onLayoutChange?.(layout)
  }, [layout, onLayoutChange])

  // Accept layout pushed in from a Drill or Photo Tracer (strictly once per version)
  useEffect(() => {
    if (
      externalLayout &&
      externalLayoutVersion > 0 &&
      externalLayoutVersion !== lastAppliedExternalVersionRef.current
    ) {
      lastAppliedExternalVersionRef.current = externalLayoutVersion
      const hasCue = Boolean(getCueBall(externalLayout))
      const hasObj = Boolean(getLowestObjectBall(externalLayout))
      setHistory((prev) => pushLayout(prev, externalLayout))
      setRecommendation(null)
      setSelectedOptionId(null)
      setPlanChoice('primary')
      setActiveStepIndex(0)
      setSelectedBallId(null)
      setAdjustPrompt(null)
      setSearchError(null)
      setBallInHand(!hasCue && hasObj)
      onConsumeExternalLayout?.()
      if (externalAutoSuggest && hasObj) {
        void runSearchForLayout(externalLayout, !hasCue)
      }
    }
  }, [
    externalLayout,
    externalLayoutVersion,
    externalAutoSuggest,
    onConsumeExternalLayout,
    runSearchForLayout,
  ])

  const commitLayout = (next: Layout) => {
    stopPlayback()
    setHistory((prev) => pushLayout(prev, next))
    setRecommendation(null)
    setPlanChoice('primary')
    setActiveStepIndex(0)
    setSearchError(null)
  }

  const handleLiveChange = (next: Layout) => {
    stopPlayback()
    setHistory((prev) => replacePresentLayout(prev, next))
    setRecommendation(null)
    setPlanChoice('primary')
    setActiveStepIndex(0)
  }

  const handlePlaceBall = (id: BallId, pos: Point) => {
    commitLayout(upsertBall(layout, id, pos))
    setSelectedBallId(id)
  }

  const handleRemoveBall = (id: BallId) => {
    commitLayout(removeBall(layout, id))
    if (selectedBallId === id) setSelectedBallId(null)
  }

  const handleUndo = () => {
    stopPlayback()
    setHistory((prev) => undoLayout(prev))
    setRecommendation(null)
    setPlanChoice('primary')
    setActiveStepIndex(0)
    setAdjustPrompt(null)
  }

  const handleRedo = () => {
    stopPlayback()
    setHistory((prev) => redoLayout(prev))
    setRecommendation(null)
    setPlanChoice('primary')
    setActiveStepIndex(0)
    setAdjustPrompt(null)
  }

  const handleClear = () => {
    commitLayout({ balls: [] })
    setSelectedBallId(null)
    setAdjustPrompt(null)
  }

  const handleSuggestShot = () => {
    void runSearchForLayout(layout, ballInHand)
  }

  const handleToggleBallInHand = () => {
    stopPlayback()
    setBallInHand((prev) => !prev)
    setRecommendation(null)
    setPlanChoice('primary')
    setActiveStepIndex(0)
    setAdjustPrompt(null)
  }

  const handleLockCueBallHere = () => {
    stopPlayback()
    const activeFirstCue = fullPlan[0] ? getCueBall(fullPlan[0].layoutBefore)?.position : undefined
    const pos = activeFirstCue ?? recommendation?.recommendedCuePosition
    if (!pos) return
    const nextLayout = upsertBall(layout, 'cue', pos)
    setHistory((prev) => pushLayout(prev, nextLayout))
    setBallInHand(false)
    setRecommendation(null)
    setPlanChoice('primary')
    setActiveStepIndex(0)
    setSelectedBallId('cue')
    setAdjustPrompt('Cue ball placed! You can fine-tune its position or press Suggest a shot.')
  }

  /** User made Shot 1 as planned: advance table to simulated post-shot layout and immediately plan remaining balls */
  const handleMadeAsPlanned = () => {
    stopPlayback()
    const firstStep = fullPlan[0]
    if (!firstStep) return
    const nextLayout = firstStep.layoutAfter
    setHistory((prev) => pushLayout(prev, nextLayout))
    setBallInHand(false)
    setRecommendation(null)
    setPlanChoice('primary')
    setActiveStepIndex(0)
    setSelectedBallId(null)
    const remainingObj = getSortedObjectBalls(nextLayout)
    if (remainingObj.length > 0 && getCueBall(nextLayout)) {
      void runSearchForLayout(nextLayout, false)
    } else {
      setAdjustPrompt('Rack cleared! Press Undo to replay or place new balls.')
    }
  }

  /** User made Shot 1, but cue ball stopped somewhere else: remove potted ball and let user drag cue ball */
  const handleMadeMoveCueBall = () => {
    stopPlayback()
    const targetId = recommendation?.targetBallId
    if (targetId === null || targetId === undefined) return
    let nextLayout = removeBall(layout, targetId)
    if (recommendation?.recommendedCuePosition && !getCueBall(nextLayout)) {
      nextLayout = upsertBall(nextLayout, 'cue', recommendation.recommendedCuePosition)
    }
    setHistory((prev) => pushLayout(prev, nextLayout))
    setBallInHand(false)
    setRecommendation(null)
    setActiveStepIndex(0)
    setSelectedBallId('cue')
    setAdjustPrompt(
      `${targetId}-ball removed! Drag the cue ball to where it actually stopped, then press Suggest a shot.`,
    )
  }

  /** User missed Shot 1 (or balls scattered): clear overlay so they can move balls to real spots and recalculate */
  const handleMissedAdjustTable = () => {
    stopPlayback()
    if (recommendation?.recommendedCuePosition && !getCueBall(layout)) {
      setHistory((prev) => pushLayout(prev, upsertBall(layout, 'cue', recommendation.recommendedCuePosition!)))
    }
    setBallInHand(false)
    setRecommendation(null)
    setActiveStepIndex(0)
    setSelectedBallId('cue')
    setAdjustPrompt('Drag the cue ball (and any object balls that moved) to their real spots, then press Suggest a shot.')
  }

  const handleSaveCurrentLayout = (e: React.FormEvent) => {
    e.preventDefault()
    if (layout.balls.length === 0) return
    const record = createSavedLayoutRecord(
      saveName || `Table (${layout.balls.length} balls)`,
      layout,
      'manual',
    )
    if (onCloudSaveLayout) {
      void onCloudSaveLayout(record).catch(() => {
        const next = [record, ...savedLayouts]
        setSavedLayouts(next)
        saveSavedLayouts(next)
      })
    } else {
      const next = [record, ...savedLayouts]
      setSavedLayouts(next)
      saveSavedLayouts(next)
    }
    setSaveName('')
  }

  const handleLoadSavedLayout = (saved: SavedLayout, autoSuggest = false) => {
    const hasCue = Boolean(getCueBall(saved.layout))
    const hasObj = Boolean(getLowestObjectBall(saved.layout))
    commitLayout(saved.layout)
    setBallInHand(!hasCue && hasObj)
    setAdjustPrompt(null)
    setShowSavedPanel(false)
    if (autoSuggest && hasObj) {
      void runSearchForLayout(saved.layout, !hasCue)
    }
  }

  const handleDeleteSavedLayout = (id: string) => {
    if (onCloudDeleteLayout) {
      void onCloudDeleteLayout(id)
    } else {
      const next = savedLayouts.filter((s) => s.id !== id)
      setSavedLayouts(next)
      saveSavedLayouts(next)
    }
  }

  const displayedStrike = activePlanStep
    ? activePlanStep.strike
    : activeOption
      ? activeOption.strike
      : recommendation?.strike
  const displayedContactState = activePlanStep
    ? activePlanStep.contactState
    : activeOption
      ? activeOption.contactState
      : recommendation?.contactState
  const displayedHeadline = activePlanStep
    ? clampedStepIdx === 0 && activeOption
      ? activeOption.headline
      : clampedStepIdx === 0 && !useAltPlan && recommendation?.label
        ? recommendation.label
        : `${clampedStepIdx === 0 && recommendation?.isBallInHand ? 'Ball in hand: pot' : 'Pot'} the ${activePlanStep.ballId}-ball into the ${activePlanStep.pocketId ? pocketLabel(activePlanStep.pocketId) : 'pocket'}`
    : activeOption
      ? activeOption.headline
      : recommendation?.label
  const displayedReason = activePlanStep
    ? activePlanStep.reason
    : activeOption
      ? activeOption.reason
      : recommendation?.reason

  const canSuggest = Boolean(lowestBall && (ballInHand || cueBall))

  return (
    <section className="shot-helper-layout" aria-label="Shot helper">
      <div className="table-column">
        <div className="toolbar">
          <div className="toolbar-group">
            <button
              type="button"
              className="btn btn-primary btn-lg"
              onClick={handleSuggestShot}
              disabled={isSearching || !canSuggest}
              data-testid="suggest-shot-btn"
            >
              {isSearching
                ? 'Calculating…'
                : ballInHand
                  ? 'Plan Ball in Hand'
                  : 'Suggest a shot'}
            </button>

            <button
              type="button"
              className={`btn ${ballInHand ? 'btn-bih-active' : 'btn-secondary'}`}
              onClick={handleToggleBallInHand}
              aria-pressed={ballInHand}
              data-testid="ball-in-hand-toggle"
            >
              {ballInHand ? '✓ Ball in hand' : 'Ball in hand'}
            </button>

            <button
              type="button"
              className={`btn ${sandboxMode ? 'btn-sandbox-active' : 'btn-secondary'}`}
              onClick={handleToggleSandbox}
              aria-pressed={sandboxMode}
              disabled={!cueBall && !sandboxMode}
              data-testid="sandbox-toggle-btn"
            >
              {sandboxMode ? '✓ Testing shot' : 'Test my shot'}
            </button>

            <button
              type="button"
              className="btn btn-secondary"
              onClick={onOpenPhotoTracer}
              data-testid="open-photo-tracer-btn"
            >
              Trace photo
            </button>
          </div>

          <div className="toolbar-group">
            <div className="cloth-speed-bar" role="group" aria-label="Cloth speed">
              <span className="cloth-speed-label">Cloth:</span>
              {(['slow', 'medium', 'fast'] as const).map((sp) => (
                <button
                  key={sp}
                  type="button"
                  className={`cloth-speed-btn ${clothSpeed === sp ? 'active' : ''}`}
                  aria-pressed={clothSpeed === sp}
                  title={CLOTH_SPEED_PRESETS[sp].description}
                  onClick={() => handleChangeClothSpeed(sp)}
                  data-testid={`cloth-speed-${sp}`}
                >
                  {CLOTH_SPEED_PRESETS[sp].label}
                </button>
              ))}
            </div>

            <button
              type="button"
              className="btn btn-ghost"
              onClick={handleUndo}
              disabled={history.past.length === 0}
              data-testid="undo-btn"
            >
              Undo
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={handleRedo}
              disabled={history.future.length === 0}
              data-testid="redo-btn"
            >
              Redo
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={handleClear}
              disabled={layout.balls.length === 0}
              data-testid="clear-table-btn"
            >
              Clear
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setShowSavedPanel((v) => !v)}
              data-testid="saved-layouts-toggle"
            >
              Saved / Traced ({activeSavedLayouts.length})
            </button>
          </div>
        </div>

        {playbackState && (
          <div className="playback-banner" role="status" data-testid="playback-indicator">
            <div className="playback-banner-top">
              <span>
                {playbackState.isFullRunout
                  ? `▶ Playing full run-out · Shot ${playbackState.stepIndex + 1} of ${playbackState.totalSteps}`
                  : `▶ Playing shot animation`}{' '}
                ({playbackSpeed === 0.5 ? '0.5× slow-mo' : '1× speed'})
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={stopPlayback}
                data-testid="playback-stop-banner-btn"
              >
                ⏹ Stop
              </button>
            </div>
            <div className="playback-progress-track" aria-hidden="true">
              <div
                className="playback-progress-fill"
                style={{ width: `${Math.round(playbackState.progress * 100)}%` }}
              />
            </div>
          </div>
        )}

        {isPreviewingFutureShot && !playbackState && (
          <div className="preview-step-banner" role="status" data-testid="preview-step-banner">
            <span>
              Previewing planned <strong>Shot {clampedStepIdx + 1}</strong> (assuming earlier shots
              landed as planned).
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setActiveStepIndex(0)}
              data-testid="back-to-shot1-btn"
            >
              Back to current table
            </button>
          </div>
        )}

        {adjustPrompt && !isPreviewingFutureShot && (
          <div className="alert-info" role="status" style={{ marginBottom: '0.65rem' }} data-testid="adjust-prompt">
            {adjustPrompt}
          </div>
        )}

        <PoolTable
          layout={displayedLayout}
          svgRef={tableSvgRef}
          readOnly={Boolean(playbackState) || (!sandboxMode && isPreviewingFutureShot)}
          onChangeLive={handleLiveChange}
          onCommit={commitLayout}
          onRemoveBall={handleRemoveBall}
          selectedBallId={
            playbackState || (!sandboxMode && isPreviewingFutureShot) ? null : selectedBallId
          }
          onSelectBall={setSelectedBallId}
          cursorClass={sandboxMode && !playbackState ? 'cursor-crosshair' : undefined}
          onTablePointerDown={
            sandboxMode && !playbackState
              ? (pt) => {
                  setIsDraggingAim(true)
                  aimSandboxTowardPoint(pt)
                }
              : undefined
          }
          onTablePointerMove={
            sandboxMode && !playbackState
              ? (pt) => {
                  if (isDraggingAim) aimSandboxTowardPoint(pt)
                }
              : undefined
          }
          onTablePointerUp={
            sandboxMode && !playbackState
              ? () => {
                  setIsDraggingAim(false)
                }
              : undefined
          }
          underlay={
            <ShotOverlay
              recommendation={recommendation}
              activeStepIndex={clampedStepIdx}
              planOverride={useAltPlan ? fullPlan : null}
              optionOverride={activeOption}
              sandboxData={sandboxOverlayData}
            />
          }
          ariaLabel="Shot helper 9-foot pool table"
        />

        <div className="tray-bar">
          <BallTray
            layout={layout}
            tableSvgRef={tableSvgRef}
            onPlaceBall={handlePlaceBall}
            onRemoveBall={handleRemoveBall}
            disabled={isPreviewingFutureShot}
          />
          <p className="helper-hint">
            Drag or tap balls to place them. Drag a ball off the table or tap it in the tray to
            remove. Lowest ball on table:{' '}
            <strong>{lowestBall ? `${lowestBall.id}-ball` : 'none'}</strong>.
          </p>
        </div>

        {showSavedPanel && (
          <div className="card saved-layouts-panel" data-testid="saved-layouts-panel">
            <h3>Saved &amp; Previous Traced Tables</h3>
            <p className="muted-text" style={{ marginTop: 0, marginBottom: '0.6rem' }}>
              {isCloudSyncedLayouts
                ? 'Synced to your account across devices (ball positions only — no photos stored).'
                : 'Saved on this device. Sign in on the Local / Club tab to sync traced tables across devices.'}
            </p>
            <form onSubmit={handleSaveCurrentLayout} className="inline-form">
              <input
                type="text"
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                placeholder="Layout name (e.g. Tough 3-ball cut)"
                className="text-input"
              />
              <button
                type="submit"
                className="btn btn-secondary"
                disabled={layout.balls.length === 0}
              >
                Save current
              </button>
            </form>
            {activeSavedLayouts.length === 0 ? (
              <p className="muted-text">
                No saved or traced tables yet. Trace a photo or save a table to practice it again
                later.
              </p>
            ) : (
              <ul className="saved-layouts-list">
                {activeSavedLayouts.map((s) => (
                  <li key={s.id} className="saved-layout-item">
                    <span>
                      {s.source === 'photo-trace' && (
                        <span className="pill pill-traced" style={{ marginRight: '0.45rem' }}>
                          Traced
                        </span>
                      )}
                      <strong>{s.name}</strong> ({s.layout.balls.length} balls)
                    </span>
                    <div className="toolbar-group">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => handleLoadSavedLayout(s, true)}
                      >
                        Practice
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleLoadSavedLayout(s, false)}
                      >
                        Load
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => handleDeleteSavedLayout(s.id)}
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <aside className="side-panel" aria-label="Shot recommendation details">
        <div className="card recommendation-card" data-testid="recommendation-panel">
          <h2>{sandboxMode ? 'What-If Shot Tester' : 'Shot Recommendation'}</h2>

          {searchError && (
            <p className="alert-error" role="alert">
              {searchError}
            </p>
          )}

          {sandboxMode && sandboxOverlayData && (() => {
            const sSim = sandboxOverlayData.sim
            const lowestId = lowestBall?.id ?? null
            const pottedObjs = sSim.pocketedBalls.filter((p) => p.id !== 'cue')
            const hitLowestFirst = lowestId !== null && sSim.firstHitBallId === lowestId
            const hasBall9 = layout.balls.some((b) => b.id === 9)
            const hasBall10 = layout.balls.some((b) => b.id === 10)
            const pottedEarlyNine =
              hasBall9 && !hasBall10 && hitLowestFirst && pottedObjs.some((p) => p.id === 9)

            let outcomeClass = 'sandbox-outcome-info'
            let outcomeText = 'Aim on the table to see the simulated path.'
            if (sSim.cueBallScratched) {
              outcomeClass = 'sandbox-outcome-danger'
              outcomeText = '⚠ Cue ball scratches!'
            } else if (sSim.firstHitBallId === null) {
              outcomeClass = 'sandbox-outcome-warn'
              outcomeText = 'Missed all object balls'
            } else if (!hitLowestFirst && lowestId !== null) {
              outcomeClass = 'sandbox-outcome-danger'
              outcomeText = `✗ Foul: hits the ${sSim.firstHitBallId}-ball before the ${lowestId}-ball`
            } else if (pottedEarlyNine) {
              outcomeClass = 'sandbox-outcome-success'
              outcomeText = '✓ Early 9-ball win! Clean combo into the pocket!'
            } else if (pottedObjs.length > 0) {
              const summary = pottedObjs
                .map((p) => `${p.id}-ball${p.pocketId ? ` (${pocketLabel(p.pocketId)})` : ''}`)
                .join(', ')
              outcomeClass = 'sandbox-outcome-success'
              outcomeText = `✓ Clean pot: ${summary}`
            } else if (!sSim.legalRailOrPotAfterHit) {
              outcomeClass = 'sandbox-outcome-warn'
              outcomeText = `✗ Foul: hits ${sSim.firstHitBallId}-ball, but no ball reaches a rail`
            } else {
              outcomeClass = 'sandbox-outcome-info'
              outcomeText = `✓ Legal hit on the ${sSim.firstHitBallId}-ball · ${sSim.cueBallRailContacts} cue rail${sSim.cueBallRailContacts === 1 ? '' : 's'}`
            }

            return (
              <div className="sandbox-panel" data-testid="sandbox-panel">
                <p className="muted-text" style={{ marginTop: 0 }}>
                  Click or drag anywhere on the table to aim, pick a pocket below, and tweak spin
                  or power to test your own shot live ({CLOTH_SPEED_PRESETS[clothSpeed].label.toLowerCase()} cloth).
                </p>

                <div className={`sandbox-outcome ${outcomeClass}`} data-testid="sandbox-outcome">
                  {outcomeText}
                </div>

                {sandboxQuickPockets.length > 0 && lowestBall && (
                  <div className="sandbox-quick-aim">
                    <span className="meta-label">Quick aim ({lowestBall.id}-ball)</span>
                    <div className="quick-aim-chips">
                      {sandboxQuickPockets.slice(0, 4).map((pg) => (
                        <button
                          key={pg.pocket.id}
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            stopPlayback()
                            setSandboxAimAngle(pg.aimAngle)
                            setSandboxAimOffsetDeg(0)
                          }}
                          data-testid={`quick-aim-${pg.pocket.id}`}
                        >
                          {pocketLabel(pg.pocket.id)} ({Math.round(pg.cutAngleDeg)}°)
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <SpinPowerDisplay
                  strike={sandboxStrike}
                  interactive
                  onChange={(next) => {
                    stopPlayback()
                    setSandboxStrike(next)
                  }}
                />

                {sSim.cueContactState && (
                  <div className="sandbox-contact-row">
                    <span className="meta-label">At impact:</span>
                    <span
                      className={`contact-state-pill contact-state-${sSim.cueContactState}`}
                      data-testid="sandbox-contact-state"
                    >
                      {sSim.cueContactState === 'stun'
                        ? 'Arrives stun (90° tangent)'
                        : sSim.cueContactState === 'rolling'
                          ? 'Arrives rolling (30° rule)'
                          : sSim.cueContactState === 'follow'
                            ? 'Arrives with follow (overspin)'
                            : 'Arrives with draw (backspin)'}
                    </span>
                  </div>
                )}

                <label className="sandbox-aim-slider">
                  <span className="meta-label">
                    Fine aim adjustment: {sandboxAimOffsetDeg > 0 ? `+${sandboxAimOffsetDeg.toFixed(1)}°` : `${sandboxAimOffsetDeg.toFixed(1)}°`}
                  </span>
                  <input
                    type="range"
                    min={-3}
                    max={3}
                    step={0.2}
                    value={sandboxAimOffsetDeg}
                    onChange={(e) => {
                      stopPlayback()
                      setSandboxAimOffsetDeg(Number(e.target.value))
                    }}
                    className="power-slider"
                    data-testid="sandbox-aim-slider"
                  />
                </label>

                <div className="toolbar-group" style={{ marginTop: '0.65rem' }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${playbackState ? 'btn-danger' : 'btn-primary'}`}
                    onClick={handlePlayCurrentShot}
                    data-testid="sandbox-play-btn"
                  >
                    {playbackState ? '⏹ Stop' : '▶ Play my shot'}
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${playbackSpeed === 0.5 ? 'btn-bih-active' : 'btn-secondary'}`}
                    onClick={() => setPlaybackSpeed((s) => (s === 1 ? 0.5 : 1))}
                    aria-pressed={playbackSpeed === 0.5}
                    data-testid="sandbox-speed-btn"
                  >
                    {playbackSpeed === 0.5 ? '0.5× Slow-Mo' : '1× Speed'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleApplySandboxResult}
                    disabled={sSim.cueBallScratched || Boolean(playbackState)}
                    data-testid="sandbox-apply-btn"
                  >
                    Apply result
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      stopPlayback()
                      setSandboxMode(false)
                    }}
                    data-testid="sandbox-exit-btn"
                  >
                    Back
                  </button>
                </div>
              </div>
            )
          })()}

          {!sandboxMode && !recommendation && !isSearching && (
            <div className="empty-state">
              <p>
                Arrange the cue ball and object balls on the 9 ft table, then press{' '}
                <strong>Suggest a shot</strong>.
              </p>
              <p className="muted-text">
                9-ball and 10-ball rules: the lowest-numbered ball on the table is always played
                first. The app plans ahead across all remaining balls so you can step through the
                run-out before shooting.
              </p>
            </div>
          )}

          {!sandboxMode && isSearching && (
            <div className="loading-state" role="status">
              <p>Running physics simulation…</p>
              <p className="muted-text">
                Checking pockets, throw, spin, scratch risk, and full-table run-out sequence.
              </p>
            </div>
          )}

          {!sandboxMode && recommendation && !isSearching && (
            <div className="recommendation-body">
              {/* Tactical option tabs (Safety / 1-Rail Bank / Tough Cut) when no easy direct pot exists */}
              {shotOptions.length > 1 && activeOption && (
                <div
                  className="shot-options-bar"
                  role="tablist"
                  aria-label="Tactical shot choices"
                  data-testid="shot-options-bar"
                >
                  {shotOptions.map((opt) => {
                    const isSelected = opt.id === activeOption.id
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        className={`shot-option-btn shot-option-${opt.id} ${isSelected ? 'active' : ''}`}
                        onClick={() => {
                          stopPlayback()
                          setSelectedOptionId(opt.id)
                          setPlanChoice('primary')
                          setActiveStepIndex(0)
                        }}
                        data-testid={`shot-option-${opt.id}`}
                      >
                        <span className="shot-option-title">{opt.tabLabel}</span>
                        <span className="shot-option-meta">{opt.meta}</span>
                      </button>
                    )
                  })}
                </div>
              )}

              {/* Plan 1 (Best) vs Plan 2 (Alt) route comparison switcher */}
              {hasAlternativePlan && altPlan && (
                <div
                  className="plan-variant-bar"
                  role="group"
                  aria-label="Compare run-out routes"
                  data-testid="plan-variant-bar"
                >
                  <button
                    type="button"
                    className={`plan-variant-btn ${!useAltPlan ? 'active' : ''}`}
                    aria-pressed={!useAltPlan}
                    onClick={() => {
                      stopPlayback()
                      setPlanChoice('primary')
                      setActiveStepIndex(0)
                    }}
                    data-testid="plan-variant-primary"
                  >
                    <span className="plan-variant-title">Plan 1 (Best)</span>
                    <span className="plan-variant-meta">
                      {primaryFullPlan.length >= totalObjectBalls
                        ? `Clears all ${totalObjectBalls}`
                        : `${primaryFullPlan.length}/${totalObjectBalls} balls`}
                      {primarySummary ? ` · ${primarySummary}` : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`plan-variant-btn ${useAltPlan ? 'active' : ''}`}
                    aria-pressed={useAltPlan}
                    onClick={() => {
                      stopPlayback()
                      setPlanChoice('alternative')
                      setActiveStepIndex(0)
                    }}
                    data-testid="plan-variant-alt"
                  >
                    <span className="plan-variant-title">Plan 2 (Alt)</span>
                    <span className="plan-variant-meta">
                      {altPlan.fullPlan.length >= totalObjectBalls
                        ? `Clears all ${totalObjectBalls}`
                        : `${altPlan.fullPlan.length}/${totalObjectBalls} balls`}
                      {altPlan.summary ? ` · ${altPlan.summary}` : ''}
                    </span>
                  </button>
                </div>
              )}

              {/* Full-table run-out card stepper (Shot 1 .. Shot N) */}
              {fullPlan.length > 1 && (
                <div className="runout-stepper" data-testid="runout-stepper">
                  <div className="runout-stepper-top">
                    <div>
                      <span className="runout-counter" data-testid="runout-counter">
                        Shot {clampedStepIdx + 1} of {fullPlan.length}
                      </span>
                      <div className="runout-summary-badge" data-testid="runout-summary">
                        {activeStalledBallId === null && fullPlan.length >= totalObjectBalls
                          ? `Clears all ${totalObjectBalls} balls`
                          : `${fullPlan.length} of ${totalObjectBalls} balls`}
                        {` · ${totalPlanRails} cue rail${totalPlanRails === 1 ? '' : 's'} total`}
                      </div>
                    </div>
                    <div className="toolbar-group">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={clampedStepIdx === 0}
                        onClick={() => {
                          stopPlayback()
                          setActiveStepIndex((i) => Math.max(0, i - 1))
                        }}
                        data-testid="plan-prev-btn"
                      >
                        ← Prev
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={clampedStepIdx >= fullPlan.length - 1}
                        onClick={() => {
                          stopPlayback()
                          setActiveStepIndex((i) => Math.min(fullPlan.length - 1, i + 1))
                        }}
                        data-testid="plan-next-btn"
                      >
                        Next →
                      </button>
                    </div>
                  </div>

                  <div className="runout-pills" role="tablist" aria-label="Planned shots">
                    {fullPlan.map((step, idx) => (
                      <button
                        key={`pill-${step.ballId}-${idx}`}
                        type="button"
                        role="tab"
                        aria-selected={idx === clampedStepIdx}
                        className={`runout-pill ${idx === clampedStepIdx ? 'active' : ''}`}
                        onClick={() => {
                          stopPlayback()
                          setActiveStepIndex(idx)
                        }}
                        data-testid={`plan-pill-${idx}`}
                      >
                        {step.ballId}
                      </button>
                    ))}
                    {activeStalledBallId !== null && (
                      <span
                        className="runout-pill stalled"
                        title={`No clean direct pot found when reaching the ${activeStalledBallId}-ball`}
                        data-testid="plan-stalled-pill"
                      >
                        {activeStalledBallId} ⚠
                      </span>
                    )}
                  </div>
                </div>
              )}

              <div
                className={`rec-badge rec-badge-${activeOption ? activeOption.id : recommendation.kind}`}
                data-testid="rec-kind"
              >
                {isPreviewingFutureShot
                  ? `${useAltPlan ? 'Plan 2 · ' : ''}Planned Shot ${clampedStepIdx + 1}`
                  : activeOption
                    ? activeOption.badgeLabel
                    : recommendation.isBallInHand
                      ? recommendation.kind === 'bank-1-rail'
                        ? 'Ball in hand · 1-rail bank (approx.)'
                        : useAltPlan
                          ? 'Plan 2 · Ball in hand'
                          : 'Ball in hand'
                      : recommendation.kind === 'direct-pot'
                        ? useAltPlan
                          ? 'Plan 2 · Alternative route'
                          : 'Recommended pot'
                        : recommendation.kind === 'bank-1-rail'
                          ? '1-rail bank (approximate)'
                          : recommendation.kind === 'kick-1-rail'
                            ? '1-rail kick (approximate)'
                            : recommendation.kind === 'kick-2-rail'
                              ? '2-rail kick (approximate)'
                              : recommendation.kind === 'legal-hit-only'
                                ? 'Legal hit only'
                                : 'No shot found'}
              </div>

              <h3 className="rec-headline" data-testid="rec-headline">
                {displayedHeadline}
              </h3>

              <p className="rec-reason" data-testid="rec-reason">
                {displayedReason}
              </p>

              {displayedStrike && (
                <SpinPowerDisplay
                  strike={displayedStrike}
                  contactState={displayedContactState}
                />
              )}

              {/* Animated shot playback & Sandbox tweak bar */}
              {displayedStrike && (
                <div className="playback-controls-bar" data-testid="playback-controls-bar">
                  <button
                    type="button"
                    className={`btn btn-sm ${playbackState && !playbackState.isFullRunout ? 'btn-danger' : 'btn-primary'}`}
                    onClick={handlePlayCurrentShot}
                    data-testid="play-shot-btn"
                  >
                    {playbackState && !playbackState.isFullRunout ? '⏹ Stop' : '▶ Play shot'}
                  </button>
                  {fullPlan.length > 1 && (
                    <button
                      type="button"
                      className={`btn btn-sm ${playbackState?.isFullRunout ? 'btn-danger' : 'btn-secondary'}`}
                      onClick={handlePlayFullRunout}
                      data-testid="play-runout-btn"
                    >
                      {playbackState?.isFullRunout
                        ? '⏹ Stop run-out'
                        : `▶ Play all ${fullPlan.length}`}
                    </button>
                  )}
                  <button
                    type="button"
                    className={`btn btn-sm ${playbackSpeed === 0.5 ? 'btn-bih-active' : 'btn-ghost'}`}
                    onClick={() => setPlaybackSpeed((s) => (s === 1 ? 0.5 : 1))}
                    aria-pressed={playbackSpeed === 0.5}
                    title="Toggle 0.5x slow-motion playback"
                    data-testid="playback-speed-btn"
                  >
                    {playbackSpeed === 0.5 ? '0.5×' : '1×'}
                  </button>
                  {cueBall && !isPreviewingFutureShot && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={handleTweakRecommendedInSandbox}
                      data-testid="tweak-shot-btn"
                    >
                      Tweak shot →
                    </button>
                  )}
                </div>
              )}

              {activeStalledBallId !== null && (
                <p className="alert-warn" data-testid="stalled-warning">
                  Run-out warning: no clean direct pot was found once reaching the{' '}
                  <strong>{activeStalledBallId}-ball</strong>. Watch your speed and angle earlier in
                  the sequence.
                </p>
              )}

              {/* Post-shot progression buttons (after you try Shot 1 on the real table) */}
              {(!activeOption || activeOption.isPot) &&
                (recommendation.kind === 'direct-pot' || recommendation.kind === 'bank-1-rail') &&
                fullPlan.length > 0 && (
                  <div className="after-shot-box" data-testid="after-shot-box">
                    <h4>After you shoot Shot 1</h4>
                    <div className="after-shot-actions">
                      {recommendation.isBallInHand && recommendation.recommendedCuePosition && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={handleLockCueBallHere}
                          data-testid="lock-bih-cue-btn"
                        >
                          Place cue ball here
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={handleMadeAsPlanned}
                        data-testid="made-as-planned-btn"
                      >
                        ✓ Made it (as planned)
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={handleMadeMoveCueBall}
                        data-testid="made-move-cue-btn"
                      >
                        ✓ Made it (move cue ball)
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={handleMissedAdjustTable}
                        data-testid="missed-adjust-btn"
                      >
                        ✗ Missed / adjust
                      </button>
                    </div>
                  </div>
                )}

              <div className="legend-box">
                <div className="legend-item">
                  <span className="legend-swatch swatch-ob" /> Object ball path
                </div>
                <div className="legend-item">
                  <span className="legend-swatch swatch-cb" /> Cue ball path (dotted)
                </div>
                <div className="legend-item">
                  <span className="legend-swatch swatch-zone" /> Approximate landing area
                </div>
                <div className="legend-item">
                  <span className="legend-swatch swatch-ghost" /> Ghost ball aim point
                </div>
                <div className="legend-item">
                  <span className="legend-swatch swatch-tangent" /> 90° tangent line
                </div>
              </div>

              <p className="approx-note">
                Paths are approximate. Real cloth speed, humidity, and cue deflection vary by table.
              </p>
            </div>
          )}
        </div>
      </aside>
    </section>
  )
}
