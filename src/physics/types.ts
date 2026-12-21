import type { BallId, BallPlacement, CueStrike, PocketId, Point } from '../table/types'

export type SimulationEventType = 'collision' | 'cushion' | 'pot'

/** Cue ball's vertical roll state at the instant it first contacts the target ball */
export type CueContactState = 'draw' | 'stun' | 'rolling' | 'follow'

/** Table cloth speed feel presets (adjusts rolling & sliding friction) */
export type ClothSpeed = 'slow' | 'medium' | 'fast'

/** Snapshot of all balls still on the playing surface at a given simulation timestamp */
export interface SimulationFrame {
  timeMs: number
  balls: BallPlacement[]
}

export interface SimulationEvent {
  type: SimulationEventType
  /** Time in milliseconds since strike */
  timeMs: number
  ballId: BallId
  otherBallId?: BallId
  cushion?: string
  pocketId?: PocketId
  incidentSpeed: number
}

export interface SimulateOptions {
  /** Whether to record full sampled polyline paths per ball (disable during fast search) */
  recordPaths?: boolean
  /** Maximum simulation time in seconds before halting (default 14 s) */
  maxTimeSeconds?: number
  /** Minimum point spacing in metres for path sampling (default 0.008 m) */
  pathMinSpacing?: number
  /** Optional cloth speed override for this simulation */
  clothSpeed?: ClothSpeed
  /** When true, records time-stamped ball frames (~60 fps) for smooth animated playback */
  recordFrames?: boolean
  /** Interval between recorded frames in ms (default 16 ms ~= 60 fps) */
  frameIntervalMs?: number
  /** Optional explicit initial cue-ball speed in m/s (overrides strike.power mapping, e.g. for high-power break shots) */
  speedMsOverride?: number
  /** Optional explicit rolling friction override (for realistic Play Pool cloth feel without altering Shot Helper calibration) */
  rollingMuOverride?: number
  /** Optional explicit sliding friction override */
  slidingMuSOverride?: number
  /** Optional early-stop duration (ms) after first ball-ball collision (for sub-millisecond exact aim-guide probes) */
  stopAfterFirstCollisionMs?: number
}

export interface SimulationResult {
  /** Sampled 2D path in metres per ball (when recordPaths is true; otherwise start/end/event points) */
  paths: Record<string, Point[]>
  events: SimulationEvent[]
  /** Final resting position in metres for every ball still on the table */
  finalPositions: Record<string, Point>
  /** Ball IDs pocketed, in the order they dropped */
  pocketedBalls: { id: BallId; pocketId?: PocketId; timeMs: number }[]
  /** First object ball contacted by the cue ball, or null if none */
  firstHitBallId: BallId | null
  /** Whether the cue ball was pocketed */
  cueBallScratched: boolean
  /** Number of rail/knuckle contacts by the cue ball */
  cueBallRailContacts: number
  /** Whether any ball hit a rail or was pocketed after the first ball-ball contact (legal rail requirement) */
  legalRailOrPotAfterHit: boolean
  /** True if all balls came to rest cleanly without exceeding time or collision depth */
  stoppedCleanly: boolean
  /** Cue strike applied */
  strike: CueStrike
  /** Aim angle in radians (+x = 0, +y = PI/2) */
  aimAngle: number
  /** Exact cue-ball vertical roll state at first ball-ball contact */
  cueContactState?: CueContactState
  /** Roll ratio v_roll / |v| at first ball-ball contact (<0 draw, ~0 stun, ~1 natural roll, >1 follow) */
  cueContactRollRatio?: number
  /** Time-stamped frames for animated shot playback (populated only when recordFrames: true) */
  frames?: SimulationFrame[]
  /** Total simulated shot duration in ms (populated when recordFrames: true) */
  durationMs?: number
}
