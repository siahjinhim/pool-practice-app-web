import type { CueStrike, Layout, ObjectBallId, PocketId, Point } from '../table/model'
import type { ClothSpeed, CueContactState, SimulationResult } from '../physics'

export type RecommendationKind =
  | 'direct-pot'
  | 'bank-1-rail'
  | 'kick-1-rail'
  | 'kick-2-rail'
  | 'legal-hit-only'
  | 'no-shot'

export interface LookaheadStep {
  ballId: ObjectBallId
  pocketId?: PocketId
  strike: CueStrike
  aimAngle: number
  cuePath: Point[]
  objectPath: Point[]
  ghostBall?: Point
  finalCuePosition?: Point
  landingZone?: Point[]
  layoutBefore: Layout
  layoutAfter: Layout
  reason: string
  cueBallRailContacts: number
  isPot: boolean
  contactState?: CueContactState
}

export interface AlternativeRunout {
  /** Short summary label, e.g. "1 tip low, 5/10, 1 rail" */
  summary: string
  fullPlan: LookaheadStep[]
  stalledAtBallId: ObjectBallId | null
  totalScore: number
}

export type ShotOptionKind = 'run-out' | 'early-9' | 'combo' | 'safety' | 'bank-1-rail' | 'tough-cut'

export interface ShotOption {
  id: ShotOptionKind
  /** Short tab label, e.g. "Safety", "Early 9-Ball", "2-Ball Combo", "1-Rail Bank", "Tough Cut" */
  tabLabel: string
  /** Badge label shown inside the recommendation card */
  badgeLabel: string
  /** Secondary subtitle shown inside the tab button */
  meta: string
  headline: string
  reason: string
  targetPocketId?: PocketId
  /** Secondary object ball potted in a 2-ball combo or early-9 shot */
  secondaryBallId?: ObjectBallId
  strike: CueStrike
  aimAngle: number
  ghostBall?: Point
  simulation: SimulationResult
  landingZone?: Point[]
  contactState?: CueContactState
  fullPlan?: LookaheadStep[]
  stalledAtBallId?: ObjectBallId | null
  isPot: boolean
}

export interface ShotRecommendation {
  kind: RecommendationKind
  /** Short plain-English headline label */
  label: string
  /** One short sentence built from templates explaining why this shot was chosen */
  reason: string
  /** True for kicks and general disclaimer; UI always reminds that paths are approximate */
  isApproximate: boolean
  /** Lowest-numbered target ball being played */
  targetBallId: ObjectBallId | null
  /** Target pocket if a pot is being played */
  targetPocketId?: PocketId
  /** Recommended cue strike */
  strike?: CueStrike
  /** Aim angle in radians (+x = 0, +y = PI/2) */
  aimAngle?: number
  /** Ghost ball position (cue ball centre at ideal first contact) */
  ghostBall?: Point
  /** Full physics-simulated result of the chosen shot */
  simulation?: SimulationResult
  /** Shaded landing zone polygon (metres) around cue ball stopping points from perturbation sims */
  landingZone?: Point[]
  /** Rough simulated position plan for the next two balls (used for clean table overlay) */
  nextTwoBalls?: LookaheadStep[]
  /** Full step-by-step run-out plan starting at Shot 1 and extending through all remaining balls on the table */
  fullPlan?: LookaheadStep[]
  /** If the run-out plan could not continue past a later ball, the ball ID where it stalled */
  stalledAtBallId?: ObjectBallId | null
  /** Optional genuinely distinct alternative full-table route (Plan B) so players can compare lines */
  alternativePlan?: AlternativeRunout | null
  /** True when the best direct pot is a low-percentage tough cut (e.g. long thin cut down a rail) */
  isToughPot?: boolean
  /** Optional tactical choices (Safety / 1-Rail Bank / Tough Cut) when no easy direct pot exists */
  shotOptions?: ShotOption[]
  /** Default option tab ID to show in the UI when shotOptions are present */
  defaultOptionId?: ShotOptionKind
  /** Exact cue-ball roll state at first contact (stun vs rolling vs draw vs follow) */
  contactState?: CueContactState
  /** True when the recommendation was computed with Ball in Hand */
  isBallInHand?: boolean
  /** Recommended cue-ball placement in metres when Ball in Hand is active */
  recommendedCuePosition?: Point
  /** Wall-clock compute time in ms (for diagnostics) */
  computeTimeMs: number
}

export interface RecommendOptions {
  /** When true, the recommender also chooses the optimal cue ball placement anywhere on the table */
  ballInHand?: boolean
  /** Table cloth speed feel ('slow' | 'medium' | 'fast', default 'medium') */
  clothSpeed?: ClothSpeed
}
