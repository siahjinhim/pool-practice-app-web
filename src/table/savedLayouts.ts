import { SCHEMA_VERSION, type Layout, type SavedLayout, type SavedLayoutSource } from './types'

const STORAGE_KEY = 'pool-practice-app:saved-layouts:v1'

export function loadSavedLayouts(): SavedLayout[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is SavedLayout =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as SavedLayout).id === 'string' &&
        typeof (item as SavedLayout).name === 'string' &&
        typeof (item as SavedLayout).layout === 'object' &&
        Array.isArray((item as SavedLayout).layout?.balls),
    )
  } catch {
    return []
  }
}

export function saveSavedLayouts(layouts: SavedLayout[]): void {
  if (typeof localStorage === 'undefined') return
  localStorage.setItem(STORAGE_KEY, JSON.stringify(layouts))
}

export function createSavedLayoutRecord(
  name: string,
  layout: Layout,
  source: SavedLayoutSource = 'manual',
): SavedLayout {
  const now = new Date().toISOString()
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `layout-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  return {
    schemaVersion: SCHEMA_VERSION,
    id,
    name: name.trim() || 'Untitled layout',
    source,
    createdAt: now,
    updatedAt: now,
    layout: {
      balls: layout.balls.map((b) => ({
        id: b.id,
        position: { x: b.position.x, y: b.position.y },
      })),
    },
  }
}
