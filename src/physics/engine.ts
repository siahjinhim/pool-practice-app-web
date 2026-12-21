import {
  BALL_RADIUS,
  HALF_LENGTH,
  HALF_WIDTH,
  type BallId,
  type BallPlacement,
  type CueStrike,
  type Layout,
  type PocketId,
  type Point,
} from '../table/model'
import { Ball, State } from './vendor/ball'
import {
  setR,
  setm,
  setmu,
  setmuS,
  offCenterLimit,
} from './vendor/constants'
import { OutcomeType } from './vendor/outcome'
import { cueStrike, bounceHanBlend } from './vendor/physics'
import { PocketGeometry } from './vendor/pocketgeometry'
import { Table } from './vendor/table'
import { TableGeometry } from './vendor/tablegeometry'
import { Vector3 } from './vendor/vec3'
import type {
  ClothSpeed,
  CueContactState,
  SimulateOptions,
  SimulationEvent,
  SimulationFrame,
  SimulationResult,
} from './types'

/** Original tailuge/billiards integration timestep (1 / 512 s) */
export const SIMULATION_DT = 0.001953125

/** 9 ft medium-cloth pool table calibration parameters */
export const POOL_PHYSICS_CONFIG = {
  ballRadius: BALL_RADIUS, // 0.028575 m (2.25 in ball)
  ballMass: 0.17, // kg (standard 6 oz pool ball)
  rollingFrictionMu: 0.016, // medium cloth (~0.11 m/s^2 rolling deceleration)
  slidingFrictionMuS: 0.14, // medium worsted cloth sliding friction (calibrated close to tailuge/billiards 0.126)
  maxTips: 3, // 3 tips = offCenterLimit (0.45 * R)
  /** Cue speed in m/s mapped to power 1..10 (calibrated for medium 9 ft cloth) */
  powerSpeedsMs: [
    0.45, // 1: very soft (touch)
    0.72, // 2: very soft
    1.0, // 3: soft
    1.3, // 4: soft-medium
    1.62, // 5: medium
    1.95, // 6: medium
    2.32, // 7: firm
    2.72, // 8: firm
    3.15, // 9: hard
    3.6, // 10: hard / power shot
  ] as readonly number[],
} as const

/**
 * Cloth speed presets for real-world pool halls:
 * - slow: worn / heavy club or bar cloth (shorter roll, faster transition to roll)
 * - medium: standard medium worsted cloth (default)
 * - fast: fresh tournament Simonis 860 cloth (long glide, longer slide)
 */
export const CLOTH_SPEED_PRESETS: Record<
  ClothSpeed,
  { label: string; description: string; rollingFrictionMu: number; slidingFrictionMuS: number }
> = {
  slow: {
    label: 'Slow',
    description: 'Worn / heavy cloth — balls stop sooner',
    rollingFrictionMu: 0.024,
    slidingFrictionMuS: 0.19,
  },
  medium: {
    label: 'Medium',
    description: 'Standard pool-hall cloth (default)',
    rollingFrictionMu: POOL_PHYSICS_CONFIG.rollingFrictionMu,
    slidingFrictionMuS: POOL_PHYSICS_CONFIG.slidingFrictionMuS,
  },
  fast: {
    label: 'Fast',
    description: 'Fresh tournament cloth (Simonis 860) — long glide',
    rollingFrictionMu: 0.0105,
    slidingFrictionMuS: 0.105,
  },
}

let configured = false
let activeClothSpeed: ClothSpeed = 'medium'

/**
 * Configure global tailuge/billiards constants and table geometry once for a 9 ft pool table.
 */
export function ensurePoolPhysicsConfigured(): void {
  if (configured) return
  setR(POOL_PHYSICS_CONFIG.ballRadius)
  setm(POOL_PHYSICS_CONFIG.ballMass)
  const preset = CLOTH_SPEED_PRESETS[activeClothSpeed]
  setmu(preset.rollingFrictionMu)
  setmuS(preset.slidingFrictionMuS)
  TableGeometry.configure9FtPool(
    HALF_LENGTH,
    HALF_WIDTH,
    POOL_PHYSICS_CONFIG.ballRadius,
  )
  PocketGeometry.scaleToRadius(POOL_PHYSICS_CONFIG.ballRadius)
  configured = true
}

