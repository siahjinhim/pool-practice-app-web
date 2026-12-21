import {
  BALL_DIAMETER,
  FOOT_SPOT,
  HEAD_SPOT,
  clampToPlayingSurface,
  getSortedObjectBalls,
  resolveBallPosition,
  type BallId,
  type BallPlacement,
  type Layout,
  type ObjectBallId,
  type PocketId,
  type Point,
} from '../table/model'
import type { ClothSpeed, SimulationResult } from '../physics'

export type GameMode = '8-ball' | '9-ball' | '10-ball'
export type PlayerId = 1 | 2
export type BallGroup = 'solids' | 'stripes' | null
export type CallPocketSelection = PocketId | 'safety'

export const POCKET_LABELS: Record<PocketId, string> = {
  'top-left': 'Top Left',
  'top-middle': 'Top Side',
  'top-right': 'Top Right',
  'bottom-left': 'Bot Left',
  'bottom-middle': 'Bot Side',
  'bottom-right': 'Bot Right',
}

/**
 * Play Pool mini-game cloth friction overrides (keeps Shot Helper's physics presets completely untouched).
 * Medium cloth (mu = 0.025 -> a_roll ~ 0.173 m/s^2) matches real-world 9 ft pool hall cloth deceleration
 * so normal shots stop crisply instead of skating endlessly like an ice rink!
 */
export const GAME_CLOTH_FRICTION: Record<ClothSpeed, { rollingMu: number; slidingMuS: number }> = {
  slow: { rollingMu: 0.038, slidingMuS: 0.22 },
  medium: { rollingMu: 0.025, slidingMuS: 0.17 },
  fast: { rollingMu: 0.016, slidingMuS: 0.13 },
}

export interface GameState {
  mode: GameMode
  layout: Layout
  currentPlayer: PlayerId
  /** Assigned groups for 8-ball (null while table is open) */
  groups: { 1: BallGroup; 2: BallGroup }
  isBreakShot: boolean
  ballInHand: boolean
  /** True on opening break when cue ball is restricted behind the head string */
  kitchenOnly: boolean
  pocketedByPlayer: { 1: ObjectBallId[]; 2: ObjectBallId[] }
  winner: PlayerId | null
  winReason: string | null
  statusMessage: string
  lastShotFoul: boolean
  shotCount: number
}

export function isSolidBall(id: ObjectBallId): boolean {
  return id >= 1 && id <= 7
}

export function isStripeBall(id: ObjectBallId): boolean {
  return id >= 9 && id <= 15
}

export function ballGroupOf(id: ObjectBallId): BallGroup {
  if (isSolidBall(id)) return 'solids'
  if (isStripeBall(id)) return 'stripes'
  return null
}

function otherPlayer(p: PlayerId): PlayerId {
  return p === 1 ? 2 : 1
}

/**
 * Dedicated Play Pool mini-game power curve (in m/s), tuned to match GAME_CLOTH_FRICTION:
 * - Power 1 (0.95 m/s): crisp, usable touch shot (~1.5 m roll on medium cloth).
 * - Power 5 (2.05 m/s): natural medium stroke (~2.5 table lengths, settles crisply with no ice-skating).
 * - Power 10 (4.60 m/s): hard power stroke for strong draw/follow without endless skating.
 * - Break Power 10 (9.20 m/s, ~20.6 mph): pro break speed that explodes 8/9/10-ball racks open!
 */
const GAME_NORMAL_SPEEDS_MS: readonly number[] = [
  0.95, // 1: touch
  1.20, // 2: soft
  1.46, // 3: soft-medium
  1.74, // 4: medium-soft
  2.05, // 5: medium
  2.42, // 6: medium-firm
  2.84, // 7: firm
  3.34, // 8: strong
  3.92, // 9: hard
  4.60, // 10: max power
]

const GAME_BREAK_SPEEDS_MS: readonly number[] = [
  1.05, // 1: soft break
  1.65, // 2
  2.35, // 3
  3.15, // 4
  4.05, // 5
  5.05, // 6
  6.10, // 7
  7.20, // 8: firm break
  8.20, // 9: strong break
  9.20, // 10: pro max break (~20.6 mph)
]

