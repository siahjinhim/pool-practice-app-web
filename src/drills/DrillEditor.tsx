import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  BallTray,
  HALF_LENGTH,
  HALF_WIDTH,
  PoolTable,
  SpinPowerDisplay,
  clientToTablePoint,
  removeBall,
  upsertBall,
  type BallId,
  type CueStrike,
  type Layout,
  type Point,
} from '../table'
import {
  cloneCanvasSnapshot,
  commitCanvasFromBaseline,
  createCanvasHistory,
  pushCanvasSnapshot,
  redoCanvas,
  replaceCanvasPresent,
  undoCanvas,
  type DrillCanvasSnapshot,
} from './canvasHistory'
import { DrillNotesOverlay, DrillUnderlay, type CanvasSelection } from './DrillOverlay'
import { compressAndStripReferenceImage } from './imageUtils'
import type { Drill, DrillDifficulty, DrawnPath, TableNote, TargetZone } from './types'

type DrawTool = 'select' | 'cue-path' | 'object-path' | 'zone' | 'note'
type LineStyle = 'solid' | 'dotted'

type DragTarget =
  | { kind: 'path-move'; id: string; startPt: Point; origPoints: Point[] }
  | { kind: 'path-vertex'; id: string; vertexIndex: number }
  | { kind: 'zone-move'; id: string; offsetX: number; offsetY: number }
  | { kind: 'zone-resize'; id: string }
  | { kind: 'note-move'; id: string; offsetX: number; offsetY: number }

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

