import React, { useEffect, useMemo, useState } from 'react'
import { PoolTable, SpinPowerDisplay, type Layout } from '../table'
import { DrillEditor } from './DrillEditor'
import { DrillNotesOverlay, DrillUnderlay } from './DrillOverlay'
import {
  addLocalAttempt,
  buildExportBundle,
  createEmptyDrill,
  deleteLocalAttempt,
  deleteLocalDrill,
  duplicateDrillRecord,
  filterDrills,
  importBundleLocally,
  listLocalAttempts,
  listLocalDrills,
  parseDrillImportJson,
  saveLocalDrill,
} from './storage'
import type { Drill, DrillAttempt, DrillDifficulty } from './types'

export interface DrillPlannerProps {
  onOpenInShotHelper: (layout: Layout) => void
  /** Optional cloud mode hooks (when signed in to Supabase club) */
  cloudUser?: {
    id: string
    name: string
    isAdmin: boolean
  } | null
  cloudDrills?: Drill[]
  cloudAttempts?: DrillAttempt[]
  onCloudSaveDrill?: (drill: Drill) => Promise<void>
  onCloudDeleteDrill?: (drillId: string) => Promise<void>
  onCloudToggleFavourite?: (drillId: string, nextFav: boolean) => Promise<void>
  onCloudAddAttempt?: (drillId: string, date: string, successes: number, tries: number, note: string) => Promise<void>
  onCloudDeleteAttempt?: (attemptId: string) => Promise<void>
  onCloudExportAdminBackup?: () => Promise<void>
}

