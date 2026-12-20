export type ObjectBallId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15
export type BallId = 'cue' | ObjectBallId

/** Coordinates in metres from the table centre. x: long side (-1.27..+1.27), y: short side (-0.635..+0.635) */
export interface Point {
  x: number
  y: number
}

export interface BallPlacement {
  id: BallId
  position: Point
}

/** Each ball id appears at most once. Stored in metres, never pixels. */
export interface Layout {
  balls: BallPlacement[]
}

/** negative tipsRight = left spin; negative tipsHigh = low/draw; power 1-10 */
export interface CueStrike {
  tipsRight: number
  tipsHigh: number
  power: number
}

export const SCHEMA_VERSION = 1

export type SavedLayoutSource = 'manual' | 'photo-trace'

export interface SavedLayout {
  schemaVersion: number
  id: string
  name: string
  /** Whether this layout was placed manually or traced from a table photo (coordinates only, no photo saved) */
  source?: SavedLayoutSource
  createdAt: string
  updatedAt: string
  layout: Layout
}

export type PocketId =
  | 'top-left'
  | 'top-middle'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-middle'
  | 'bottom-right'

export interface PocketSpec {
  id: PocketId
  center: Point
  /** Approximate mouth radius in metres for visual rendering & geometry checks */
  radius: number
  isCorner: boolean
}
