import type { BallPlacement, CueStrike, Layout } from '../table/model'
import { simulate, type ClothSpeed, type SimulationFrame } from '../physics'
import type { LookaheadStep } from './types'

export interface PlaybackShotSegment {
  /** Which step index in fullPlan this segment corresponds to (0 for single shots) */
  stepIndex: number
  /** Global timeline start in ms */
  startTimeMs: number
  /** Duration of the active physics motion in ms */
  motionDurationMs: number
  /** Brief pause at the end of this shot in ms before finishing or advancing */
  holdMs: number
  frames: SimulationFrame[]
}

export interface PlaybackTimeline {
  segments: PlaybackShotSegment[]
  totalDurationMs: number
  isFullRunout: boolean
}

/**
 * Sample smoothly interpolated ball positions from recorded 60fps physics frames at `localTimeMs`.
 * Pocketed balls naturally vanish once they drop into a pocket.
 */
export function sampleFrameLayout(
  frames: readonly SimulationFrame[],
  localTimeMs: number,
): Layout {
  if (frames.length === 0) return { balls: [] }
  if (localTimeMs <= frames[0]!.timeMs || frames.length === 1) {
    return {
      balls: frames[0]!.balls.map((b) => ({ id: b.id, position: { ...b.position } })),
    }
  }
  const last = frames[frames.length - 1]!
  if (localTimeMs >= last.timeMs) {
    return {
      balls: last.balls.map((b) => ({ id: b.id, position: { ...b.position } })),
    }
  }

  // Binary search for the bracketing frames [lo, lo + 1]
  let lo = 0
  let hi = frames.length - 1
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (frames[mid]!.timeMs <= localTimeMs) {
      lo = mid
    } else {
      hi = mid
    }
  }

  const f0 = frames[lo]!
  const f1 = frames[lo + 1]!
  const span = Math.max(1e-6, f1.timeMs - f0.timeMs)
  const alpha = Math.max(0, Math.min(1, (localTimeMs - f0.timeMs) / span))

  const nextById = new Map<string, BallPlacement>()
  for (const b of f1.balls) {
    nextById.set(String(b.id), b)
  }

  const balls: BallPlacement[] = []
  for (const b0 of f0.balls) {
    const b1 = nextById.get(String(b0.id))
    if (!b1) {
      // Ball dropped into a pocket between f0 and f1 -> hide once past halfway
      if (alpha < 0.5) {
        balls.push({ id: b0.id, position: { ...b0.position } })
      }
      continue
    }
    balls.push({
      id: b0.id,
      position: {
        x: b0.position.x + (b1.position.x - b0.position.x) * alpha,
        y: b0.position.y + (b1.position.y - b0.position.y) * alpha,
      },
    })
  }
  return { balls }
}

/**
 * Sample the active step index, progress (0..1), and interpolated Layout at global `timeMs`.
 */
export function samplePlaybackTimeline(
  timeline: PlaybackTimeline,
  timeMs: number,
): { layout: Layout; stepIndex: number; progress: number; finished: boolean } {
  const clamped = Math.max(0, Math.min(timeline.totalDurationMs, timeMs))
  const progress = timeline.totalDurationMs > 0 ? clamped / timeline.totalDurationMs : 1
  const finished = timeMs >= timeline.totalDurationMs

  for (const seg of timeline.segments) {
    const segEnd = seg.startTimeMs + seg.motionDurationMs + seg.holdMs
    if (clamped <= segEnd || seg === timeline.segments[timeline.segments.length - 1]) {
      const localTime = Math.min(seg.motionDurationMs, Math.max(0, clamped - seg.startTimeMs))
      return {
        layout: sampleFrameLayout(seg.frames, localTime),
        stepIndex: seg.stepIndex,
        progress,
        finished,
      }
    }
  }

  return { layout: { balls: [] }, stepIndex: 0, progress: 1, finished: true }
}

/**
 * Record 60fps physics frames for a single shot (on-demand when user taps Play).
 */
export function buildSingleShotPlayback(
  layout: Layout,
  strike: CueStrike,
  aimAngle: number,
  clothSpeed: ClothSpeed,
  stepIndex = 0,
): PlaybackTimeline | null {
  const res = simulate(layout, strike, aimAngle, {
    recordPaths: false,
    recordFrames: true,
    frameIntervalMs: 16,
    maxTimeSeconds: 12,
    clothSpeed,
  })
  const frames = res.frames ?? []
  if (frames.length === 0) return null

  const motionDurationMs = Math.max(250, res.durationMs ?? frames[frames.length - 1]!.timeMs)
  const holdMs = 400
  return {
    segments: [
      {
        stepIndex,
        startTimeMs: 0,
        motionDurationMs,
        holdMs,
        frames,
      },
    ],
    totalDurationMs: motionDurationMs + holdMs,
    isFullRunout: false,
  }
}

/**
 * Record 60fps physics frames for every shot in a planned multi-ball run-out sequence.
 */
export function buildRunoutPlayback(
  steps: readonly LookaheadStep[],
  clothSpeed: ClothSpeed,
): PlaybackTimeline | null {
  if (steps.length === 0) return null
  const segments: PlaybackShotSegment[] = []
  let cursorMs = 0

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!
    const res = simulate(step.layoutBefore, step.strike, step.aimAngle, {
      recordPaths: false,
      recordFrames: true,
      frameIntervalMs: 16,
      maxTimeSeconds: 11,
      clothSpeed,
    })
    const frames = res.frames ?? []
    if (frames.length === 0) continue

    const motionDurationMs = Math.max(250, res.durationMs ?? frames[frames.length - 1]!.timeMs)
    const holdMs = i === steps.length - 1 ? 450 : 520
    segments.push({
      stepIndex: i,
      startTimeMs: cursorMs,
      motionDurationMs,
      holdMs,
      frames,
    })
    cursorMs += motionDurationMs + holdMs
  }

  if (segments.length === 0) return null
  return {
    segments,
    totalDurationMs: cursorMs,
    isFullRunout: segments.length > 1,
  }
}
