import React, { useEffect, useRef, useState } from 'react'
import {
  BallTray,
  PoolTable,
  SpinPowerDisplay,
  createLayoutHistory,
  createSavedLayoutRecord,
  getCueBall,
  getLowestObjectBall,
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
import { ShotOverlay } from './ShotOverlay'
import type { ShotRecommendation } from './types'

export interface ShotHelperProps {
  /** Initial layout passed in (e.g., from a drill's "Open in Shot Helper" or Photo Tracing) */
  externalLayout: Layout | null
  externalLayoutVersion: number
  onOpenPhotoTracer: () => void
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
  externalLayout,
  externalLayoutVersion,
  onOpenPhotoTracer,
}) => {
  const [history, setHistory] = useState(() => createLayoutHistory(DEFAULT_SHOT_LAYOUT))
  const [selectedBallId, setSelectedBallId] = useState<BallId | null>(null)
  const [recommendation, setRecommendation] = useState<ShotRecommendation | null>(null)
  const [isSearching, setIsSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [savedLayouts, setSavedLayouts] = useState<SavedLayout[]>(() => loadSavedLayouts())
  const [saveName, setSaveName] = useState('')
  const [showSavedPanel, setShowSavedPanel] = useState(false)

  const tableSvgRef = useRef<SVGSVGElement | null>(null)
  const activeSearchIdRef = useRef(0)

  const layout = history.present
  const cueBall = getCueBall(layout)
  const lowestBall = getLowestObjectBall(layout)

  // Accept layout pushed in from a Drill or Photo Tracer
  useEffect(() => {
    if (externalLayout && externalLayoutVersion > 0) {
      setHistory((prev) => pushLayout(prev, externalLayout))
      setRecommendation(null)
      setSearchError(null)
    }
  }, [externalLayout, externalLayoutVersion])

  const commitLayout = (next: Layout) => {
    setHistory((prev) => pushLayout(prev, next))
    setRecommendation(null)
    setSearchError(null)
  }

  const handleLiveChange = (next: Layout) => {
    setHistory((prev) => replacePresentLayout(prev, next))
    setRecommendation(null)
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
  }

  const handleRedo = () => {
    setHistory((prev) => redoLayout(prev))
    setRecommendation(null)
  }

  const handleClear = () => {
    commitLayout({ balls: [] })
    setSelectedBallId(null)
  }

  const handleSuggestShot = async () => {
    const searchId = ++activeSearchIdRef.current
    setIsSearching(true)
    setSearchError(null)
    try {
      const rec = await recommendShotAsync(layout)
      if (activeSearchIdRef.current !== searchId) return
      setRecommendation(rec)
    } catch (err) {
      if (activeSearchIdRef.current !== searchId) return
      setSearchError(err instanceof Error ? err.message : 'Could not calculate shot')
    } finally {
      if (activeSearchIdRef.current === searchId) {
        setIsSearching(false)
      }
    }
  }

  const handleSaveCurrentLayout = (e: React.FormEvent) => {
    e.preventDefault()
    if (layout.balls.length === 0) return
    const record = createSavedLayoutRecord(saveName || `Table (${layout.balls.length} balls)`, layout)
    const next = [record, ...savedLayouts]
    setSavedLayouts(next)
    saveSavedLayouts(next)
    setSaveName('')
  }

  const handleLoadSavedLayout = (saved: SavedLayout) => {
    commitLayout(saved.layout)
    setShowSavedPanel(false)
  }

  const handleDeleteSavedLayout = (id: string) => {
    const next = savedLayouts.filter((s) => s.id !== id)
    setSavedLayouts(next)
    saveSavedLayouts(next)
  }

  return (
    <section className="shot-helper-layout" aria-label="Shot helper">
      <div className="table-column">
        <div className="toolbar">
          <div className="toolbar-group">
            <button
              type="button"
              className="btn btn-primary btn-lg"
              onClick={handleSuggestShot}
              disabled={isSearching || !cueBall || !lowestBall}
              data-testid="suggest-shot-btn"
            >
              {isSearching ? 'Calculating…' : 'Suggest a shot'}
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
              Saved ({savedLayouts.length})
            </button>
          </div>
        </div>

        <PoolTable
          layout={layout}
          svgRef={tableSvgRef}
          onChangeLive={handleLiveChange}
          onCommit={commitLayout}
          onRemoveBall={handleRemoveBall}
          selectedBallId={selectedBallId}
          onSelectBall={setSelectedBallId}
          underlay={<ShotOverlay recommendation={recommendation} />}
          ariaLabel="Shot helper 9-foot pool table"
        />

        <div className="tray-bar">
          <BallTray
            layout={layout}
            tableSvgRef={tableSvgRef}
            onPlaceBall={handlePlaceBall}
            onRemoveBall={handleRemoveBall}
          />
          <p className="helper-hint">
            Drag or tap balls to place them. Drag a ball off the table or tap it in the tray to
            remove. Lowest ball on table:{' '}
            <strong>{lowestBall ? `${lowestBall.id}-ball` : 'none'}</strong>.
          </p>
        </div>

        {showSavedPanel && (
          <div className="card saved-layouts-panel" data-testid="saved-layouts-panel">
            <h3>Saved layouts</h3>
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
            {savedLayouts.length === 0 ? (
              <p className="muted-text">No saved layouts yet.</p>
            ) : (
              <ul className="saved-layouts-list">
                {savedLayouts.map((s) => (
                  <li key={s.id} className="saved-layout-item">
                    <span>
                      <strong>{s.name}</strong> ({s.layout.balls.length} balls)
                    </span>
                    <div className="toolbar-group">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleLoadSavedLayout(s)}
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
                first. If you miss your planned position, drag the cue ball to where it landed and
                ask again.
              </p>
            </div>
          )}

          {isSearching && (
            <div className="loading-state" role="status">
              <p>Running physics simulation…</p>
              <p className="muted-text">Checking pockets, throw, spin, scratch risk, and next-ball position.</p>
            </div>
          )}

          {recommendation && !isSearching && (
            <div className="recommendation-body">
              <div className={`rec-badge rec-badge-${recommendation.kind}`} data-testid="rec-kind">
                {recommendation.kind === 'direct-pot' && 'Recommended pot'}
                {recommendation.kind === 'kick-1-rail' && '1-rail kick (approximate)'}
                {recommendation.kind === 'kick-2-rail' && '2-rail kick (approximate)'}
                {recommendation.kind === 'legal-hit-only' && 'Legal hit only'}
                {recommendation.kind === 'no-shot' && 'No shot found'}
              </div>

              <h3 className="rec-headline" data-testid="rec-headline">
                {recommendation.label}
              </h3>

              <p className="rec-reason" data-testid="rec-reason">
                {recommendation.reason}
              </p>

              {recommendation.strike && (
                <SpinPowerDisplay strike={recommendation.strike} />
              )}

              {recommendation.nextTwoBalls && recommendation.nextTwoBalls.length > 0 && (
                <div className="lookahead-summary" data-testid="lookahead-summary">
                  <h4>Next-ball plan (faded on table)</h4>
                  <ul>
                    {recommendation.nextTwoBalls.map((step, i) => (
                      <li key={`${step.ballId}-${i}`}>
                        Then play the <strong>{step.ballId}-ball</strong>
                        {step.pocketId ? ` (${step.pocketId.replace('-', ' ')})` : ''}
                      </li>
                    ))}
                  </ul>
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
