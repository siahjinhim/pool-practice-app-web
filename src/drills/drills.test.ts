import { beforeEach, describe, expect, it } from 'vitest'
import { validateLayout } from '../table'
import { STARTER_DRILLS } from './starterDrills'
import {
  _resetMemoryStoreForTests,
  addLocalAttempt,
  buildExportBundle,
  createEmptyDrill,
  deleteLocalDrill,
  duplicateDrillRecord,
  filterDrills,
  importBundleLocally,
  listLocalAttempts,
  listLocalDrills,
  parseDrillImportJson,
  saveLocalDrill,
} from './storage'
import { DRILL_SCHEMA_VERSION } from './types'

describe('Drill Planner storage, starter drills, and import/export', () => {
  beforeEach(() => {
    _resetMemoryStoreForTests()
  })

  it('includes 10 valid original starter drills covering stop, follow, draw, 1-rail, and 3-ball run-outs', () => {
    expect(STARTER_DRILLS).toHaveLength(10)
    const allTags = new Set<string>()
    for (const drill of STARTER_DRILLS) {
      expect(drill.schemaVersion).toBe(DRILL_SCHEMA_VERSION)
      expect(validateLayout(drill.layout).valid).toBe(true)
      expect(drill.paths.length).toBeGreaterThanOrEqual(2)
      expect(drill.targetZones.length).toBeGreaterThanOrEqual(1)
      for (const t of drill.tags) allTags.add(t)
    }
    expect(allTags.has('stop')).toBe(true)
    expect(allTags.has('follow')).toBe(true)
    expect(allTags.has('draw')).toBe(true)
    expect(allTags.has('one-rail')).toBe(true)
    expect(allTags.has('3-ball')).toBe(true)
  })

  it('supports create, edit, duplicate, delete, search, filter, and attempt logging', async () => {
    const seeded = await listLocalDrills()
    expect(seeded).toHaveLength(10)

    const custom = createEmptyDrill()
    expect(custom.name).toBe('')
    custom.name = 'Custom Bank-Free Cut'
    custom.difficulty = 'intermediate'
    custom.tags = ['cut', 'practice']
    expect(custom.visibility).toBe('private')

    await saveLocalDrill(custom)
    let all = await listLocalDrills()
    expect(all).toHaveLength(11)

    const dup = duplicateDrillRecord(custom)
    expect(dup.id).not.toBe(custom.id)
    expect(dup.name).toContain('(Copy)')
    await saveLocalDrill(dup)
    all = await listLocalDrills()
    expect(all).toHaveLength(12)

    const filtered = filterDrills(all, {
      query: 'bank-free',
      difficulty: 'intermediate',
      tag: 'cut',
      favouritesOnly: false,
    })
    expect(filtered).toHaveLength(2)

    // Log attempts
    await addLocalAttempt(custom.id, '2026-06-01', 7, 10, 'Felt smooth')
    await addLocalAttempt(custom.id, '2026-06-02', 9, 10, 'Great speed')
    const attempts = await listLocalAttempts(custom.id)
    expect(attempts).toHaveLength(2)
    expect(attempts[0]!.successes).toBe(9)

    // Deleting drill also cleans up its attempts
    await deleteLocalDrill(custom.id)
    expect(await listLocalAttempts(custom.id)).toHaveLength(0)
  })

  it('round-trips JSON export/import and rejects malformed files cleanly', async () => {
    const drills = await listLocalDrills()
    await addLocalAttempt(drills[0]!.id, '2026-06-05', 8, 10, 'Solid')
    const attempts = await listLocalAttempts()

    const bundle = buildExportBundle(drills, attempts, true)
    const raw = JSON.stringify(bundle)

    const parsed = parseDrillImportJson(raw)
    expect(parsed.valid).toBe(true)
    expect(parsed.drills).toHaveLength(10)
    expect(parsed.attempts).toHaveLength(1)

    _resetMemoryStoreForTests()
    await importBundleLocally(parsed)
    expect((await listLocalDrills()).length).toBeGreaterThanOrEqual(10)
    expect(await listLocalAttempts()).toHaveLength(1)

    // Malformed JSON
    expect(parseDrillImportJson('{not json').valid).toBe(false)
    // Missing drills array
    expect(parseDrillImportJson('{"hello": 1}').valid).toBe(false)
    // Overlapping balls rejected
    const badBalls = JSON.stringify({
      schemaVersion: 1,
      drills: [
        {
          id: 'bad',
          name: 'Bad',
          layout: {
            balls: [
              { id: 'cue', position: { x: 0, y: 0 } },
              { id: 1, position: { x: 0.001, y: 0 } },
            ],
          },
        },
      ],
    })
    expect(parseDrillImportJson(badBalls).valid).toBe(false)
  })
})