export function gamePowerToSpeedMs(power: number, isBreakShot: boolean): number {
  const table = isBreakShot ? GAME_BREAK_SPEEDS_MS : GAME_NORMAL_SPEEDS_MS
  const clamped = Math.max(1, Math.min(10, power))
  const idx = clamped - 1
  const lo = Math.floor(idx)
  const hi = Math.min(9, Math.ceil(idx))
  const t = idx - lo
  return table[lo]! * (1 - t) + table[hi]! * t
}

/**
 * Build a tightly racked, zero-overlap opening break layout for 8-ball, 9-ball, or 10-ball.
 */
export function createOpeningRack(mode: GameMode): Layout {
  const sp = BALL_DIAMETER + 0.00025 // ultra-tight 0.25 mm tournament rack spacing for explosive break transfer
  const rowDx = sp * Math.sqrt(3) / 2
  const balls: BallPlacement[] = [{ id: 'cue', position: { x: HEAD_SPOT.x, y: HEAD_SPOT.y } }]

  if (mode === '9-ball') {
    // Standard 9-ball diamond: 1-ball at apex, 9-ball in center, 2-8 around
    const coords: { id: ObjectBallId; row: number; offset: number }[] = [
      { id: 1, row: 0, offset: 0 },
      { id: 2, row: 1, offset: -0.5 },
      { id: 3, row: 1, offset: 0.5 },
      { id: 4, row: 2, offset: -1 },
      { id: 9, row: 2, offset: 0 },
      { id: 5, row: 2, offset: 1 },
      { id: 6, row: 3, offset: -0.5 },
      { id: 7, row: 3, offset: 0.5 },
      { id: 8, row: 4, offset: 0 },
    ]
    for (const c of coords) {
      balls.push({
        id: c.id,
        position: {
          x: FOOT_SPOT.x + c.row * rowDx,
          y: FOOT_SPOT.y + c.offset * sp,
        },
      })
    }
    return { balls }
  }

  if (mode === '10-ball') {
    // Standard 10-ball triangle: 1-ball at apex, 10-ball in row 3 center, 2 & 3 on back corners
    const rows: ObjectBallId[][] = [
      [1],
      [4, 5],
      [6, 10, 7],
      [2, 8, 9, 3],
    ]
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r]!
      for (let i = 0; i < row.length; i++) {
        const yOff = (i - (row.length - 1) / 2) * sp
        balls.push({
          id: row[i]!,
          position: {
            x: FOOT_SPOT.x + r * rowDx,
            y: FOOT_SPOT.y + yOff,
          },
        })
      }
    }
    return { balls }
  }

  // Standard 8-ball 15-ball triangle: 8-ball dead center, one solid & one stripe in back corners
  const rows: ObjectBallId[][] = [
    [1],
    [9, 2],
    [3, 8, 10],
    [11, 4, 12, 5],
    [6, 13, 7, 14, 15],
  ]
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]!
    for (let i = 0; i < row.length; i++) {
      const yOff = (i - (row.length - 1) / 2) * sp
      balls.push({
        id: row[i]!,
        position: {
          x: FOOT_SPOT.x + r * rowDx,
          y: FOOT_SPOT.y + yOff,
        },
      })
    }
  }
  return { balls }
}

export function createInitialGameState(mode: GameMode): GameState {
  const modeLabel = mode === '8-ball' ? '8-Ball' : mode === '9-ball' ? '9-Ball' : '10-Ball'
  return {
    mode,
    layout: createOpeningRack(mode),
    currentPlayer: 1,
    groups: { 1: null, 2: null },
    isBreakShot: true,
    ballInHand: true,
    kitchenOnly: true,
    pocketedByPlayer: { 1: [], 2: [] },
    winner: null,
    winReason: null,
    statusMessage: `${modeLabel} — Player 1 breaks! Drag the cue ball behind the line or aim & shoot.`,
    lastShotFoul: false,
    shotCount: 0,
  }
}