export const DrillPlanner: React.FC<DrillPlannerProps> = ({
  onOpenInShotHelper,
  cloudUser = null,
  cloudDrills,
  cloudAttempts,
  onCloudSaveDrill,
  onCloudDeleteDrill,
  onCloudToggleFavourite,
  onCloudAddAttempt,
  onCloudDeleteAttempt,
  onCloudExportAdminBackup,
}) => {
  const isCloudMode = Boolean(cloudUser && cloudDrills)

  const [localDrills, setLocalDrills] = useState<Drill[]>([])
  const [localAttempts, setLocalAttempts] = useState<DrillAttempt[]>([])
  const [loading, setLoading] = useState(true)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editingDrill, setEditingDrill] = useState<Drill | null>(null)

  // Search & filter state
  const [query, setQuery] = useState('')
  const [difficultyFilter, setDifficultyFilter] = useState<DrillDifficulty | 'all'>('all')
  const [tagFilter, setTagFilter] = useState('')
  const [favouritesOnly, setFavouritesOnly] = useState(false)

  // Attempt form state
  const [attemptDate, setAttemptDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [attemptSuccesses, setAttemptSuccesses] = useState(7)
  const [attemptTries, setAttemptTries] = useState(10)
  const [attemptNote, setAttemptNote] = useState('')

  // Import/export feedback
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const reloadLocal = async () => {
    const [d, a] = await Promise.all([listLocalDrills(), listLocalAttempts()])
    setLocalDrills(d)
    setLocalAttempts(a)
    setLoading(false)
  }

  useEffect(() => {
    void reloadLocal()
  }, [])

  const drills = useMemo(
    () => (isCloudMode ? (cloudDrills ?? []) : localDrills),
    [isCloudMode, cloudDrills, localDrills],
  )
  const attempts = useMemo(
    () => (isCloudMode ? (cloudAttempts ?? []) : localAttempts),
    [isCloudMode, cloudAttempts, localAttempts],
  )

  const allTags = useMemo(() => {
    const set = new Set<string>()
    for (const d of drills) {
      for (const t of d.tags) set.add(t)
    }
    return Array.from(set).sort()
  }, [drills])

  const filteredDrills = useMemo(
    () =>
      filterDrills(drills, {
        query,
        difficulty: difficultyFilter,
        tag: tagFilter,
        favouritesOnly,
      }),
    [drills, query, difficultyFilter, tagFilter, favouritesOnly],
  )

  const activeDrill = useMemo(() => {
    if (selectedId) {
      const found = drills.find((d) => d.id === selectedId)
      if (found) return found
    }
    return filteredDrills[0] ?? drills[0] ?? null
  }, [drills, filteredDrills, selectedId])

  const activeAttempts = useMemo(() => {
    if (!activeDrill) return []
    return attempts.filter((a) => a.drillId === activeDrill.id)
  }, [attempts, activeDrill])

  const canEditDrill = (drill: Drill): boolean => {
    if (!isCloudMode) return true
    return Boolean(cloudUser && drill.ownerId === cloudUser.id)
  }

  const canDeleteDrill = (drill: Drill): boolean => {
    if (!isCloudMode) return true
    return Boolean(cloudUser && (drill.ownerId === cloudUser.id || cloudUser.isAdmin))
  }

  const handleSaveDrill = async (drill: Drill) => {
    setErrorMessage(null)
    if (isCloudMode && onCloudSaveDrill) {
      await onCloudSaveDrill(drill)
    } else {
      await saveLocalDrill(drill)
      await reloadLocal()
    }
    setSelectedId(drill.id)
    setEditingDrill(null)
    setStatusMessage(`Saved "${drill.name}".`)
  }

  const handleDuplicate = async (source: Drill) => {
    const copy = duplicateDrillRecord(source)
    if (isCloudMode && cloudUser) {
      copy.ownerId = cloudUser.id
      copy.ownerName = cloudUser.name
    }
    await handleSaveDrill(copy)
    setStatusMessage(`Created your copy "${copy.name}".`)
  }

  const handleDelete = async (drill: Drill) => {
    setErrorMessage(null)
    if (isCloudMode && onCloudDeleteDrill) {
      await onCloudDeleteDrill(drill.id)
    } else {
      await deleteLocalDrill(drill.id)
      await reloadLocal()
    }
    if (selectedId === drill.id) setSelectedId(null)
    setStatusMessage(`Deleted "${drill.name}".`)
  }

  const handleToggleFavourite = async (drill: Drill) => {
    const nextFav = !drill.isFavourite
    if (isCloudMode && onCloudToggleFavourite) {
      await onCloudToggleFavourite(drill.id, nextFav)
    } else {
      await saveLocalDrill({ ...drill, isFavourite: nextFav })
      await reloadLocal()
    }
  }

  const handleLogAttempt = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activeDrill) return
    setErrorMessage(null)
    if (isCloudMode && onCloudAddAttempt) {
      await onCloudAddAttempt(
        activeDrill.id,
        attemptDate,
        attemptSuccesses,
        attemptTries,
        attemptNote,
      )
    } else {
      await addLocalAttempt(
        activeDrill.id,
        attemptDate,
        attemptSuccesses,
        attemptTries,
        attemptNote,
      )
      await reloadLocal()
    }
    setAttemptNote('')
    setStatusMessage('Practice attempt logged.')
  }

  const handleDeleteAttempt = async (attemptId: string) => {
    if (isCloudMode && onCloudDeleteAttempt) {
      await onCloudDeleteAttempt(attemptId)
    } else {
      await deleteLocalAttempt(attemptId)
      await reloadLocal()
    }
  }

  const handleExportOwn = () => {
    const ownDrills = isCloudMode && cloudUser
      ? drills.filter((d) => d.ownerId === cloudUser.id)
      : drills
    const ownDrillIds = new Set(ownDrills.map((d) => d.id))
    const ownAttempts = attempts.filter((a) => ownDrillIds.has(a.drillId))
    const bundle = buildExportBundle(ownDrills, ownAttempts, true)
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `pool-drills-export-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    setStatusMessage(`Exported ${ownDrills.length} drills and ${ownAttempts.length} attempt logs.`)
  }

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setErrorMessage(null)
    setStatusMessage(null)
    try {
      const text = await file.text()
      const result = parseDrillImportJson(text)
      if (!result.valid && result.drills.length === 0) {
        setErrorMessage(`Import failed: ${result.errors.join(' ')}`)
        return
      }

      if (isCloudMode && onCloudSaveDrill && cloudUser) {
        for (const d of result.drills) {
          await onCloudSaveDrill({ ...d, ownerId: cloudUser.id, visibility: 'private' })
        }
        setStatusMessage(`Imported ${result.drills.length} drills to your account.`)
      } else {
        const res = await importBundleLocally(result)
        await reloadLocal()
        setStatusMessage(
          `Imported ${res.importedDrills} drills and ${res.importedAttempts} attempt logs.` +
            (result.errors.length > 0 ? ` (${result.errors.length} skipped)` : ''),
        )
      }
    } catch {
      setErrorMessage('Could not read the selected import file.')
    }
  }

  if (editingDrill) {
    return (
      <DrillEditor
        initialDrill={editingDrill}
        canSetPublic={isCloudMode}
        onSave={handleSaveDrill}
        onCancel={() => setEditingDrill(null)}
      />
    )
  }

  return (
    <section className="drill-planner-layout" aria-label="Drill planner">
      {/* Left sidebar: search, filters, list */}
      <aside className="drill-list-column">
        <div className="card">
          <div className="drill-list-header">
            <h2>Drills ({filteredDrills.length})</h2>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setEditingDrill(createEmptyDrill())}
              data-testid="new-drill-btn"
            >
              + New drill
            </button>
          </div>

          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search drills, notes, tags…"
            className="text-input"
            aria-label="Search drills"
            data-testid="drill-search-input"
          />

          <div className="filter-row">
            <select
              value={difficultyFilter}
              onChange={(e) => setDifficultyFilter(e.target.value as DrillDifficulty | 'all')}
              className="text-input text-input-sm"
              aria-label="Filter by difficulty"
              data-testid="drill-filter-difficulty"
            >
              <option value="all">All levels</option>
              <option value="beginner">Beginner</option>
              <option value="intermediate">Intermediate</option>
              <option value="advanced">Advanced</option>
            </select>

            <select
              value={tagFilter}
              onChange={(e) => setTagFilter(e.target.value)}
              className="text-input text-input-sm"
              aria-label="Filter by tag"
              data-testid="drill-filter-tag"
            >
              <option value="">All tags</option>
              {allTags.map((t) => (
                <option key={t} value={t}>
                  #{t}
                </option>
              ))}
            </select>
          </div>

          <label className="checkbox-label" style={{ marginTop: '0.5rem' }}>
            <input
              type="checkbox"
              checked={favouritesOnly}
              onChange={(e) => setFavouritesOnly(e.target.checked)}
              data-testid="drill-filter-favourites"
            />
            Favourites only
          </label>

          <div className="import-export-bar">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleExportOwn}
              data-testid="export-drills-btn"
            >
              Export JSON
            </button>
            <label className="btn btn-secondary btn-sm file-btn">
              Import JSON
              <input
                type="file"
                accept="application/json,.json"
                onChange={handleImportFile}
                className="sr-only"
                data-testid="import-drills-input"
              />
            </label>
            {isCloudMode && cloudUser?.isAdmin && onCloudExportAdminBackup && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={onCloudExportAdminBackup}
                title="Admin backup exports all club drills including private drills"
              >
                Admin full backup
              </button>
            )}
          </div>

          {statusMessage && (
            <p className="alert-success" role="status" data-testid="drill-status-msg">
              {statusMessage}
            </p>
          )}
          {errorMessage && (
            <p className="alert-error" role="alert" data-testid="drill-error-msg">
              {errorMessage}
            </p>
          )}

          {loading ? (
            <p className="muted-text">Loading drills…</p>
          ) : filteredDrills.length === 0 ? (
            <p className="muted-text">No drills match your filters.</p>
          ) : (
            <ul className="drill-list" data-testid="drill-list">
              {filteredDrills.map((d) => {
                const isActive = activeDrill?.id === d.id
                return (
                  <li key={d.id}>
                    <button
                      type="button"
                      className={`drill-list-item ${isActive ? 'active' : ''}`}
                      onClick={() => setSelectedId(d.id)}
                      data-testid={`drill-item-${d.id}`}
                    >
                      <div className="drill-item-top">
                        <span className="drill-item-name">{d.name}</span>
                        {d.isFavourite && <span className="fav-star" aria-label="Favourite">★</span>}
                      </div>
                      <div className="drill-item-meta">
                        <span className={`pill pill-${d.difficulty}`}>{d.difficulty}</span>
                        <span className="muted-text">
                          Goal {d.goal.targetSuccesses}/{d.goal.outOfTries}
                        </span>
                        {isCloudMode && (
                          <span className="pill pill-vis">
                            {d.visibility === 'public' ? 'Club' : 'Private'}
                          </span>
                        )}
                      </div>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </aside>

      {/* Main content: selected drill viewer, table drawing, attempt log, reference images */}
      <div className="drill-detail-column">
        {!activeDrill ? (
          <div className="card empty-state">
            <p>Select a drill or create a new one to start practising.</p>
          </div>
        ) : (
          <div className="drill-detail-stack" data-testid="drill-detail">
            <div className="card">
              <div className="drill-detail-header">
                <div>
                  <h2 data-testid="drill-detail-title">{activeDrill.name}</h2>
                  <div className="drill-badges-row">
                    <span className={`pill pill-${activeDrill.difficulty}`}>
                      {activeDrill.difficulty}
                    </span>
                    <span className="pill pill-goal">
                      Goal: {activeDrill.goal.targetSuccesses} out of {activeDrill.goal.outOfTries}
                    </span>
                    {activeDrill.tags.map((t) => (
                      <span key={t} className="pill pill-tag">
                        #{t}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="toolbar-group">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => onOpenInShotHelper(activeDrill.layout)}
                    data-testid="open-in-shot-helper-btn"
                  >
                    Open in Shot Helper
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => handleToggleFavourite(activeDrill)}
                    data-testid="toggle-favourite-btn"
                  >
                    {activeDrill.isFavourite ? '★ Favourited' : '☆ Favourite'}
                  </button>
                  {canEditDrill(activeDrill) && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setEditingDrill(activeDrill)}
                      data-testid="edit-drill-btn"
                    >
                      Edit
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => handleDuplicate(activeDrill)}
                    data-testid="duplicate-drill-btn"
                  >
                    {canEditDrill(activeDrill) ? 'Duplicate' : 'Make my copy'}
                  </button>
                  {canDeleteDrill(activeDrill) && (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => handleDelete(activeDrill)}
                      data-testid="delete-drill-btn"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>

              {/* Drawing is ALWAYS the main content */}
              <PoolTable
                layout={activeDrill.layout}
                readOnly
                underlay={
                  <DrillUnderlay
                    paths={activeDrill.paths}
                    targetZones={activeDrill.targetZones}
                  />
                }
                overlay={<DrillNotesOverlay notes={activeDrill.notes} />}
                ariaLabel={`Drill diagram for ${activeDrill.name}`}
              />

              <div className="drill-info-grid">
                <div>
                  <h3>Instructions</h3>
                  <p className="drill-instructions">
                    {activeDrill.instructions || 'No written instructions added.'}
                  </p>
                </div>

                {activeDrill.strike && (
                  <div>
                    <h3>Suggested Spin &amp; Power</h3>
                    <SpinPowerDisplay strike={activeDrill.strike} compact />
                  </div>
                )}
              </div>
            </div>

            {/* Practice attempt logger + history (private to the user) */}
            <div className="card" data-testid="attempts-section">
              <h3>Practice Attempts</h3>
              <form onSubmit={handleLogAttempt} className="attempt-form">
                <label className="field-label">
                  Date
                  <input
                    type="date"
                    value={attemptDate}
                    onChange={(e) => setAttemptDate(e.target.value)}
                    className="text-input text-input-sm"
                    required
                    data-testid="attempt-date-input"
                  />
                </label>
                <label className="field-label">
                  Successes
                  <input
                    type="number"
                    min={0}
                    max={attemptTries}
                    value={attemptSuccesses}
                    onChange={(e) => setAttemptSuccesses(Number(e.target.value))}
                    className="text-input text-input-sm"
                    required
                    data-testid="attempt-successes-input"
                  />
                </label>
                <label className="field-label">
                  Out of tries
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={attemptTries}
                    onChange={(e) => setAttemptTries(Number(e.target.value))}
                    className="text-input text-input-sm"
                    required
                    data-testid="attempt-tries-input"
                  />
                </label>
                <label className="field-label attempt-note-field">
                  Note (optional)
                  <input
                    type="text"
                    value={attemptNote}
                    onChange={(e) => setAttemptNote(e.target.value)}
                    placeholder="e.g. Cue ball drifted slightly long"
                    className="text-input text-input-sm"
                    data-testid="attempt-note-input"
                  />
                </label>
                <button type="submit" className="btn btn-primary btn-sm" data-testid="log-attempt-btn">
                  Log attempt
                </button>
              </form>

              {activeAttempts.length === 0 ? (
                <p className="muted-text" style={{ marginTop: '0.75rem' }}>
                  No practice attempts logged for this drill yet.
                </p>
              ) : (
                <ul className="attempts-list" data-testid="attempts-list">
                  {activeAttempts.map((a) => {
                    const metGoal =
                      a.successes / a.tries >=
                      activeDrill.goal.targetSuccesses / activeDrill.goal.outOfTries
                    return (
                      <li key={a.id} className="attempt-row">
                        <span className="attempt-date">{a.date}</span>
                        <span className={`attempt-score ${metGoal ? 'met-goal' : ''}`}>
                          {a.successes} / {a.tries} {metGoal ? '✓' : ''}
                        </span>
                        <span className="attempt-note">{a.note || '—'}</span>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => handleDeleteAttempt(a.id)}
                          aria-label="Delete attempt"
                        >
                          ×
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>

            {/* Extra reference images shown BELOW the drill */}
            {activeDrill.referenceImages.length > 0 && (
              <div className="card" data-testid="reference-images-section">
                <h3>Extra Reference Images</h3>
                <div className="ref-gallery">
                  {activeDrill.referenceImages.map((img) => (
                    <figure key={img.id} className="ref-figure">
                      <img src={img.dataUrl} alt={img.caption || 'Reference photo'} />
                      {img.caption && <figcaption>{img.caption}</figcaption>}
                    </figure>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
