import { validateLayout } from '../table'
import { STARTER_DRILLS } from './starterDrills'
import {
  DRILL_SCHEMA_VERSION,
  type Drill,
  type DrillAttempt,
  type DrillDifficulty,
  type DrillExportBundle,
} from './types'

const DB_NAME = 'pool-practice-app-db'
const DB_VERSION = 1
const DRILLS_STORE = 'drills'
const ATTEMPTS_STORE = 'attempts'
const META_STORE = 'meta'

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

// In-memory fallback for Node/Vitest environments without IndexedDB
const memDrills = new Map<string, Drill>()
const memAttempts = new Map<string, DrillAttempt>()
let memSeeded = false

function hasIndexedDB(): boolean {
  return typeof indexedDB !== 'undefined'
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(DRILLS_STORE)) {
        db.createObjectStore(DRILLS_STORE, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains(ATTEMPTS_STORE)) {
        const store = db.createObjectStore(ATTEMPTS_STORE, { keyPath: 'id' })
        store.createIndex('drillId', 'drillId', { unique: false })
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'key' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'))
  })
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'))
  })
}

function idbTxDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
  })
}

/** Migrate any older saved drill record safely into current DRILL_SCHEMA_VERSION */
export function normalizeDrill(raw: Partial<Drill>): Drill {
  const now = new Date().toISOString()
  const difficulty: DrillDifficulty =
    raw.difficulty === 'beginner' ||
    raw.difficulty === 'intermediate' ||
    raw.difficulty === 'advanced'
      ? raw.difficulty
      : 'beginner'

  return {
    schemaVersion: DRILL_SCHEMA_VERSION,
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : makeId('drill'),
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Untitled drill',
    instructions: typeof raw.instructions === 'string' ? raw.instructions : '',
    difficulty,
    tags: Array.isArray(raw.tags)
      ? raw.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map((t) => t.trim().toLowerCase())
      : [],
    visibility: raw.visibility === 'public' ? 'public' : 'private',
    layout: raw.layout && Array.isArray(raw.layout.balls) ? raw.layout : { balls: [] },
    paths: Array.isArray(raw.paths) ? raw.paths : [],
    targetZones: Array.isArray(raw.targetZones) ? raw.targetZones : [],
    notes: Array.isArray(raw.notes) ? raw.notes : [],
    strike: raw.strike ?? null,
    goal:
      raw.goal &&
      typeof raw.goal.targetSuccesses === 'number' &&
      typeof raw.goal.outOfTries === 'number' &&
      raw.goal.outOfTries > 0
        ? {
            targetSuccesses: Math.max(0, Math.min(raw.goal.outOfTries, Math.round(raw.goal.targetSuccesses))),
            outOfTries: Math.max(1, Math.round(raw.goal.outOfTries)),
          }
        : { targetSuccesses: 7, outOfTries: 10 },
    referenceImages: Array.isArray(raw.referenceImages) ? raw.referenceImages : [],
    isStarter: Boolean(raw.isStarter),
    isFavourite: Boolean(raw.isFavourite),
    ownerId: raw.ownerId ?? null,
    ownerName: raw.ownerName ?? null,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : now,
  }
}

export async function ensureStarterDrillsSeeded(): Promise<void> {
  if (!hasIndexedDB()) {
    if (!memSeeded) {
      for (const d of STARTER_DRILLS) {
        memDrills.set(d.id, normalizeDrill(structuredClone(d)))
      }
      memSeeded = true
    }
    return
  }

  const db = await openDB()
  try {
    const checkTx = db.transaction(META_STORE, 'readonly')
    const meta = await idbRequest(checkTx.objectStore(META_STORE).get('startersSeededV1'))
    if (meta) return

    const writeTx = db.transaction([DRILLS_STORE, META_STORE], 'readwrite')
    const drillStore = writeTx.objectStore(DRILLS_STORE)
    for (const d of STARTER_DRILLS) {
      drillStore.put(normalizeDrill(structuredClone(d)))
    }
    writeTx.objectStore(META_STORE).put({ key: 'startersSeededV1', value: true })
    await idbTxDone(writeTx)
  } finally {
    db.close()
  }
}

