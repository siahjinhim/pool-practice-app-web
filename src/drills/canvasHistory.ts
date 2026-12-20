import { cloneLayout, type Layout } from '../table'
import type { DrawnPath, TableNote, TargetZone } from './types'

export interface DrillCanvasSnapshot {
  layout: Layout
  paths: DrawnPath[]
  targetZones: TargetZone[]
  notes: TableNote[]
}

export interface DrillCanvasHistory {
  past: DrillCanvasSnapshot[]
  present: DrillCanvasSnapshot
  future: DrillCanvasSnapshot[]
}

const MAX_CANVAS_HISTORY = 80

export function cloneCanvasSnapshot(snap: DrillCanvasSnapshot): DrillCanvasSnapshot {
  return {
    layout: cloneLayout(snap.layout),
    paths: snap.paths.map((p) => ({
      ...p,
      points: p.points.map((pt) => ({ ...pt })),
    })),
    targetZones: snap.targetZones.map((z) => ({
      ...z,
      center: { ...z.center },
    })),
    notes: snap.notes.map((n) => ({
      ...n,
      position: { ...n.position },
    })),
  }
}

export function createCanvasHistory(initial: DrillCanvasSnapshot): DrillCanvasHistory {
  return {
    past: [],
    present: cloneCanvasSnapshot(initial),
    future: [],
  }
}

/** Push a new committed canvas state onto history (clears redo stack). */
export function pushCanvasSnapshot(
  history: DrillCanvasHistory,
  next: DrillCanvasSnapshot,
): DrillCanvasHistory {
  const past = [...history.past, cloneCanvasSnapshot(history.present)]
  if (past.length > MAX_CANVAS_HISTORY) {
    past.shift()
  }
  return {
    past,
    present: cloneCanvasSnapshot(next),
    future: [],
  }
}

/**
 * Update present state during a live drag or typing burst WITHOUT pushing a new history step yet.
 * Commit with `commitLiveCanvasChange(history, baselineBeforeDrag)` on pointer-up / blur.
 */
export function replaceCanvasPresent(
  history: DrillCanvasHistory,
  next: DrillCanvasSnapshot,
): DrillCanvasHistory {
  return {
    ...history,
    present: cloneCanvasSnapshot(next),
  }
}

/** Commit a live-edited canvas state using the snapshot captured right before dragging started. */
export function commitCanvasFromBaseline(
  history: DrillCanvasHistory,
  baseline: DrillCanvasSnapshot,
): DrillCanvasHistory {
  const past = [...history.past, cloneCanvasSnapshot(baseline)]
  if (past.length > MAX_CANVAS_HISTORY) {
    past.shift()
  }
  return {
    past,
    present: cloneCanvasSnapshot(history.present),
    future: [],
  }
}

export function undoCanvas(history: DrillCanvasHistory): DrillCanvasHistory {
  if (history.past.length === 0) return history
  const previous = history.past[history.past.length - 1]!
  return {
    past: history.past.slice(0, -1),
    present: cloneCanvasSnapshot(previous),
    future: [cloneCanvasSnapshot(history.present), ...history.future],
  }
}

export function redoCanvas(history: DrillCanvasHistory): DrillCanvasHistory {
  if (history.future.length === 0) return history
  const next = history.future[0]!
  return {
    past: [...history.past, cloneCanvasSnapshot(history.present)],
    present: cloneCanvasSnapshot(next),
    future: history.future.slice(1),
  }
}