function clampToTableBounds(pt: Point, pad = 0.02): Point {
  return {
    x: Math.max(-HALF_LENGTH + pad, Math.min(HALF_LENGTH - pad, pt.x)),
    y: Math.max(-HALF_WIDTH + pad, Math.min(HALF_WIDTH - pad, pt.y)),
  }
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
  // Metadata state
  const [name, setName] = useState(initialDrill.name)
  const [instructions, setInstructions] = useState(initialDrill.instructions)
  const [difficulty, setDifficulty] = useState<DrillDifficulty>(initialDrill.difficulty)
  const [tagsText, setTagsText] = useState(initialDrill.tags.join(', '))
  const [visibility, setVisibility] = useState(initialDrill.visibility)
  const [goalSuccesses, setGoalSuccesses] = useState(initialDrill.goal.targetSuccesses)
  const [goalTries, setGoalTries] = useState(initialDrill.goal.outOfTries)
  const [includeStrike, setIncludeStrike] = useState<boolean>(initialDrill.strike !== null)
  const [strike, setStrike] = useState<CueStrike>(
    initialDrill.strike ?? { tipsRight: 0, tipsHigh: 0, power: 4 },
  )
  const [referenceImages, setReferenceImages] = useState(initialDrill.referenceImages)

  // Unified Undo / Redo canvas history (balls + lines + target zones + text notes)
  const [canvasHistory, setCanvasHistory] = useState(() =>
    createCanvasHistory({
      layout: initialDrill.layout,
      paths: initialDrill.paths,
      targetZones: initialDrill.targetZones,
      notes: initialDrill.notes,
    }),
  )

  const canvas = canvasHistory.present
  const { layout, paths, targetZones, notes } = canvas

  // Tool & selection state
  const [tool, setTool] = useState<DrawTool>('select')
  const [lineStyle, setLineStyle] = useState<LineStyle>('dotted')
  const [selected, setSelected] = useState<CanvasSelection>(null)
  const [draftPoints, setDraftPoints] = useState<Point[]>([])
  const [draftHoverPoint, setDraftHoverPoint] = useState<Point | null>(null)

  // Images & form state
  const [imageCaption, setImageCaption] = useState('')
  const [imageError, setImageError] = useState<string | null>(null)
  const [uploadingImg, setUploadingImg] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const svgRef = useRef<SVGSVGElement | null>(null)
  const noteInputRef = useRef<HTMLInputElement | null>(null)
  const zoneInputRef = useRef<HTMLInputElement | null>(null)

  // Live drag tracking refs (keeps pointermove smooth at 60fps with 1 clean undo step on release)
  const canvasRef = useRef<DrillCanvasSnapshot>(canvas)
  canvasRef.current = canvas
  const dragRef = useRef<{
    target: DragTarget
    baseline: DrillCanvasSnapshot
    moved: boolean
  } | null>(null)
  const ballDragBaselineRef = useRef<DrillCanvasSnapshot | null>(null)
  const fieldEditBaselineRef = useRef<DrillCanvasSnapshot | null>(null)
  const lastDraftTapRef = useRef<{ time: number; pt: Point } | null>(null)

  const beginFieldEdit = () => {
    if (!fieldEditBaselineRef.current) {
      fieldEditBaselineRef.current = cloneCanvasSnapshot(canvasRef.current)
    }
  }

  const endFieldEdit = () => {
    const baseline = fieldEditBaselineRef.current
    fieldEditBaselineRef.current = null
    if (baseline && JSON.stringify(baseline) !== JSON.stringify(canvasRef.current)) {
      setCanvasHistory((prev) => commitCanvasFromBaseline(prev, baseline))
    }
  }

  // Reference images are only uploaded after the drill drawing exists
  const hasDrawing = layout.balls.length > 0 || paths.length > 0

  const commitCanvas = useCallback((next: DrillCanvasSnapshot) => {
    setCanvasHistory((prev) => pushCanvasSnapshot(prev, next))
  }, [])

  const updateCanvasPresent = useCallback((next: DrillCanvasSnapshot) => {
    setCanvasHistory((prev) => replaceCanvasPresent(prev, next))
  }, [])

  // Look up currently selected canvas item
  const selectedPath =
    selected?.type === 'path' ? (paths.find((p) => p.id === selected.id) ?? null) : null
  const selectedZone =
    selected?.type === 'zone' ? (targetZones.find((z) => z.id === selected.id) ?? null) : null
  const selectedNote =
    selected?.type === 'note' ? (notes.find((n) => n.id === selected.id) ?? null) : null

  const finishDraftPath = useCallback(
    (pointsOverride?: Point[]) => {
      const pts = pointsOverride ?? draftPoints
      if (pts.length < 2) {
        setDraftPoints([])
        setDraftHoverPoint(null)
        return
      }
      const kind: 'cue' | 'object' = tool === 'object-path' ? 'object' : 'cue'
      const newPath: DrawnPath = {
        id: uid('path'),
        kind,
        style: lineStyle,
        points: pts,
      }
      commitCanvas({
        ...canvasRef.current,
        paths: [...canvasRef.current.paths, newPath],
      })
      setDraftPoints([])
      setDraftHoverPoint(null)
      // Immediately select the new line in Select/Move mode so user can tweak endpoints/bends/style!
      setTool('select')
      setSelected({ type: 'path', id: newPath.id })
    },
    [commitCanvas, draftPoints, lineStyle, tool],
  )

  const handleUndo = useCallback(() => {
    if (draftPoints.length > 0) {
      setDraftPoints((prev) => prev.slice(0, -1))
      return
    }
    setCanvasHistory((prev) => undoCanvas(prev))
    setSelected(null)
  }, [draftPoints.length])

  const handleRedo = useCallback(() => {
    setCanvasHistory((prev) => redoCanvas(prev))
    setSelected(null)
  }, [])

  const deleteSelectedItem = useCallback(() => {
    if (!selected) return
    const cur = canvasRef.current
    if (selected.type === 'path') {
      commitCanvas({ ...cur, paths: cur.paths.filter((p) => p.id !== selected.id) })
    } else if (selected.type === 'zone') {
      commitCanvas({
        ...cur,
        targetZones: cur.targetZones.filter((z) => z.id !== selected.id),
      })
    } else if (selected.type === 'note') {
      commitCanvas({ ...cur, notes: cur.notes.filter((n) => n.id !== selected.id) })
    }
    setSelected(null)
  }, [commitCanvas, selected])

  // Keyboard shortcuts: Ctrl+Z / Ctrl+Y, Enter to finish line, Escape to cancel/deselect, Delete to remove selected
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const isTyping =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !isTyping) {
        e.preventDefault()
        if (e.shiftKey) {
          handleRedo()
        } else {
          handleUndo()
        }
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !isTyping) {
        e.preventDefault()
        handleRedo()
        return
      }
      if (e.key === 'Escape') {
        if (draftPoints.length > 0) {
          setDraftPoints([])
          setDraftHoverPoint(null)
        } else if (selected) {
          setSelected(null)
        } else if (tool !== 'select') {
          setTool('select')
        }
        return
      }
      if (e.key === 'Enter' && !isTyping && draftPoints.length >= 2) {
        e.preventDefault()
        finishDraftPath()
        return
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !isTyping && selected) {
        e.preventDefault()
        deleteSelectedItem()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [deleteSelectedItem, draftPoints.length, finishDraftPath, handleRedo, handleUndo, selected, tool])

  // Window-level smooth pointer dragging for lines, vertices, target zones, resize handles, and notes
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const drag = dragRef.current
      if (!drag || !svgRef.current) return
      const rawPt = clientToTablePoint(svgRef.current, e.clientX, e.clientY, 0)
      if (!rawPt) return
      const pt = clampToTableBounds(rawPt, 0.01)
      const cur = canvasRef.current
      drag.moved = true

      switch (drag.target.kind) {
        case 'path-move': {
          const dx = pt.x - drag.target.startPt.x
          const dy = pt.y - drag.target.startPt.y
          const movedPoints = drag.target.origPoints.map((p) =>
            clampToTableBounds({ x: p.x + dx, y: p.y + dy }, 0.01),
          )
          updateCanvasPresent({
            ...cur,
            paths: cur.paths.map((p) =>
              p.id === drag.target.id ? { ...p, points: movedPoints } : p,
            ),
          })
          break
        }
        case 'path-vertex': {
          const { id, vertexIndex } = drag.target
          updateCanvasPresent({
            ...cur,
            paths: cur.paths.map((p) =>
              p.id === id
                ? {
                    ...p,
                    points: p.points.map((orig, idx) => (idx === vertexIndex ? pt : orig)),
                  }
                : p,
            ),
          })
          break
        }
        case 'zone-move': {
          const { id, offsetX, offsetY } = drag.target
          const center = clampToTableBounds({ x: pt.x - offsetX, y: pt.y - offsetY }, 0.04)
          updateCanvasPresent({
            ...cur,
            targetZones: cur.targetZones.map((z) => (z.id === id ? { ...z, center } : z)),
          })
          break
        }
        case 'zone-resize': {
          const { id } = drag.target
          const zone = cur.targetZones.find((z) => z.id === id)
          if (!zone) return
          const nextRadius = Math.max(0.06, Math.min(0.4, Math.hypot(pt.x - zone.center.x, pt.y - zone.center.y)))
          updateCanvasPresent({
            ...cur,
            targetZones: cur.targetZones.map((z) =>
              z.id === id ? { ...z, radiusX: nextRadius, radiusY: nextRadius * 0.85 } : z,
            ),
          })
          break
        }
        case 'note-move': {
          const { id, offsetX, offsetY } = drag.target
          const position = clampToTableBounds({ x: pt.x - offsetX, y: pt.y - offsetY }, 0.04)
          updateCanvasPresent({
            ...cur,
            notes: cur.notes.map((n) => (n.id === id ? { ...n, position } : n)),
          })
          break
        }
      }
    }

    const handlePointerUp = () => {
      const drag = dragRef.current
      if (!drag) return
      dragRef.current = null
      if (drag.moved) {
        setCanvasHistory((prev) => commitCanvasFromBaseline(prev, drag.baseline))
      }
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerUp)
    window.addEventListener('pointercancel', handlePointerUp)
    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerUp)
    }
  }, [updateCanvasPresent])

  // Ball operations (integrated into unified canvas history)
  const handleBallChangeLive = (nextLayout: Layout) => {
    if (!ballDragBaselineRef.current) {
      ballDragBaselineRef.current = cloneCanvasSnapshot(canvasRef.current)
    }
    updateCanvasPresent({ ...canvasRef.current, layout: nextLayout })
  }

  const handleBallCommit = (nextLayout: Layout) => {
    const baseline = ballDragBaselineRef.current
    ballDragBaselineRef.current = null
    if (baseline) {
      setCanvasHistory((prev) =>
        commitCanvasFromBaseline(
          replaceCanvasPresent(prev, { ...canvasRef.current, layout: nextLayout }),
          baseline,
        ),
      )
    } else {
      commitCanvas({ ...canvasRef.current, layout: nextLayout })
    }
  }

  const handlePlaceBall = (id: BallId, pos: Point) => {
    if (draftPoints.length >= 2) finishDraftPath()
    else setDraftPoints([])
    setTool('select')
    commitCanvas({ ...canvasRef.current, layout: upsertBall(canvasRef.current.layout, id, pos) })
  }

  const handleRemoveBall = (id: BallId) => {
    commitCanvas({ ...canvasRef.current, layout: removeBall(canvasRef.current.layout, id) })
  }

  const switchTool = (nextTool: DrawTool) => {
    if (draftPoints.length >= 2) {
      finishDraftPath()
    } else {
      setDraftPoints([])
      setDraftHoverPoint(null)
    }
    setTool(nextTool)
    if (nextTool !== 'select') {
      setSelected(null)
    }
    // Natural default styles: Cue Path defaults to dotted, Object Path defaults to solid (both toggleable consistently!)
    if (nextTool === 'cue-path') {
      setLineStyle('dotted')
    } else if (nextTool === 'object-path') {
      setLineStyle('solid')
    }
  }

  // Clicking on the empty table cloth
  const handleTablePointerDown = (rawPt: Point) => {
    const pt = clampToTableBounds(rawPt, 0.01)

    if (tool === 'select') {
      setSelected(null)
      return
    }

    if (tool === 'zone') {
      const newZone: TargetZone = {
        id: uid('zone'),
        center: pt,
        radiusX: 0.16,
        radiusY: 0.135,
        label: 'Target',
      }
      commitCanvas({
        ...canvasRef.current,
        targetZones: [...canvasRef.current.targetZones, newZone],
      })
      // Auto-select & switch to Select/Move so user can immediately drag, resize, or rename it!
      setTool('select')
      setSelected({ type: 'zone', id: newZone.id })
      setTimeout(() => zoneInputRef.current?.select(), 0)
      return
    }

    if (tool === 'note') {
      // Place note box FIRST right where user clicked, then immediately focus text input to type!
      const newNote: TableNote = {
        id: uid('note'),
        position: pt,
        text: '',
      }
      commitCanvas({
        ...canvasRef.current,
        notes: [...canvasRef.current.notes, newNote],
      })
      setTool('select')
      setSelected({ type: 'note', id: newNote.id })
      setTimeout(() => noteInputRef.current?.focus(), 0)
      return
    }

    // Path tools (cue-path / object-path): click points; double-click near last point finishes line cleanly
    const now = Date.now()
    const prevTap = lastDraftTapRef.current
    if (
      prevTap &&
      draftPoints.length >= 2 &&
      now - prevTap.time < 360 &&
      Math.hypot(pt.x - prevTap.pt.x, pt.y - prevTap.pt.y) < 0.06
    ) {
      lastDraftTapRef.current = null
      finishDraftPath(draftPoints)
      return
    }

    lastDraftTapRef.current = { time: now, pt }
    setDraftPoints((prev) => [...prev, pt])
    setDraftHoverPoint(pt)
  }

  const handleTablePointerMove = (rawPt: Point) => {
    if ((tool === 'cue-path' || tool === 'object-path') && draftPoints.length > 0) {
      setDraftHoverPoint(clampToTableBounds(rawPt, 0.01))
    }
  }

  // Interactive element pointer handlers on existing lines, vertices, zones, and notes
  const startDragIfNotDrafting = (
    selection: CanvasSelection,
    target: DragTarget,
  ) => {
    // If user is mid-drawing a line, let the click finish or ignore selecting underneath
    if (draftPoints.length > 0) return
    setTool('select')
    setSelected(selection)
    dragRef.current = {
      target,
      baseline: cloneCanvasSnapshot(canvasRef.current),
      moved: false,
    }
  }

  const handlePathPointerDown = (pathId: string, e: React.PointerEvent<SVGElement>) => {
    if (draftPoints.length > 0 || !svgRef.current) return
    const p = canvasRef.current.paths.find((x) => x.id === pathId)
    const pt = clientToTablePoint(svgRef.current, e.clientX, e.clientY, 0)
    if (!p || !pt) return
    startDragIfNotDrafting(
      { type: 'path', id: pathId },
      { kind: 'path-move', id: pathId, startPt: pt, origPoints: p.points.map((v) => ({ ...v })) },
    )
  }

  const handlePathVertexPointerDown = (pathId: string, vertexIndex: number) => {
    startDragIfNotDrafting(
      { type: 'path', id: pathId },
      { kind: 'path-vertex', id: pathId, vertexIndex },
    )
  }

  const handlePathInsertBend = (
    pathId: string,
    insertAtIndex: number,
    midpoint: Point,
  ) => {
    if (draftPoints.length > 0) return
    const cur = canvasRef.current
    const baseline = cloneCanvasSnapshot(cur)
    const nextPaths = cur.paths.map((p) => {
      if (p.id !== pathId) return p
      const nextPts = [...p.points]
      nextPts.splice(insertAtIndex, 0, midpoint)
      return { ...p, points: nextPts }
    })
    updateCanvasPresent({ ...cur, paths: nextPaths })
    setTool('select')
    setSelected({ type: 'path', id: pathId })
    dragRef.current = {
      target: { kind: 'path-vertex', id: pathId, vertexIndex: insertAtIndex },
      baseline,
      moved: true,
    }
  }

  const handleZonePointerDown = (zoneId: string, e: React.PointerEvent<SVGElement>) => {
    if (draftPoints.length > 0 || !svgRef.current) return
    const z = canvasRef.current.targetZones.find((x) => x.id === zoneId)
    const pt = clientToTablePoint(svgRef.current, e.clientX, e.clientY, 0)
    if (!z || !pt) return
    startDragIfNotDrafting(
      { type: 'zone', id: zoneId },
      { kind: 'zone-move', id: zoneId, offsetX: pt.x - z.center.x, offsetY: pt.y - z.center.y },
    )
  }

  const handleZoneResizePointerDown = (zoneId: string) => {
    startDragIfNotDrafting(
      { type: 'zone', id: zoneId },
      { kind: 'zone-resize', id: zoneId },
    )
  }

  const handleNotePointerDown = (noteId: string, e: React.PointerEvent<SVGElement>) => {
    if (draftPoints.length > 0 || !svgRef.current) return
    const n = canvasRef.current.notes.find((x) => x.id === noteId)
    const pt = clientToTablePoint(svgRef.current, e.clientX, e.clientY, 0)
    if (!n || !pt) return
    startDragIfNotDrafting(
      { type: 'note', id: noteId },
      { kind: 'note-move', id: noteId, offsetX: pt.x - n.position.x, offsetY: pt.y - n.position.y },
    )
  }

  // Inspector mutations (every edit is cleanly undoable!)
  const updateSelectedPath = (updater: (p: DrawnPath) => DrawnPath) => {
    if (!selectedPath) return
    commitCanvas({
      ...canvasRef.current,
      paths: canvasRef.current.paths.map((p) => (p.id === selectedPath.id ? updater(p) : p)),
    })
  }

  const updateSelectedZone = (updater: (z: TargetZone) => TargetZone, pushToHistory = true) => {
    if (!selectedZone) return
    const next: DrillCanvasSnapshot = {
      ...canvasRef.current,
      targetZones: canvasRef.current.targetZones.map((z) =>
        z.id === selectedZone.id ? updater(z) : z,
      ),
    }
    if (pushToHistory) commitCanvas(next)
    else updateCanvasPresent(next)
  }

  const updateSelectedNoteText = (nextText: string) => {
    if (!selectedNote) return
    updateCanvasPresent({
      ...canvasRef.current,
      notes: canvasRef.current.notes.map((n) =>
        n.id === selectedNote.id ? { ...n, text: nextText } : n,
      ),
    })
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

    let finalPaths = paths
    if (draftPoints.length >= 2 && (tool === 'cue-path' || tool === 'object-path')) {
      const kind: 'cue' | 'object' = tool === 'object-path' ? 'object' : 'cue'
      finalPaths = [...paths, { id: uid('path'), kind, style: lineStyle, points: draftPoints }]
    }

    // Filter out completely empty un-typed notes cleanly before saving
    const cleanedNotes = notes
      .map((n) => ({ ...n, text: n.text.trim() }))
      .filter((n) => n.text.length > 0)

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
        notes: cleanedNotes,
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

  const isPathTool = tool === 'cue-path' || tool === 'object-path'
  const draftObj =
    draftPoints.length > 0 && isPathTool
      ? {
          kind: (tool === 'object-path' ? 'object' : 'cue') as 'cue' | 'object',
          style: lineStyle,
          points: draftPoints,
        }
      : null

  const canUndo = draftPoints.length > 0 || canvasHistory.past.length > 0
  const canRedo = canvasHistory.future.length > 0

  return (
    <form onSubmit={handleSubmit} className="drill-editor" data-testid="drill-editor">
      <div className="editor-header">
        <h2>{initialDrill.name ? `Edit: ${initialDrill.name}` : 'New Drill'}</h2>
        <div className="toolbar-group">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={saving}
            data-testid="save-drill-btn"
          >
            {saving ? 'Saving…' : 'Save drill'}
          </button>
        </div>
      </div>

      {formError && (
        <p className="alert-error" role="alert">
          {formError}
        </p>
      )}

      {/* Unified interactive diagram workspace */}
      <div className="card drill-canvas-card">
        {/* Clean, consistent drawing toolbar */}
        <div className="draw-tools-bar" role="toolbar" aria-label="Drill drawing tools">
          <div className="tool-palette-group">
            <button
              type="button"
              className={`btn btn-sm ${tool === 'select' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => switchTool('select')}
              data-testid="tool-select"
            >
              ↖ Select / Move
            </button>
            <button
              type="button"
              className={`btn btn-sm ${tool === 'cue-path' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => switchTool('cue-path')}
              data-testid="tool-cue-path"
            >
              ✎ Cue path
            </button>
            <button
              type="button"
              className={`btn btn-sm ${tool === 'object-path' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => switchTool('object-path')}
              data-testid="tool-object-path"
            >
              ✎ Object path
            </button>
            <button
              type="button"
              className={`btn btn-sm ${tool === 'zone' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => switchTool('zone')}
              data-testid="tool-zone"
            >
              ◎ Target zone
            </button>
            <button
              type="button"
              className={`btn btn-sm ${tool === 'note' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => switchTool('note')}
              data-testid="tool-note"
            >
              T Text note
            </button>
          </div>

          {/* Consistent line style toggle (ALWAYS Solid first, Dotted second!) */}
          {isPathTool && (
            <div
              className="line-style-toggle"
              role="group"
              aria-label="Line style"
              data-testid="line-style-toggle"
            >
              <button
                type="button"
                className={`line-style-btn ${lineStyle === 'solid' ? 'active' : ''}`}
                aria-pressed={lineStyle === 'solid'}
                onClick={() => setLineStyle('solid')}
                data-testid="style-solid"
              >
                ── Solid
              </button>
              <button
                type="button"
                className={`line-style-btn ${lineStyle === 'dotted' ? 'active' : ''}`}
                aria-pressed={lineStyle === 'dotted'}
                onClick={() => setLineStyle('dotted')}
                data-testid="style-dotted"
              >
                ··· Dotted
              </button>
            </div>
          )}

          {/* Unified Undo / Redo / Clear actions */}
          <div className="toolbar-group" style={{ marginLeft: 'auto' }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={handleUndo}
              disabled={!canUndo}
              title="Undo last ball, line, zone, or note change (Ctrl+Z)"
              data-testid="drill-undo-btn"
            >
              ↶ Undo
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={handleRedo}
              disabled={!canRedo}
              title="Redo (Ctrl+Y)"
              data-testid="drill-redo-btn"
            >
              ↷ Redo
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={
                layout.balls.length === 0 &&
                paths.length === 0 &&
                targetZones.length === 0 &&
                notes.length === 0
              }
              onClick={() => {
                setDraftPoints([])
                setSelected(null)
                commitCanvas({ layout: { balls: [] }, paths: [], targetZones: [], notes: [] })
              }}
              data-testid="drill-clear-all-btn"
            >
              Clear all
            </button>
          </div>
        </div>

        {/* Contextual Inspector / Active Tool Bar */}
        <div className="drill-inspector-bar" data-testid="drill-inspector-bar">
          {isPathTool && (
            <>
              <span>
                <strong>{tool === 'cue-path' ? 'Cue path' : 'Object path'}</strong> ({lineStyle}):
                click points on the table (add extra clicks for bends, double-click or press{' '}
                <strong>Finish line</strong> when done). Points: <strong>{draftPoints.length}</strong>
              </span>
              <div className="toolbar-group">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={draftPoints.length < 2}
                  onClick={() => finishDraftPath()}
                  data-testid="finish-path-btn"
                >
                  ✓ Finish line
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={draftPoints.length === 0}
                  onClick={() => {
                    setDraftPoints([])
                    setDraftHoverPoint(null)
                  }}
                >
                  Cancel
                </button>
              </div>
            </>
          )}

          {tool === 'zone' && (
            <span>
              <strong>Target zone:</strong> click anywhere on the table to drop a target zone —
              then drag to move, drag the blue handle to resize, or edit its label.
            </span>
          )}

          {tool === 'note' && (
            <span>
              <strong>Text note:</strong> click anywhere on the table to place a note box — then
              type your text right away!
            </span>
          )}

          {tool === 'select' && !selectedPath && !selectedZone && !selectedNote && (
            <span className="muted-text">
              Drag balls directly, or click any <strong>line</strong>, <strong>target zone</strong>,
              or <strong>note</strong> on the table to move, reshape, edit, or delete it.
            </span>
          )}

          {/* Selected LINE inspector */}
          {selectedPath && (
            <div className="inspector-controls" data-testid="selected-path-inspector">
              <span className="inspector-badge">Selected Line</span>

              <div className="line-style-toggle" role="group" aria-label="Selected line color">
                <button
                  type="button"
                  className={`line-style-btn ${selectedPath.kind === 'cue' ? 'active' : ''}`}
                  onClick={() => updateSelectedPath((p) => ({ ...p, kind: 'cue' }))}
                  data-testid="selected-path-cue"
                >
                  Cue (White)
                </button>
                <button
                  type="button"
                  className={`line-style-btn ${selectedPath.kind === 'object' ? 'active' : ''}`}
                  onClick={() => updateSelectedPath((p) => ({ ...p, kind: 'object' }))}
                  data-testid="selected-path-object"
                >
                  Object (Yellow)
                </button>
              </div>

              <div className="line-style-toggle" role="group" aria-label="Selected line style">
                <button
                  type="button"
                  className={`line-style-btn ${selectedPath.style === 'solid' ? 'active' : ''}`}
                  onClick={() => updateSelectedPath((p) => ({ ...p, style: 'solid' }))}
                  data-testid="selected-path-solid"
                >
                  ── Solid
                </button>
                <button
                  type="button"
                  className={`line-style-btn ${selectedPath.style === 'dotted' ? 'active' : ''}`}
                  onClick={() => updateSelectedPath((p) => ({ ...p, style: 'dotted' }))}
                  data-testid="selected-path-dotted"
                >
                  ··· Dotted
                </button>
              </div>

              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  updateSelectedPath((p) => ({ ...p, points: [...p.points].reverse() }))
                }
                data-testid="selected-path-flip"
              >
                ⇄ Flip arrow
              </button>

              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  switchTool(selectedPath.kind === 'cue' ? 'cue-path' : 'object-path')
                }
              >
                + Draw another
              </button>

              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={deleteSelectedItem}
                data-testid="delete-selected-btn"
              >
                Delete
              </button>

              <span className="muted-text inspector-hint">
                Drag blue/yellow dots to reshape, or drag green <strong>+</strong> to add a bend.
              </span>
            </div>
          )}

          {/* Selected TARGET ZONE inspector */}
          {selectedZone && (
            <div className="inspector-controls" data-testid="selected-zone-inspector">
              <span className="inspector-badge">Selected Zone</span>
              <label className="inline-label">
                Label:
                <input
                  ref={zoneInputRef}
                  type="text"
                  value={selectedZone.label ?? ''}
                  onFocus={beginFieldEdit}
                  onBlur={endFieldEdit}
                  onChange={(e) =>
                    updateSelectedZone(
                      (z) => ({ ...z, label: e.target.value || undefined }),
                      false,
                    )
                  }
                  placeholder="e.g. Stop here"
                  className="text-input text-input-sm"
                  style={{ width: '160px' }}
                  data-testid="selected-zone-label-input"
                />
              </label>
              <label className="inline-label">
                Size:
                <input
                  type="range"
                  min={0.07}
                  max={0.36}
                  step={0.01}
                  value={selectedZone.radiusX}
                  onPointerDown={beginFieldEdit}
                  onPointerUp={endFieldEdit}
                  onChange={(e) => {
                    const r = Number(e.target.value)
                    updateSelectedZone((z) => ({ ...z, radiusX: r, radiusY: r * 0.85 }), false)
                  }}
                  data-testid="selected-zone-size-slider"
                />
              </label>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={deleteSelectedItem}
                data-testid="delete-selected-btn"
              >
                Delete
              </button>
              <span className="muted-text inspector-hint">
                Drag zone to move, or drag the blue handle on its right edge to resize.
              </span>
            </div>
          )}

          {/* Selected TEXT NOTE inspector (auto-focused right after placing a note!) */}
          {selectedNote && (
            <div className="inspector-controls" data-testid="selected-note-inspector">
              <span className="inspector-badge">Selected Note</span>
              <input
                ref={noteInputRef}
                type="text"
                value={selectedNote.text}
                onFocus={beginFieldEdit}
                onBlur={endFieldEdit}
                onChange={(e) => updateSelectedNoteText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    endFieldEdit()
                    setSelected(null)
                  }
                }}
                placeholder="Type note text here…"
                className="text-input text-input-sm"
                style={{ width: '240px', maxWidth: '100%' }}
                data-testid="table-note-input"
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setSelected(null)}
              >
                Done
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={deleteSelectedItem}
                data-testid="delete-selected-btn"
              >
                Delete
              </button>
              <span className="muted-text inspector-hint">Drag note box on the table to move it.</span>
            </div>
          )}
        </div>

        {/* Shared 9 ft virtual table with interactive handles */}
        <PoolTable
          layout={layout}
          svgRef={svgRef}
          readOnly={tool !== 'select'}
          onChangeLive={handleBallChangeLive}
          onCommit={handleBallCommit}
          onRemoveBall={handleRemoveBall}
          onTablePointerDown={handleTablePointerDown}
          onTablePointerMove={handleTablePointerMove}
          cursorClass={tool !== 'select' ? 'cursor-crosshair' : undefined}
          underlay={
            <DrillUnderlay
              paths={paths}
              targetZones={targetZones}
              draftPath={draftObj}
              draftHoverPoint={draftHoverPoint}
              interactive={tool === 'select'}
              selected={selected}
              onPathPointerDown={handlePathPointerDown}
              onPathVertexPointerDown={handlePathVertexPointerDown}
              onPathInsertBend={handlePathInsertBend}
              onZonePointerDown={handleZonePointerDown}
              onZoneResizePointerDown={handleZoneResizePointerDown}
            />
          }
          overlay={
            <DrillNotesOverlay
              notes={notes}
              interactive={tool === 'select'}
              selected={selected}
              onNotePointerDown={handleNotePointerDown}
            />
          }
          ariaLabel="Drill drawing table"
        />

        {/* Always-available Ball Tray right underneath the table */}
        <div className="tray-bar" style={{ marginTop: '0.65rem' }}>
          <BallTray
            layout={layout}
            tableSvgRef={svgRef}
            onPlaceBall={handlePlaceBall}
            onRemoveBall={handleRemoveBall}
          />
          <p className="helper-hint">
            Tap or drag balls from the tray anytime. Drag balls off the table or tap in tray to
            remove.
          </p>
        </div>
      </div>

      {/* Drill metadata & spin/power cards */}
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
            below after drawing the drill (stored locally on this device; never uploaded to server
            storage).
          </p>

          {!hasDrawing ? (
            <p className="alert-info">
              Place balls or draw a path on the table before attaching reference images.
            </p>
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
