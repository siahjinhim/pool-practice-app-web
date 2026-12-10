import type { CueStrike, Layout, Point } from '../table'

export const DRILL_SCHEMA_VERSION = 1

export type DrillDifficulty = 'beginner' | 'intermediate' | 'advanced'
export type DrillVisibility = 'private' | 'public'

export interface DrawnPath {
  id: string
  kind: 'cue' | 'object'
  style: 'solid' | 'dotted'
  /** Two or more points in table metres (supports optional bends) */
  points: Point[]
}

export interface TargetZone {
  id: string
  center: Point
  /** Radius in metres along x and y */
  radiusX: number
  radiusY: number
  label?: string
}

export interface TableNote {
  id: string
  position: Point
  text: string
}

export interface ReferenceImage {
  id: string
  /** Compressed data URL (metadata/EXIF stripped) or signed cloud URL */
  dataUrl: string
  /** Optional storage path when synced to Supabase Storage */
  storagePath?: string
  caption?: string
  width: number
  height: number
  sizeBytes: number
  addedAt: string
}

export interface SuccessGoal {
  targetSuccesses: number
  outOfTries: number
}

export interface Drill {
  schemaVersion: number
  id: string
  name: string
  instructions: string
  difficulty: DrillDifficulty
  tags: string[]
  visibility: DrillVisibility
  layout: Layout
  paths: DrawnPath[]
  targetZones: TargetZone[]
  notes: TableNote[]
  strike: CueStrike | null
  goal: SuccessGoal
  referenceImages: ReferenceImage[]
  isStarter?: boolean
  isFavourite?: boolean
  ownerId?: string | null
  ownerName?: string | null
  createdAt: string
  updatedAt: string
}

export interface DrillAttempt {
  schemaVersion: number
  id: string
  drillId: string
  date: string // YYYY-MM-DD
  successes: number
  tries: number
  note: string
  createdAt: string
}

export interface DrillExportBundle {
  schemaVersion: number
  exportedAt: string
  app: 'pool-practice-app'
  includesPrivateDrills: boolean
  drills: Drill[]
  attempts: DrillAttempt[]
}