export async function listLocalDrills(): Promise<Drill[]> {
  await ensureStarterDrillsSeeded()
  if (!hasIndexedDB()) {
    return Array.from(memDrills.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }
  const db = await openDB()
  try {
    const tx = db.transaction(DRILLS_STORE, 'readonly')
    const items = (await idbRequest(tx.objectStore(DRILLS_STORE).getAll())) as Drill[]
    return items.map(normalizeDrill).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  } finally {
    db.close()
  }
}

export async function saveLocalDrill(drill: Drill): Promise<Drill> {
  const normalized = normalizeDrill({ ...drill, updatedAt: new Date().toISOString() })
  if (!hasIndexedDB()) {
    memDrills.set(normalized.id, structuredClone(normalized))
    return normalized
  }
  const db = await openDB()
  try {
    const tx = db.transaction(DRILLS_STORE, 'readwrite')
    tx.objectStore(DRILLS_STORE).put(normalized)
    await idbTxDone(tx)
    return normalized
  } finally {
    db.close()
  }
}

export async function deleteLocalDrill(drillId: string): Promise<void> {
  if (!hasIndexedDB()) {
    memDrills.delete(drillId)
    for (const [aid, att] of memAttempts.entries()) {
      if (att.drillId === drillId) memAttempts.delete(aid)
    }
    return
  }
  const db = await openDB()
  try {
    const tx = db.transaction([DRILLS_STORE, ATTEMPTS_STORE], 'readwrite')
    tx.objectStore(DRILLS_STORE).delete(drillId)
    const idx = tx.objectStore(ATTEMPTS_STORE).index('drillId')
    const keys = await idbRequest(idx.getAllKeys(drillId))
    for (const k of keys) {
      tx.objectStore(ATTEMPTS_STORE).delete(k)
    }
    await idbTxDone(tx)
  } finally {
    db.close()
  }
}

export function createEmptyDrill(initialLayout?: Drill['layout']): Drill {
  const now = new Date().toISOString()
  return {
    ...normalizeDrill({
      id: makeId('drill'),
      name: '',
      instructions: '',
      difficulty: 'beginner',
      tags: [],
      visibility: 'private', // New drills always start as private (Section 6)
      layout: initialLayout ?? {
        balls: [
          { id: 'cue', position: { x: -0.35, y: 0 } },
          { id: 1, position: { x: 0.45, y: 0.2 } },
        ],
      },
      paths: [],
      targetZones: [],
      notes: [],
      strike: null,
      goal: { targetSuccesses: 7, outOfTries: 10 },
      referenceImages: [],
      createdAt: now,
      updatedAt: now,
    }),
    name: '', // Keep empty so the editor shows "New Drill" and placeholder text
  }
}

export function duplicateDrillRecord(source: Drill): Drill {
  const now = new Date().toISOString()
  const cloned = structuredClone(source)
  return normalizeDrill({
    ...cloned,
    id: makeId('drill'),
    name: `${source.name} (Copy)`,
    visibility: 'private', // Copies always start private
    isStarter: false,
    ownerId: null,
    ownerName: null,
    createdAt: now,
    updatedAt: now,
  })
}

export async function listLocalAttempts(drillId?: string): Promise<DrillAttempt[]> {
  if (!hasIndexedDB()) {
    const all = Array.from(memAttempts.values())
    const filtered = drillId ? all.filter((a) => a.drillId === drillId) : all
    return filtered.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
  }
  const db = await openDB()
  try {
    const tx = db.transaction(ATTEMPTS_STORE, 'readonly')
    const store = tx.objectStore(ATTEMPTS_STORE)
    const rows = drillId
      ? ((await idbRequest(store.index('drillId').getAll(drillId))) as DrillAttempt[])
      : ((await idbRequest(store.getAll())) as DrillAttempt[])
    return rows.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
  } finally {
    db.close()
  }
}

export async function addLocalAttempt(
  drillId: string,
  date: string,
  successes: number,
  tries: number,
  note = '',
): Promise<DrillAttempt> {
  const safeTries = Math.max(1, Math.round(tries))
  const safeSuccesses = Math.max(0, Math.min(safeTries, Math.round(successes)))
  const attempt: DrillAttempt = {
    schemaVersion: DRILL_SCHEMA_VERSION,
    id: makeId('attempt'),
    drillId,
    date: date || new Date().toISOString().slice(0, 10),
    successes: safeSuccesses,
    tries: safeTries,
    note: note.trim(),
    createdAt: new Date().toISOString(),
  }

  if (!hasIndexedDB()) {
    memAttempts.set(attempt.id, attempt)
    return attempt
  }

  const db = await openDB()
  try {
    const tx = db.transaction(ATTEMPTS_STORE, 'readwrite')
    tx.objectStore(ATTEMPTS_STORE).put(attempt)
    await idbTxDone(tx)
    return attempt
  } finally {
    db.close()
  }
}

export async function deleteLocalAttempt(attemptId: string): Promise<void> {
  if (!hasIndexedDB()) {
    memAttempts.delete(attemptId)
    return
  }
  const db = await openDB()
  try {
    const tx = db.transaction(ATTEMPTS_STORE, 'readwrite')
    tx.objectStore(ATTEMPTS_STORE).delete(attemptId)
    await idbTxDone(tx)
  } finally {
    db.close()
  }
}

/** Filter and search drills by text query, difficulty, tag, or favourite flag */
export function filterDrills(
  drills: readonly Drill[],
  filters: {
    query: string
    difficulty: DrillDifficulty | 'all'
    tag: string
    favouritesOnly: boolean
  },
): Drill[] {
  const q = filters.query.trim().toLowerCase()
  const tagFilter = filters.tag.trim().toLowerCase()

  return drills.filter((d) => {
    if (filters.favouritesOnly && !d.isFavourite) return false
    if (filters.difficulty !== 'all' && d.difficulty !== filters.difficulty) return false
    if (tagFilter && !d.tags.includes(tagFilter)) return false
    if (q) {
      const hay = `${d.name} ${d.instructions} ${d.tags.join(' ')}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })
}

export function buildExportBundle(
  drills: Drill[],
  attempts: DrillAttempt[],
  includesPrivateDrills = true,
): DrillExportBundle {
  return {
    schemaVersion: DRILL_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    app: 'pool-practice-app',
    includesPrivateDrills,
    drills,
    attempts,
  }
}

export interface ImportValidationResult {
  valid: boolean
  drills: Drill[]
  attempts: DrillAttempt[]
  errors: string[]
}

/**
 * Safely parse and validate a JSON import string. Rejects malformed files with clear messages.
 */
export function parseDrillImportJson(rawJson: string): ImportValidationResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    return { valid: false, drills: [], attempts: [], errors: ['File is not valid JSON.'] }
  }

  if (typeof parsed !== 'object' || parsed === null) {
    return { valid: false, drills: [], attempts: [], errors: ['Expected a JSON object at top level.'] }
  }

  const obj = parsed as Record<string, unknown>
  if (!Array.isArray(obj.drills)) {
    return {
      valid: false,
      drills: [],
      attempts: [],
      errors: ['Missing "drills" array. Please select a Pool Practice App export file.'],
    }
  }

  const errors: string[] = []
  const drills: Drill[] = []

  for (let i = 0; i < obj.drills.length; i++) {
    const item = obj.drills[i]
    if (typeof item !== 'object' || item === null) {
      errors.push(`Drill #${i + 1} is not an object.`)
      continue
    }
    const candidate = normalizeDrill(item as Partial<Drill>)
    const layoutCheck = validateLayout(candidate.layout)
    if (!layoutCheck.valid) {
      errors.push(`Drill "${candidate.name}": ${layoutCheck.errors.join('; ')}`)
      continue
    }
    drills.push(candidate)
  }

  const attempts: DrillAttempt[] = []
  if (Array.isArray(obj.attempts)) {
    for (const a of obj.attempts) {
      if (
        typeof a === 'object' &&
        a !== null &&
        typeof (a as DrillAttempt).drillId === 'string' &&
        typeof (a as DrillAttempt).tries === 'number' &&
        (a as DrillAttempt).tries > 0
      ) {
        const rawA = a as DrillAttempt
        attempts.push({
          schemaVersion: DRILL_SCHEMA_VERSION,
          id: typeof rawA.id === 'string' && rawA.id ? rawA.id : makeId('attempt'),
          drillId: rawA.drillId,
          date: typeof rawA.date === 'string' ? rawA.date : new Date().toISOString().slice(0, 10),
          successes: Math.max(0, Math.min(rawA.tries, Math.round(rawA.successes || 0))),
          tries: Math.max(1, Math.round(rawA.tries)),
          note: typeof rawA.note === 'string' ? rawA.note : '',
          createdAt: typeof rawA.createdAt === 'string' ? rawA.createdAt : new Date().toISOString(),
        })
      }
    }
  }

  if (drills.length === 0 && errors.length > 0) {
    return { valid: false, drills: [], attempts: [], errors }
  }

  return { valid: errors.length === 0, drills, attempts, errors }
}

export async function importBundleLocally(bundle: {
  drills: Drill[]
  attempts: DrillAttempt[]
}): Promise<{ importedDrills: number; importedAttempts: number }> {
  for (const d of bundle.drills) {
    await saveLocalDrill(d)
  }
  for (const a of bundle.attempts) {
    if (!hasIndexedDB()) {
      memAttempts.set(a.id, a)
    } else {
      const db = await openDB()
      try {
        const tx = db.transaction(ATTEMPTS_STORE, 'readwrite')
        tx.objectStore(ATTEMPTS_STORE).put(a)
        await idbTxDone(tx)
      } finally {
        db.close()
      }
    }
  }
  return { importedDrills: bundle.drills.length, importedAttempts: bundle.attempts.length }
}

/** Clear in-memory test state (for Vitest isolation) */
export function _resetMemoryStoreForTests(): void {
  memDrills.clear()
  memAttempts.clear()
  memSeeded = false
}
