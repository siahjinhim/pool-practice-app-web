import React, { useRef, useState } from 'react'
import {
  BallTray,
  PoolTable,
  SpinPowerDisplay,
  createLayoutHistory,
  pushLayout,
  redoLayout,
  removeBall,
  replacePresentLayout,
  undoLayout,
  upsertBall,
  type BallId,
  type CueStrike,
  type Layout,
  type Point,
} from '../table'
import { DrillNotesOverlay, DrillUnderlay } from './DrillOverlay'
import { compressAndStripReferenceImage } from './imageUtils'
import type { Drill, DrillDifficulty, DrawnPath, TableNote, TargetZone } from './types'

type DrawTool = 'balls' | 'cue-dotted' | 'cue-solid' | 'object-solid' | 'object-dotted' | 'zone' | 'note'

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

export interface DrillEditorProps {
  initialDrill: Drill
  canSetPublic: boolean
  onSave: (drill: Drill) => Promise<void> | void
  onCancel: () => void
}

export const DrillEditor: React.FC<DrillEditorProps> = ({
  initialDrill,
  canSetPublic,
  onSave,
  onCancel,
}) => {
  const [name, setName] = useState(initialDrill.name)
  const [instructions, setInstructions] = useState(initialDrill.instructions)
  const [difficulty, setDifficulty] = useState<DrillDifficulty>(initialDrill.difficulty)
  const [tagsText, setTagsText] = useState(initialDrill.tags.join(', '))
  const [visibility, setVisibility] = useState(initialDrill.visibility)
  const [goalSuccesses, setGoalSuccesses] = useState(initialDrill.goal.targetSuccesses)
  const [goalTries, setGoalTries] = useState(initialDrill.goal.outOfTries)

  const [layoutHistory, setLayoutHistory] = useState(() =>
    createLayoutHistory(initialDrill.layout),
  )
  const [paths, setPaths] = useState<DrawnPath[]>(initialDrill.paths)
  const [targetZones, setTargetZones] = useState<TargetZone[]>(initialDrill.targetZones)
  const [notes, setNotes] = useState<TableNote[]>(initialDrill.notes)
  const [includeStrike, setIncludeStrike] = useState<boolean>(initialDrill.strike !== null)
  const [strike, setStrike] = useState<CueStrike>(
    initialDrill.strike ?? { tipsRight: 0, tipsHigh: 0, power: 4 },
  )
  const [referenceImages, setReferenceImages] = useState(initialDrill.referenceImages)

  const [tool, setTool] = useState<DrawTool>('balls')
  const [draftPoints, setDraftPoints] = useState<Point[]>([])
  const [zoneRadius, setZoneRadius] = useState(0.15)
  const [zoneLabel, setZoneLabel] = useState('Target')
  const [noteText, setNoteText] = useState('')
  const [imageCaption, setImageCaption] = useState('')
  const [imageError, setImageError] = useState<string | null>(null)
  const [uploadingImg, setUploadingImg] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const svgRef = useRef<SVGSVGElement | null>(null)
  const layout = layoutHistory.present

  // Has user drawn balls or paths? Reference images are only uploaded after the drill is drawn.
  const hasDrawing = layout.balls.length > 0 || paths.length > 0

  const commitLayout = (next: Layout) => {
    setLayoutHistory((prev) => pushLayout(prev, next))
  }

  const handlePlaceBall = (id: BallId, pos: Point) => {
    commitLayout(upsertBall(layout, id, pos))
  }

  const handleRemoveBall = (id: BallId) => {
    commitLayout(removeBall(layout, id))
  }

  const switchTool = (nextTool: DrawTool) => {
    if (draftPoints.length >= 2) {
      finishDraftPath()
    } else {
      setDraftPoints([])
    }
    setTool(nextTool)
  }

  const finishDraftPath = () => {
    if (draftPoints.length < 2) {
      setDraftPoints([])
      return
    }
    const kind: 'cue' | 'object' = tool.startsWith('cue') ? 'cue' : 'object'
    const style: 'solid' | 'dotted' = tool.endsWith('dotted') ? 'dotted' : 'solid'
    setPaths((prev) => [...prev, { id: uid('path'), kind, style, points: draftPoints }])
    setDraftPoints([])
  }

  const handleTablePointerDown = (pt: Point) => {
    if (tool === 'balls') return

    if (tool === 'zone') {
      setTargetZones((prev) => [
        ...prev,
        {
          id: uid('zone'),
          center: pt,
          radiusX: zoneRadius,
          radiusY: zoneRadius * 0.85,
          label: zoneLabel.trim() || undefined,
        },
      ])
      return
    }

    if (tool === 'note') {
      const txt = noteText.trim() || 'Note'
      setNotes((prev) => [...prev, { id: uid('note'), position: pt, text: txt }])
      setNoteText('')
      return
    }

    // Path tools: append point (allows straight lines and bends)
    setDraftPoints((prev) => [...prev, pt])
  }

  const handleReferenceImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setImageError(null)
    setUploadingImg(true)
    try {
      const compressed = await compressAndStripReferenceImage(file, imageCaption)
      setReferenceImages((prev) => [...prev, compressed])
      setImageCaption('')
    } catch (err) {
      setImageError(err instanceof Error ? err.message : 'Failed to process image')
    } finally {
      setUploadingImg(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) {
      setFormError('Please enter a drill name.')
      return
    }
    if (!hasDrawing) {
      setFormError('Please place at least one ball or draw a path on the table first.')
      return
    }

    // Commit any in-progress draft path with >= 2 points
    let finalPaths = paths
    if (draftPoints.length >= 2 && tool !== 'balls' && tool !== 'zone' && tool !== 'note') {
      const kind: 'cue' | 'object' = tool.startsWith('cue') ? 'cue' : 'object'
      const style: 'solid' | 'dotted' = tool.endsWith('dotted') ? 'dotted' : 'solid'
      finalPaths = [...paths, { id: uid('path'), kind, style, points: draftPoints }]
    }

    setFormError(null)
    setSaving(true)
    try {
      const tags = tagsText
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean)

      const safeTries = Math.max(1, Math.round(goalTries || 10))
      const safeSucc = Math.max(0, Math.min(safeTries, Math.round(goalSuccesses || 0)))

      const updated: Drill = {
        ...initialDrill,
        name: name.trim(),
        instructions: instructions.trim(),
        difficulty,
        tags,
        visibility: canSetPublic ? visibility : 'private',
        layout,
        paths: finalPaths,
        targetZones,
        notes,
        strike: includeStrike ? strike : null,
        goal: { targetSuccesses: safeSucc, outOfTries: safeTries },
        referenceImages,
        updatedAt: new Date().toISOString(),
      }
      await onSave(updated)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save drill')
    } finally {
      setSaving(false)
    }
  }

  const draftObj =
    draftPoints.length > 0 && (tool === 'cue-dotted' || tool === 'cue-solid' || tool === 'object-solid' || tool === 'object-dotted')
      ? {
          kind: (tool.startsWith('cue') ? 'cue' : 'object') as 'cue' | 'object',
          style: (tool.endsWith('dotted') ? 'dotted' : 'solid') as 'solid' | 'dotted',
          points: draftPoints,
        }
      : null

  return (
    <form onSubmit={handleSubmit} className="drill-editor" data-testid="drill-editor">
      <div className="editor-header">
        <h2>{initialDrill.name ? `Edit: ${initialDrill.name}` : 'New Drill'}</h2>
        <div className="toolbar-group">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving} data-testid="save-drill-btn">
            {saving ? 'Saving…' : 'Save drill'}
          </button>
        </div>
      </div>

      {formError && (
        <p className="alert-error" role="alert">
          {formError}
        </p>
      )}

      {/* Drawing toolbar */}
      <div className="draw-tools-bar" role="toolbar" aria-label="Drill drawing tools">
        {(
          [
            ['balls', 'Move balls'],
            ['cue-dotted', 'Cue path (dotted)'],
            ['cue-solid', 'Cue path (solid)'],
            ['object-solid', 'Object path (solid)'],
            ['object-dotted', 'Object path (dotted)'],
            ['zone', 'Target zone'],
            ['note', 'Table note'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`btn btn-sm ${tool === id ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => switchTool(id)}
            data-testid={`tool-${id}`}
          >
            {label}
          </button>
        ))}

        <div className="toolbar-group">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setLayoutHistory((h) => undoLayout(h))}
            disabled={layoutHistory.past.length === 0}
          >
            Undo
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setLayoutHistory((h) => redoLayout(h))}
            disabled={layoutHistory.future.length === 0}
          >
            Redo
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => commitLayout({ balls: [] })}
          >
            Clear balls
          </button>
        </div>
      </div>

      {/* Contextual sub-bar for active drawing tool */}
      {(tool === 'cue-dotted' || tool === 'cue-solid' || tool === 'object-solid' || tool === 'object-dotted') && (
        <div className="tool-subbar">
          <span>
            Tap points on the table to draw a line (tap multiple points for bends). Points placed:{' '}
            <strong>{draftPoints.length}</strong>
          </span>
          <div className="toolbar-group">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={draftPoints.length < 2}
              onClick={finishDraftPath}
              data-testid="finish-path-btn"
            >
              Finish line
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={draftPoints.length === 0}
              onClick={() => setDraftPoints([])}
            >
              Cancel line
            </button>
          </div>
        </div>
      )}

      {tool === 'zone' && (
        <div className="tool-subbar">
          <label className="inline-label">
            Label:
            <input
              type="text"
              value={zoneLabel}
              onChange={(e) => setZoneLabel(e.target.value)}
              className="text-input text-input-sm"
              placeholder="e.g. Stop here"
            />
          </label>
          <label className="inline-label">
            Size:
            <input
              type="range"
              min={0.07}
              max={0.32}
              step={0.01}
              value={zoneRadius}
              onChange={(e) => setZoneRadius(Number(e.target.value))}
            />
          </label>
          <span className="muted-text">Click on the table to place target zone.</span>
        </div>
      )}

      {tool === 'note' && (
        <div className="tool-subbar">
          <label className="inline-label">
            Note text:
            <input
              type="text"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              className="text-input text-input-sm"
              placeholder="e.g. Hit softly"
              data-testid="table-note-input"
            />
          </label>
          <span className="muted-text">Type text, then click on the table to place it.</span>
        </div>
      )}

      {/* Shared virtual table */}
      <PoolTable
        layout={layout}
        svgRef={svgRef}
        readOnly={tool !== 'balls'}
        onChangeLive={(next) => setLayoutHistory((prev) => replacePresentLayout(prev, next))}
        onCommit={commitLayout}
        onRemoveBall={handleRemoveBall}
        onTablePointerDown={handleTablePointerDown}
        cursorClass={tool !== 'balls' ? 'cursor-crosshair' : undefined}
        underlay={<DrillUnderlay paths={paths} targetZones={targetZones} draftPath={draftObj} />}
        overlay={<DrillNotesOverlay notes={notes} />}
        ariaLabel="Drill drawing table"
      />

      {tool === 'balls' && (
        <BallTray
          layout={layout}
          tableSvgRef={svgRef}
          onPlaceBall={handlePlaceBall}
          onRemoveBall={handleRemoveBall}
        />
      )}

      {/* Quick management of drawn annotations */}
      {(paths.length > 0 || targetZones.length > 0 || notes.length > 0) && (
        <div className="annotations-bar">
          {paths.length > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setPaths((prev) => prev.slice(0, -1))}
            >
              Remove last line ({paths.length})
            </button>
          )}
          {targetZones.length > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setTargetZones((prev) => prev.slice(0, -1))}
            >
              Remove last zone ({targetZones.length})
            </button>
          )}
          {notes.length > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setNotes((prev) => prev.slice(0, -1))}
            >
              Remove last note ({notes.length})
            </button>
          )}
        </div>
      )}

      {/* Drill metadata fields */}
      <div className="editor-grid">
        <div className="card">
          <h3>Drill Details</h3>
          <label className="field-label">
            Drill name
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. One-rail draw to the side pocket"
              className="text-input"
              required
              data-testid="drill-name-input"
            />
          </label>

          <label className="field-label">
            Written instructions
            <textarea
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              rows={4}
              placeholder="Explain the goal, cueing feel, and what to watch for..."
              className="text-input"
              data-testid="drill-instructions-input"
            />
          </label>

          <div className="field-row">
            <label className="field-label">
              Difficulty
              <select
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as DrillDifficulty)}
                className="text-input"
                data-testid="drill-difficulty-select"
              >
                <option value="beginner">Beginner</option>
                <option value="intermediate">Intermediate</option>
                <option value="advanced">Advanced</option>
              </select>
            </label>

            <label className="field-label">
              Tags (comma separated)
              <input
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="draw, one-rail, 9-ball"
                className="text-input"
                data-testid="drill-tags-input"
              />
            </label>
          </div>

          <div className="field-row">
            <label className="field-label">
              Goal successes
              <input
                type="number"
                min={1}
                max={100}
                value={goalSuccesses}
                onChange={(e) => setGoalSuccesses(Number(e.target.value))}
                className="text-input"
                data-testid="drill-goal-successes"
              />
            </label>
            <label className="field-label">
              Out of tries
              <input
                type="number"
                min={1}
                max={100}
                value={goalTries}
                onChange={(e) => setGoalTries(Number(e.target.value))}
                className="text-input"
                data-testid="drill-goal-tries"
              />
            </label>
          </div>

          {canSetPublic && (
            <label className="field-label">
              Visibility
              <select
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as 'private' | 'public')}
                className="text-input"
                data-testid="drill-visibility-select"
              >
                <option value="private">Private (only me)</option>
                <option value="public">Public (signed-in club members only)</option>
              </select>
            </label>
          )}
        </div>

        <div className="card">
          <h3>Optional Spin &amp; Power</h3>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={includeStrike}
              onChange={(e) => setIncludeStrike(e.target.checked)}
              data-testid="include-strike-checkbox"
            />
            Include recommended spin and power with this drill
          </label>
          {includeStrike && (
            <div style={{ marginTop: '0.75rem' }}>
              <SpinPowerDisplay strike={strike} interactive onChange={setStrike} />
              <p className="muted-text" style={{ marginTop: '0.5rem' }}>
                Tap or drag the red dot on the cue ball to set spin, and adjust the slider for power.
              </p>
            </div>
          )}

          <hr className="divider" />

          <h3>Extra Reference Images (optional)</h3>
          <p className="muted-text">
            The table drawing above is always the main drill. You can attach extra reference photos
            below after drawing the drill. Photos are compressed on your device and GPS/camera
            metadata is stripped before saving.
          </p>

          {!hasDrawing ? (
            <p className="alert-info">Place balls or draw a path on the table before uploading reference images.</p>
          ) : (
            <div className="ref-upload-box">
              <input
                type="text"
                value={imageCaption}
                onChange={(e) => setImageCaption(e.target.value)}
                placeholder="Optional photo caption"
                className="text-input text-input-sm"
              />
              <label className="btn btn-secondary btn-sm file-btn">
                {uploadingImg ? 'Compressing…' : 'Add reference image'}
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleReferenceImageSelect}
                  disabled={uploadingImg}
                  className="sr-only"
                  data-testid="ref-image-input"
                />
              </label>
            </div>
          )}

          {imageError && <p className="alert-error">{imageError}</p>}

          {referenceImages.length > 0 && (
            <div className="ref-thumbs-grid">
              {referenceImages.map((img) => (
                <div key={img.id} className="ref-thumb-card">
                  <img src={img.dataUrl} alt={img.caption || 'Drill reference'} />
                  <div className="ref-thumb-meta">
                    <span>
                      {img.caption || 'Reference'} ({Math.round(img.sizeBytes / 1024)} KB)
                    </span>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() =>
                        setReferenceImages((prev) => prev.filter((x) => x.id !== img.id))
                      }
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </form>
  )
}
