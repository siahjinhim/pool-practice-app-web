import type { Layout } from './types'

export interface LayoutHistory {
  past: Layout[]
  present: Layout
  future: Layout[]
}

const MAX_HISTORY = 100

export function createLayoutHistory(initial: Layout = { balls: [] }): LayoutHistory {
  return { past: [], present: cloneLayout(initial), future: [] }
}

export function cloneLayout(layout: Layout): Layout {
  return {
    balls: layout.balls.map((b) => ({
      id: b.id,
      position: { x: b.position.x, y: b.position.y },
    })),
  }
}

export function pushLayout(history: LayoutHistory, next: Layout): LayoutHistory {
  const past = [...history.past, history.present].slice(-MAX_HISTORY)
  return {
    past,
    present: cloneLayout(next),
    future: [],
  }
}

export function replacePresentLayout(history: LayoutHistory, next: Layout): LayoutHistory {
  return {
    ...history,
    present: cloneLayout(next),
  }
}

export function undoLayout(history: LayoutHistory): LayoutHistory {
  if (history.past.length === 0) return history
  const previous = history.past[history.past.length - 1]!
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future].slice(0, MAX_HISTORY),
  }
}

export function redoLayout(history: LayoutHistory): LayoutHistory {
  if (history.future.length === 0) return history
  const next = history.future[0]!
  return {
    past: [...history.past, history.present].slice(-MAX_HISTORY),
    present: next,
    future: history.future.slice(1),
  }
}
