import React, { useEffect, useRef, useState } from 'react'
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
  type Layout,
  type Point,
  type SavedLayout,
} from '../table'
import { recommendShotAsync } from './client'
import { pocketLabel } from './geometry'
import { formatRouteSummary } from './planSummary'
import { ShotOverlay } from './ShotOverlay'
import type { ShotOptionKind, ShotRecommendation } from './types'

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

  const tableSvgRef = useRef<SVGSVGElement | null>(null)
  const activeSearchIdRef = useRef(0)
  const lastAppliedExternalVersionRef = useRef(0)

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

  const isOptionSafetyOrBank = Boolean(activeOption && activeOption.id !== 'tough-cut')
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

  // Table displays the real editable layout on normal Shot 1, or the simulated layout when previewing Shot 2+ or a Ball-in-Hand suggestion
  const displayedLayout =
    isPreviewingFutureShot || isPreviewingBallInHand ? activePlanStep.layoutBefore : layout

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
  }, [externalLayout, externalLayoutVersion, externalAutoSuggest, onConsumeExternalLayout])

  const commitLayout = (next: Layout) => {
    setHistory((prev) => pushLayout(prev, next))
    setRecommendation(null)
    setPlanChoice('primary')
    setActiveStepIndex(0)
    setSearchError(null)
  }

  const handleLiveChange = (next: Layout) => {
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
    setHistory((prev) => undoLayout(prev))
    setRecommendation(null)
    setPlanChoice('primary')
    setActiveStepIndex(0)
    setAdjustPrompt(null)
  }

  const handleRedo = () => {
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

  const runSearchForLayout = async (targetLayout: Layout, useBallInHand = false) => {
    const searchId = ++activeSearchIdRef.current
    setIsSearching(true)
    setSearchError(null)
    setAdjustPrompt(null)
    try {
      const rec = await recommendShotAsync(targetLayout, { ballInHand: useBallInHand })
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
  }

  const handleSuggestShot = () => {
    void runSearchForLayout(layout, ballInHand)
  }

  const handleToggleBallInHand = () => {
    setBallInHand((prev) => !prev)
    setRecommendation(null)
    setPlanChoice('primary')
    setActiveStepIndex(0)
    setAdjustPrompt(null)
  }

  const handleLockCueBallHere = () => {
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
              className="btn btn-secondary"
              onClick={onOpenPhotoTracer}
              data-testid="open-photo-tracer-btn"
            >
              Trace photo
            </button>
          </div>

          <div className="toolbar-group">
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

        {isPreviewingFutureShot && (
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
          readOnly={isPreviewingFutureShot}
          onChangeLive={handleLiveChange}
          onCommit={commitLayout}
          onRemoveBall={handleRemoveBall}
          selectedBallId={isPreviewingFutureShot ? null : selectedBallId}
          onSelectBall={setSelectedBallId}
          underlay={
            <ShotOverlay
              recommendation={recommendation}
              activeStepIndex={clampedStepIdx}
              planOverride={useAltPlan ? fullPlan : null}
              optionOverride={activeOption}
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
          <h2>Shot Recommendation</h2>

          {searchError && (
            <p className="alert-error" role="alert">
              {searchError}
            </p>
          )}

          {!recommendation && !isSearching && (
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

          {isSearching && (
            <div className="loading-state" role="status">
              <p>Running physics simulation…</p>
              <p className="muted-text">
                Checking pockets, throw, spin, scratch risk, and full-table run-out sequence.
              </p>
            </div>
          )}

          {recommendation && !isSearching && (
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
                        onClick={() => setActiveStepIndex((i) => Math.max(0, i - 1))}
                        data-testid="plan-prev-btn"
                      >
                        ← Prev
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={clampedStepIdx >= fullPlan.length - 1}
                        onClick={() =>
                          setActiveStepIndex((i) => Math.min(fullPlan.length - 1, i + 1))
                        }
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
                        onClick={() => setActiveStepIndex(idx)}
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