/**
 * Determine which object ball IDs are legal FIRST contacts for the current player.
 */
export function getLegalTargetBallIds(state: GameState): ObjectBallId[] {
  const remaining = getSortedObjectBalls(state.layout).map((b) => b.id)
  if (remaining.length === 0) return []

  if (state.mode === '9-ball' || state.mode === '10-ball') {
    return [remaining[0]!]
  }

  // 8-ball rules
  if (state.isBreakShot) {
    return remaining
  }
  const myGroup = state.groups[state.currentPlayer]
  if (myGroup === null) {
    // Open table: any solid or stripe (NOT the 8-ball first!)
    const nonEight = remaining.filter((id) => id !== 8)
    return nonEight.length > 0 ? nonEight : remaining
  }
  const myBalls = remaining.filter((id) => ballGroupOf(id) === myGroup)
  if (myBalls.length > 0) return myBalls
  // All 7 of player's group cleared -> now shooting for the 8-ball!
  return remaining.includes(8) ? [8] : []
}

/** Place a re-spotted ball cleanly near `preferred` without overlapping any existing ball */
function spotBallCleanly(balls: BallPlacement[], id: BallId, preferred: Point): BallPlacement[] {
  const without = balls.filter((b) => b.id !== id)
  // Try preferred spot first, then step slightly backward/forward along centre line
  const probes: Point[] = [
    preferred,
    { x: preferred.x + 0.065, y: preferred.y },
    { x: preferred.x - 0.065, y: preferred.y },
    { x: preferred.x + 0.13, y: preferred.y },
    { x: preferred.x - 0.13, y: preferred.y },
    { x: preferred.x, y: preferred.y + 0.08 },
    { x: preferred.x, y: preferred.y - 0.08 },
    { x: 0, y: 0 },
  ]
  for (const probe of probes) {
    const resolved = resolveBallPosition(probe, without, id)
    if (resolved) {
      return [...without, { id, position: resolved }]
    }
  }
  return [...without, { id, position: { ...preferred } }]
}

/**
 * Build post-shot layout from SimulationResult (keeping non-pocketed balls at finalPositions,
 * cleanly clamped inside the playing surface with zero pocket-jaw/cluster overlap).
 */
function buildLayoutAfterSim(prevLayout: Layout, sim: SimulationResult): Layout {
  const pocketedIds = new Set<BallId>(sim.pocketedBalls.map((p) => p.id))
  const balls: BallPlacement[] = []
  for (const b of prevLayout.balls) {
    if (pocketedIds.has(b.id)) continue
    const pos = sim.finalPositions[String(b.id)]
    if (pos) {
      const safePos = resolveBallPosition(pos, balls, b.id) ?? clampToPlayingSurface(pos)
      balls.push({ id: b.id, position: { ...safePos } })
    }
  }
  return { balls }
}

/**
 * Evaluate a completed shot under official 8-ball, 9-ball, or WPA 10-ball rules,
 * returning the updated GameState (next player turn, groups, fouls, Ball in Hand, or winner).
 * For non-break 10-ball shots, `calledPocket` enforces official WPA Call Pocket + no early 10-ball win!
 */