/** Update active cloth friction preset ('slow' | 'medium' | 'fast'). */
export function setClothSpeed(speed: ClothSpeed): void {
  ensurePoolPhysicsConfigured()
  if (activeClothSpeed === speed) return
  activeClothSpeed = speed
  const preset = CLOTH_SPEED_PRESETS[speed]
  setmu(preset.rollingFrictionMu)
  setmuS(preset.slidingFrictionMuS)
}

export function getClothSpeed(): ClothSpeed {
  return activeClothSpeed
}

/** Convert user power (1..10, fractional allowed) to initial cue speed in m/s */
export function powerToSpeedMs(power: number): number {
  const clamped = Math.max(1, Math.min(10, power))
  const idx = clamped - 1
  const lo = Math.floor(idx)
  const hi = Math.min(9, Math.ceil(idx))
  const t = idx - lo
  const speeds = POOL_PHYSICS_CONFIG.powerSpeedsMs
  return speeds[lo]! * (1 - t) + speeds[hi]! * t
}

/**
 * Convert user CueStrike tips (tipsRight > 0 = right English, tipsHigh > 0 = top/follow)
 * into tailuge/billiards tip offset fraction of R.
 *
 * IMPORTANT: In tailuge/billiards cueToSpin(), a positive offset.x produces negative w.z (left spin),
 * so we negate tipsRight here in ONE place and verify it with automated rail-rebound tests.
 */
export function strikeToVendorOffset(strike: CueStrike): Vector3 {
  const tipScale = offCenterLimit / POOL_PHYSICS_CONFIG.maxTips
  let ox = -strike.tipsRight * tipScale
  let oy = strike.tipsHigh * tipScale
  const mag = Math.hypot(ox, oy)
  if (mag > offCenterLimit) {
    const s = offCenterLimit / mag
    ox *= s
    oy *= s
  }
  return new Vector3(ox, oy, 0)
}

function isPocketId(name: string | undefined): name is PocketId {
  return (
    name === 'top-left' ||
    name === 'top-middle' ||
    name === 'top-right' ||
    name === 'bottom-left' ||
    name === 'bottom-middle' ||
    name === 'bottom-right'
  )
}

/**
 * Simulate a single pool shot on a calibrated 9 ft table.
 * Pure, deterministic wrapper around the vendored tailuge/billiards engine.
 */