export function evaluateGameShot(
  state: GameState,
  sim: SimulationResult,
  calledPocket?: CallPocketSelection | null,
): GameState {
  if (state.winner !== null) return state

  const shooter = state.currentPlayer
  const opponent = otherPlayer(shooter)
  const legalTargets = getLegalTargetBallIds(state)

  const pottedObjects = sim.pocketedBalls
    .map((p) => p.id)
    .filter((id): id is ObjectBallId => id !== 'cue')
  const scratched = sim.cueBallScratched
  const firstHit = sim.firstHitBallId
  const hitLegalFirst =
    firstHit !== null && firstHit !== 'cue' && legalTargets.includes(firstHit)

  // Determine basic foul conditions
  let foulReason: string | null = null
  if (scratched) {
    foulReason = 'Scratch (cue ball pocketed)'
  } else if (firstHit === null) {
    foulReason = 'No object ball hit'
  } else if (!hitLegalFirst) {
    foulReason =
      state.mode === '8-ball'
        ? `Wrong ball hit first (${firstHit}-ball)`
        : `Must hit the ${legalTargets[0]}-ball first (hit ${firstHit}-ball)`
  } else if (!sim.legalRailOrPotAfterHit) {
    foulReason = 'No ball reached a rail after contact'
  }

  let nextBalls = buildLayoutAfterSim(state.layout, sim).balls
  const nextPocketedByPlayer = {
    1: [...state.pocketedByPlayer[1]],
    2: [...state.pocketedByPlayer[2]],
  }
  for (const pid of pottedObjects) {
    if (!nextPocketedByPlayer[shooter].includes(pid)) {
      nextPocketedByPlayer[shooter].push(pid)
    }
  }

  // Always restore cue ball onto table if scratched (with Ball in Hand for next player)
  if (scratched || !nextBalls.some((b) => b.id === 'cue')) {
    nextBalls = spotBallCleanly(nextBalls, 'cue', HEAD_SPOT)
  }

  // ===================== 9-BALL RULES =====================
  if (state.mode === '9-ball') {
    const pottedNine = pottedObjects.includes(9)

    if (pottedNine && !foulReason) {
      return {
        ...state,
        layout: { balls: nextBalls },
        isBreakShot: false,
        ballInHand: false,
        kitchenOnly: false,
        pocketedByPlayer: nextPocketedByPlayer,
        winner: shooter,
        winReason: state.isBreakShot
          ? `Player ${shooter} sank the 9-ball on the break!`
          : `Player ${shooter} legally pocketed the 9-ball!`,
        statusMessage: `🏆 Player ${shooter} wins the 9-Ball rack!`,
        lastShotFoul: false,
        shotCount: state.shotCount + 1,
      }
    }

    // If 9-ball dropped on a foul, re-spot it near the foot spot
    if (pottedNine && foulReason) {
      nextBalls = spotBallCleanly(nextBalls, 9, FOOT_SPOT)
      nextPocketedByPlayer[shooter] = nextPocketedByPlayer[shooter].filter((id) => id !== 9)
    }

    if (foulReason) {
      return {
        ...state,
        layout: { balls: nextBalls },
        currentPlayer: opponent,
        isBreakShot: false,
        ballInHand: true,
        kitchenOnly: false,
        pocketedByPlayer: nextPocketedByPlayer,
        statusMessage: `Foul: ${foulReason}. Ball in hand for Player ${opponent}!`,
        lastShotFoul: true,
        shotCount: state.shotCount + 1,
      }
    }

    if (pottedObjects.length > 0) {
      const nextLowest = getSortedObjectBalls({ balls: nextBalls })[0]?.id
      return {
        ...state,
        layout: { balls: nextBalls },
        currentPlayer: shooter,
        isBreakShot: false,
        ballInHand: false,
        kitchenOnly: false,
        pocketedByPlayer: nextPocketedByPlayer,
        statusMessage: `Player ${shooter} potted ${pottedObjects.map((b) => `${b}-ball`).join(', ')}! Shoot again${nextLowest ? ` (next: ${nextLowest}-ball)` : ''}.`,
        lastShotFoul: false,
        shotCount: state.shotCount + 1,
      }
    }

    const nextLowest = getSortedObjectBalls({ balls: nextBalls })[0]?.id
    return {
      ...state,
      layout: { balls: nextBalls },
      currentPlayer: opponent,
      isBreakShot: false,
      ballInHand: false,
      kitchenOnly: false,
      pocketedByPlayer: nextPocketedByPlayer,
      statusMessage: `Player ${opponent}'s turn${nextLowest ? ` — hit the ${nextLowest}-ball first.` : '.'}`,
      lastShotFoul: false,
      shotCount: state.shotCount + 1,
    }
  }

  // ===================== OFFICIAL WPA 10-BALL RULES =====================
  if (state.mode === '10-ball') {
    const pottedTenRecord = sim.pocketedBalls.find((p) => p.id === 10)
    const pottedTen = Boolean(pottedTenRecord)
    const hadOtherBallsBefore = state.layout.balls.some((b) => b.id !== 'cue' && b.id !== 10)

    // 10-Ball Opening Break: NO break-and-win on the 10-ball (always re-spots!)
    if (state.isBreakShot) {
      if (pottedTen) {
        nextBalls = spotBallCleanly(nextBalls, 10, FOOT_SPOT)
        nextPocketedByPlayer[shooter] = nextPocketedByPlayer[shooter].filter((id) => id !== 10)
      }

      if (foulReason) {
        return {
          ...state,
          layout: { balls: nextBalls },
          currentPlayer: opponent,
          isBreakShot: false,
          ballInHand: true,
          kitchenOnly: false,
          pocketedByPlayer: nextPocketedByPlayer,
          statusMessage: `Foul on break: ${foulReason}${pottedTen ? ' (10-ball re-spotted)' : ''}. Ball in hand for Player ${opponent}!`,
          lastShotFoul: true,
          shotCount: state.shotCount + 1,
        }
      }

      const nextLowest = getSortedObjectBalls({ balls: nextBalls })[0]?.id
      if (pottedObjects.length > 0) {
        const lowerPotted = pottedObjects.filter((id) => id !== 10)
        const breakSummary = pottedTen
          ? lowerPotted.length > 0
            ? `10-ball re-spotted (no break win in 10-Ball) and ${lowerPotted.map((b) => `${b}-ball`).join(', ')} dropped`
            : '10-ball dropped on break and was re-spotted (no break win in 10-Ball)'
          : `Player ${shooter} potted ${pottedObjects.map((b) => `${b}-ball`).join(', ')} on the break`
        return {
          ...state,
          layout: { balls: nextBalls },
          currentPlayer: shooter,
          isBreakShot: false,
          ballInHand: false,
          kitchenOnly: false,
          pocketedByPlayer: nextPocketedByPlayer,
          statusMessage: `${breakSummary}! Player ${shooter} shoots again — call a pocket${nextLowest ? ` (${nextLowest}-ball first)` : ''}.`,
          lastShotFoul: false,
          shotCount: state.shotCount + 1,
        }
      }

      return {
        ...state,
        layout: { balls: nextBalls },
        currentPlayer: opponent,
        isBreakShot: false,
        ballInHand: false,
        kitchenOnly: false,
        pocketedByPlayer: nextPocketedByPlayer,
        statusMessage: `Dry break — Player ${opponent}'s turn! Call a pocket${nextLowest ? ` (hit ${nextLowest}-ball first)` : ''}.`,
        lastShotFoul: false,
        shotCount: state.shotCount + 1,
      }
    }

    // 10-Ball Non-Break Foul -> re-spot 10-ball if it dropped, Ball in Hand for opponent
    if (foulReason) {
      if (pottedTen) {
        nextBalls = spotBallCleanly(nextBalls, 10, FOOT_SPOT)
        nextPocketedByPlayer[shooter] = nextPocketedByPlayer[shooter].filter((id) => id !== 10)
      }
      return {
        ...state,
        layout: { balls: nextBalls },
        currentPlayer: opponent,
        isBreakShot: false,
        ballInHand: true,
        kitchenOnly: false,
        pocketedByPlayer: nextPocketedByPlayer,
        statusMessage: `Foul: ${foulReason}${pottedTen ? ' (10-ball re-spotted)' : ''}. Ball in hand for Player ${opponent}!`,
        lastShotFoul: true,
        shotCount: state.shotCount + 1,
      }
    }

    // Legal non-foul 10-Ball shot! Check Call Pocket & Early-10 rules.
    const calledRealPocket: PocketId | null =
      calledPocket && calledPocket !== 'safety' ? calledPocket : null
    const lowerPottedInCalled = calledRealPocket
      ? sim.pocketedBalls
          .filter((p) => p.id !== 'cue' && p.id !== 10 && p.pocketId === calledRealPocket)
          .map((p) => p.id as ObjectBallId)
      : []

    if (pottedTen) {
      // Early 10-ball (while lower balls 1..9 were still on the table): NEVER wins, always re-spots!
      if (hadOtherBallsBefore) {
        nextBalls = spotBallCleanly(nextBalls, 10, FOOT_SPOT)
        nextPocketedByPlayer[shooter] = nextPocketedByPlayer[shooter].filter((id) => id !== 10)
        const nextLowest = getSortedObjectBalls({ balls: nextBalls })[0]?.id

        if (lowerPottedInCalled.length > 0 && calledRealPocket) {
          return {
            ...state,
            layout: { balls: nextBalls },
            currentPlayer: shooter,
            isBreakShot: false,
            ballInHand: false,
            kitchenOnly: false,
            pocketedByPlayer: nextPocketedByPlayer,
            statusMessage: `Early 10-ball re-spotted (no early win in 10-Ball). Player ${shooter} made ${lowerPottedInCalled.map((b) => `${b}-ball`).join(', ')} in ${POCKET_LABELS[calledRealPocket]} — shoot again${nextLowest ? ` (${nextLowest}-ball)` : ''}!`,
            lastShotFoul: false,
            shotCount: state.shotCount + 1,
          }
        }

        return {
          ...state,
          layout: { balls: nextBalls },
          currentPlayer: opponent,
          isBreakShot: false,
          ballInHand: false,
          kitchenOnly: false,
          pocketedByPlayer: nextPocketedByPlayer,
          statusMessage: `Early 10-ball re-spotted (no early win in 10-Ball) — no foul, Player ${opponent}'s turn${nextLowest ? ` (${nextLowest}-ball first)` : ''}.`,
          lastShotFoul: false,
          shotCount: state.shotCount + 1,
        }
      }

      // 10-ball WAS the final object ball on the table! Must drop into the CALLED pocket to win!
      if (calledRealPocket && pottedTenRecord && pottedTenRecord.pocketId === calledRealPocket) {
        return {
          ...state,
          layout: { balls: nextBalls },
          isBreakShot: false,
          ballInHand: false,
          kitchenOnly: false,
          pocketedByPlayer: nextPocketedByPlayer,
          winner: shooter,
          winReason: `Player ${shooter} legally called and pocketed the 10-ball in ${POCKET_LABELS[calledRealPocket]}!`,
          statusMessage: `🏆 Player ${shooter} wins the 10-Ball rack!`,
          lastShotFoul: false,
          shotCount: state.shotCount + 1,
        }
      }

      // Final 10-ball went into an UNCALLED pocket (or safety) -> re-spot 10-ball, no foul, pass turn!
      nextBalls = spotBallCleanly(nextBalls, 10, FOOT_SPOT)
      nextPocketedByPlayer[shooter] = nextPocketedByPlayer[shooter].filter((id) => id !== 10)
      return {
        ...state,
        layout: { balls: nextBalls },
        currentPlayer: opponent,
        isBreakShot: false,
        ballInHand: false,
        kitchenOnly: false,
        pocketedByPlayer: nextPocketedByPlayer,
        statusMessage: `10-ball dropped in an uncalled pocket — re-spotted! No foul, Player ${opponent}'s turn.`,
        lastShotFoul: false,
        shotCount: state.shotCount + 1,
      }
    }

    // 10-ball did NOT drop (clean legal shot)
    const nextLowest = getSortedObjectBalls({ balls: nextBalls })[0]?.id

    if (calledPocket === 'safety') {
      return {
        ...state,
        layout: { balls: nextBalls },
        currentPlayer: opponent,
        isBreakShot: false,
        ballInHand: false,
        kitchenOnly: false,
        pocketedByPlayer: nextPocketedByPlayer,
        statusMessage: `Safety played — Player ${opponent}'s turn${nextLowest ? ` (hit ${nextLowest}-ball first)` : ''}.`,
        lastShotFoul: false,
        shotCount: state.shotCount + 1,
      }
    }

    if (lowerPottedInCalled.length > 0 && calledRealPocket) {
      return {
        ...state,
        layout: { balls: nextBalls },
        currentPlayer: shooter,
        isBreakShot: false,
        ballInHand: false,
        kitchenOnly: false,
        pocketedByPlayer: nextPocketedByPlayer,
        statusMessage: `Player ${shooter} called & potted ${lowerPottedInCalled.map((b) => `${b}-ball`).join(', ')} in ${POCKET_LABELS[calledRealPocket]}! Shoot again${nextLowest ? ` (next: ${nextLowest}-ball)` : ''}.`,
        lastShotFoul: false,
        shotCount: state.shotCount + 1,
      }
    }

    if (pottedObjects.length > 0) {
      return {
        ...state,
        layout: { balls: nextBalls },
        currentPlayer: opponent,
        isBreakShot: false,
        ballInHand: false,
        kitchenOnly: false,
        pocketedByPlayer: nextPocketedByPlayer,
        statusMessage: `Uncalled pocket (fluke) — no foul, Player ${opponent}'s turn${nextLowest ? ` (hit ${nextLowest}-ball first)` : ''}.`,
        lastShotFoul: false,
        shotCount: state.shotCount + 1,
      }
    }

    return {
      ...state,
      layout: { balls: nextBalls },
      currentPlayer: opponent,
      isBreakShot: false,
      ballInHand: false,
      kitchenOnly: false,
      pocketedByPlayer: nextPocketedByPlayer,
      statusMessage: `Player ${opponent}'s turn — call a pocket${nextLowest ? ` (hit ${nextLowest}-ball first)` : ''}.`,
      lastShotFoul: false,
      shotCount: state.shotCount + 1,
    }
  }

  // ===================== 8-BALL RULES =====================
  const pottedEight = pottedObjects.includes(8)
  const myGroupBefore = state.groups[shooter]
  const wasShootingForEight =
    !state.isBreakShot &&
    myGroupBefore !== null &&
    !state.layout.balls.some((b) => b.id !== 'cue' && ballGroupOf(b.id) === myGroupBefore)

  if (pottedEight) {
    if (state.isBreakShot) {
      // 8-ball on the break: re-spot the 8-ball! If clean break, shooter keeps turn; if scratch, opponent gets Ball in Hand.
      nextBalls = spotBallCleanly(nextBalls, 8, FOOT_SPOT)
      nextPocketedByPlayer[shooter] = nextPocketedByPlayer[shooter].filter((id) => id !== 8)
      if (foulReason) {
        return {
          ...state,
          layout: { balls: nextBalls },
          currentPlayer: opponent,
          isBreakShot: false,
          ballInHand: true,
          kitchenOnly: false,
          pocketedByPlayer: nextPocketedByPlayer,
          statusMessage: `Foul on break (${foulReason}) — 8-ball re-spotted. Ball in hand for Player ${opponent}!`,
          lastShotFoul: true,
          shotCount: state.shotCount + 1,
        }
      }
      return {
        ...state,
        layout: { balls: nextBalls },
        currentPlayer: shooter,
        isBreakShot: false,
        ballInHand: false,
        kitchenOnly: false,
        pocketedByPlayer: nextPocketedByPlayer,
        statusMessage: `8-ball dropped on break and was re-spotted — Player ${shooter} shoots again (table open)!`,
        lastShotFoul: false,
        shotCount: state.shotCount + 1,
      }
    }

    // Non-break 8-ball pocketed: win if legally on the 8-ball with zero foul; otherwise instant loss!
    if (wasShootingForEight && !foulReason) {
      return {
        ...state,
        layout: { balls: nextBalls },
        isBreakShot: false,
        ballInHand: false,
        kitchenOnly: false,
        pocketedByPlayer: nextPocketedByPlayer,
        winner: shooter,
        winReason: `Player ${shooter} cleared their group and sank the 8-ball cleanly!`,
        statusMessage: `🏆 Player ${shooter} wins the 8-Ball game!`,
        lastShotFoul: false,
        shotCount: state.shotCount + 1,
      }
    }

    const lossReason = !wasShootingForEight
      ? `Player ${shooter} pocketed the 8-ball early!`
      : `Player ${shooter} fouled while pocketing the 8-ball (${foulReason})!`
    return {
      ...state,
      layout: { balls: nextBalls },
      isBreakShot: false,
      ballInHand: false,
      kitchenOnly: false,
      pocketedByPlayer: nextPocketedByPlayer,
      winner: opponent,
      winReason: lossReason,
      statusMessage: `🏆 Player ${opponent} wins! ${lossReason}`,
      lastShotFoul: true,
      shotCount: state.shotCount + 1,
    }
  }

  // Non-8-ball foul in 8-ball -> opponent gets Ball in Hand
  if (foulReason) {
    return {
      ...state,
      layout: { balls: nextBalls },
      currentPlayer: opponent,
      isBreakShot: false,
      ballInHand: true,
      kitchenOnly: false,
      pocketedByPlayer: nextPocketedByPlayer,
      statusMessage: `Foul: ${foulReason}. Ball in hand for Player ${opponent}!`,
      lastShotFoul: true,
      shotCount: state.shotCount + 1,
    }
  }

  // Clean legal shot in 8-ball (no 8-ball pocketed)
  const nextGroups = { ...state.groups }
  const pottedSolids = pottedObjects.filter(isSolidBall)
  const pottedStripes = pottedObjects.filter(isStripeBall)
  let groupClaimMsg = ''

  // Assign groups on first clean non-break pot while table is open
  if (!state.isBreakShot && nextGroups[shooter] === null && pottedObjects.length > 0) {
    if (pottedSolids.length > 0 && pottedStripes.length === 0) {
      nextGroups[shooter] = 'solids'
      nextGroups[opponent] = 'stripes'
      groupClaimMsg = ` (Player ${shooter} is Solids, Player ${opponent} is Stripes)`
    } else if (pottedStripes.length > 0 && pottedSolids.length === 0) {
      nextGroups[shooter] = 'stripes'
      nextGroups[opponent] = 'solids'
      groupClaimMsg = ` (Player ${shooter} is Stripes, Player ${opponent} is Solids)`
    }
  }

  const shooterGroupNow = nextGroups[shooter]
  const pottedOwnBall =
    state.isBreakShot || shooterGroupNow === null
      ? pottedObjects.length > 0
      : shooterGroupNow === 'solids'
        ? pottedSolids.length > 0
        : pottedStripes.length > 0

  if (pottedOwnBall) {
    return {
      ...state,
      layout: { balls: nextBalls },
      currentPlayer: shooter,
      groups: nextGroups,
      isBreakShot: false,
      ballInHand: false,
      kitchenOnly: false,
      pocketedByPlayer: nextPocketedByPlayer,
      statusMessage: `Player ${shooter} potted ${pottedObjects.map((b) => `${b}-ball`).join(', ')}${groupClaimMsg}! Shoot again.`,
      lastShotFoul: false,
      shotCount: state.shotCount + 1,
    }
  }

  const oppGroup = nextGroups[opponent]
  const oppHint =
    oppGroup === null
      ? 'table is open'
      : nextBalls.some((b) => b.id !== 'cue' && ballGroupOf(b.id) === oppGroup)
        ? oppGroup
        : 'shoot the 8-ball!'
  return {
    ...state,
    layout: { balls: nextBalls },
    currentPlayer: opponent,
    groups: nextGroups,
    isBreakShot: false,
    ballInHand: false,
    kitchenOnly: false,
    pocketedByPlayer: nextPocketedByPlayer,
    statusMessage: `Player ${opponent}'s turn (${oppHint}).`,
    lastShotFoul: false,
    shotCount: state.shotCount + 1,
  }
}