export function simulate(
  layout: Layout,
  strike: CueStrike,
  aimAngle: number,
  options: SimulateOptions = {},
): SimulationResult {
  ensurePoolPhysicsConfigured()
  const prevClothSpeed = activeClothSpeed
  if (options.clothSpeed && options.clothSpeed !== activeClothSpeed) {
    setClothSpeed(options.clothSpeed)
  }
  const hasCustomFriction =
    options.rollingMuOverride !== undefined || options.slidingMuSOverride !== undefined
  if (hasCustomFriction) {
    const base = CLOTH_SPEED_PRESETS[activeClothSpeed]
    setmu(options.rollingMuOverride ?? base.rollingFrictionMu)
    setmuS(options.slidingMuSOverride ?? base.slidingFrictionMuS)
  }

  const restoreCustomFriction = () => {
    if (hasCustomFriction) {
      const base = CLOTH_SPEED_PRESETS[prevClothSpeed]
      activeClothSpeed = prevClothSpeed
      setmu(base.rollingFrictionMu)
      setmuS(base.slidingFrictionMuS)
    }
  }

  const recordPaths = options.recordPaths ?? true
  const recordFrames = options.recordFrames ?? false
  const frameIntervalMs = Math.max(8, options.frameIntervalMs ?? 16)
  const maxTimeSeconds = options.maxTimeSeconds ?? 14
  const pathMinSpacing = options.pathMinSpacing ?? 0.008
  const minSpacingSq = pathMinSpacing * pathMinSpacing

  const cuePlacement = layout.balls.find((b) => b.id === 'cue')
  if (!cuePlacement) {
    restoreCustomFriction()
    return {
      paths: {},
      events: [],
      finalPositions: {},
      pocketedBalls: [],
      firstHitBallId: null,
      cueBallScratched: false,
      cueBallRailContacts: 0,
      legalRailOrPotAfterHit: false,
      stoppedCleanly: true,
      strike,
      aimAngle,
    }
  }

  // Build balls with cue ball ALWAYS at index 0 (required by Table)
  const ordered = [
    cuePlacement,
    ...layout.balls.filter((b) => b.id !== 'cue'),
  ]
  const idByBallIndex: BallId[] = []
  const vendorBalls: Ball[] = ordered.map((bp, idx) => {
    idByBallIndex.push(bp.id)
    return new Ball(new Vector3(bp.position.x, bp.position.y, 0), idx, String(bp.id))
  })

  const table = new Table(vendorBalls, bounceHanBlend)

  // Apply cue strike to cue ball
  const speedMs =
    options.speedMsOverride !== undefined
      ? Math.max(0.1, Math.min(12, options.speedMsOverride))
      : powerToSpeedMs(strike.power)
  // Use finer sub-stepping (1/1024 s) for high-speed break shots (> 4.5 m/s) so tight 15-ball racks never tunnel or stall
  const stepDt = speedMs > 4.5 ? SIMULATION_DT / 2 : SIMULATION_DT
  const offset = strikeToVendorOffset(strike)
  const struck = cueStrike(aimAngle, speedMs, offset, 0)
  const cueBall = vendorBalls[0]!
  cueBall.vel.copy(struck.vel)
  cueBall.rvel.copy(struck.rvel)
  cueBall.state = State.Sliding

  const paths: Record<string, Point[]> = {}
  const lastRecorded: Point[] = []
  for (let i = 0; i < vendorBalls.length; i++) {
    const key = String(idByBallIndex[i]!)
    const startPt = { x: vendorBalls[i]!.pos.x, y: vendorBalls[i]!.pos.y }
    paths[key] = [startPt]
    lastRecorded.push(startPt)
  }

  const captureFrame = (timeMs: number): SimulationFrame => {
    const balls: BallPlacement[] = []
    for (let i = 0; i < vendorBalls.length; i++) {
      const b = vendorBalls[i]!
      if (b.onTable()) {
        balls.push({
          id: idByBallIndex[i]!,
          position: { x: b.pos.x, y: b.pos.y },
        })
      }
    }
    return { timeMs, balls }
  }

  const frames: SimulationFrame[] | undefined = recordFrames ? [captureFrame(0)] : undefined
  let nextFrameTimeMs = frameIntervalMs
  let elapsedMs = 0

  const maxSteps = Math.ceil(maxTimeSeconds / stepDt)
  let prevOutcomeCount = 0
  let stoppedCleanly = true
  const pathEndedInPocket = new Array<boolean>(vendorBalls.length).fill(false)
  let cueContactState: CueContactState | undefined
  let cueContactRollRatio: number | undefined
  let firstCollisionElapsedMs: number | null = null
  const stopAfterCollisionMs = options.stopAfterFirstCollisionMs

  for (let step = 0; step < maxSteps; step++) {
    const preCueVx = cueBall.vel.x
    const preCueVy = cueBall.vel.y
    const preCueWx = cueBall.rvel.x
    const preCueWy = cueBall.rvel.y

    const ok = table.advance(stepDt)
    if (!ok) {
      stoppedCleanly = false
      break
    }

    const hadNewEvent = table.outcome.length > prevOutcomeCount
    if (hadNewEvent && cueContactState === undefined) {
      for (let oi = prevOutcomeCount; oi < table.outcome.length; oi++) {
        const o = table.outcome[oi]!
        if (o.type === OutcomeType.Collision && (o.ballA.id === 0 || o.ballB.id === 0)) {
          const speed = Math.hypot(preCueVx, preCueVy)
          if (speed > 1e-5) {
            // Pure rolling satisfies v = up x w * (-R) -> v_roll = R * (wy * ux - wx * uy)
            const ux = preCueVx / speed
            const uy = preCueVy / speed
            const vRoll = POOL_PHYSICS_CONFIG.ballRadius * (preCueWy * ux - preCueWx * uy)
            const ratio = vRoll / speed
            cueContactRollRatio = ratio
            if (ratio < -0.22) {
              cueContactState = 'draw'
            } else if (ratio <= 0.28) {
              cueContactState = 'stun'
            } else if (ratio <= 1.02) {
              cueContactState = 'rolling'
            } else {
              cueContactState = 'follow'
            }
          }
          firstCollisionElapsedMs = (step + 1) * stepDt * 1000
          break
        }
      }
    }
    if (recordPaths) {
      for (let i = 0; i < vendorBalls.length; i++) {
        const b = vendorBalls[i]!
        if (pathEndedInPocket[i]) continue
        if (b.state === State.Falling || b.state === State.InPocket) {
          // Record the exact pocket-entry point once, then stop tracing inside the pocket liner
          const pt = { x: b.pos.x, y: b.pos.y }
          paths[String(idByBallIndex[i]!)]!.push(pt)
          lastRecorded[i] = pt
          pathEndedInPocket[i] = true
          continue
        }
        const last = lastRecorded[i]!
        const dx = b.pos.x - last.x
        const dy = b.pos.y - last.y
        if (hadNewEvent || dx * dx + dy * dy >= minSpacingSq) {
          const pt = { x: b.pos.x, y: b.pos.y }
          paths[String(idByBallIndex[i]!)]!.push(pt)
          lastRecorded[i] = pt
        }
      }
    }
    prevOutcomeCount = table.outcome.length
    elapsedMs = (step + 1) * stepDt * 1000

    if (frames && elapsedMs >= nextFrameTimeMs) {
      frames.push(captureFrame(elapsedMs))
      nextFrameTimeMs = elapsedMs + frameIntervalMs
    }

    if (
      stopAfterCollisionMs !== undefined &&
      firstCollisionElapsedMs !== null &&
      elapsedMs - firstCollisionElapsedMs >= stopAfterCollisionMs
    ) {
      break
    }

    if (table.allStationary()) {
      break
    }
    if (step === maxSteps - 1) {
      stoppedCleanly = false
    }
  }

  if (frames) {
    const lastFrame = frames[frames.length - 1]
    if (!lastFrame || elapsedMs - lastFrame.timeMs > 1) {
      frames.push(captureFrame(elapsedMs))
    }
  }

  // Always record final position for any ball still on table (or pocket entry)
  const finalPositions: Record<string, Point> = {}
  for (let i = 0; i < vendorBalls.length; i++) {
    const b = vendorBalls[i]!
    const key = String(idByBallIndex[i]!)
    const pt = { x: b.pos.x, y: b.pos.y }
    if (b.onTable()) {
      finalPositions[key] = pt
    }
    const list = paths[key]!
    const last = list[list.length - 1]
    if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 1e-4) {
      if (b.onTable()) {
        list.push(pt)
      }
    }
  }

  // Convert outcomes into clean public events
  const events: SimulationEvent[] = []
  const pocketedBalls: { id: BallId; pocketId?: PocketId; timeMs: number }[] = []
  let firstHitBallId: BallId | null = null
  let firstHitTimeMs: number | null = null
  let cueBallScratched = false
  let cueBallRailContacts = 0
  let legalRailOrPotAfterHit = false

  for (const o of table.outcome) {
    const idA = idByBallIndex[o.ballA.id]!
    const idB = idByBallIndex[o.ballB.id]!
    if (o.type === OutcomeType.Collision) {
      events.push({
        type: 'collision',
        timeMs: o.timestamp,
        ballId: idA,
        otherBallId: idB,
        incidentSpeed: o.incidentSpeed,
      })
      if (firstHitBallId === null) {
        if (idA === 'cue' && idB !== 'cue') {
          firstHitBallId = idB
          firstHitTimeMs = o.timestamp
        } else if (idB === 'cue' && idA !== 'cue') {
          firstHitBallId = idA
          firstHitTimeMs = o.timestamp
        }
      }
    } else if (o.type === OutcomeType.Cushion) {
      events.push({
        type: 'cushion',
        timeMs: o.timestamp,
        ballId: idA,
        cushion: o.cushion,
        incidentSpeed: o.incidentSpeed,
      })
      if (idA === 'cue') {
        cueBallRailContacts++
      }
      if (firstHitTimeMs !== null && o.timestamp >= firstHitTimeMs) {
        legalRailOrPotAfterHit = true
      }
    } else if (o.type === OutcomeType.Pot) {
      const pocketId = isPocketId(o.pocketName) ? o.pocketName : undefined
      events.push({
        type: 'pot',
        timeMs: o.timestamp,
        ballId: idA,
        pocketId,
        incidentSpeed: o.incidentSpeed,
      })
      if (!pocketedBalls.some((p) => p.id === idA)) {
        pocketedBalls.push({ id: idA, pocketId, timeMs: o.timestamp })
      }
      if (idA === 'cue') {
        cueBallScratched = true
      } else if (firstHitTimeMs !== null && o.timestamp >= firstHitTimeMs) {
        legalRailOrPotAfterHit = true
      }
    }
  }

  restoreCustomFriction()

  return {
    paths,
    events,
    finalPositions,
    pocketedBalls,
    firstHitBallId,
    cueBallScratched,
    cueBallRailContacts,
    legalRailOrPotAfterHit,
    stoppedCleanly,
    strike,
    aimAngle,
    cueContactState,
    cueContactRollRatio,
    frames,
    durationMs: frames ? elapsedMs : undefined,
  }
}
