import { describe, expect, it } from 'vitest'
import type { Layout } from '../table/model'
import {
  buildRunoutPlayback,
  buildSingleShotPlayback,
  sampleFrameLayout,
  samplePlaybackTimeline,
} from './playback'
import { recommendShot } from './recommender'

describe('Animated Shot Playback Sequencer & Interpolation', () => {
  it('interpolates ball positions smoothly between frames and hides pocketed balls cleanly', () => {
    const frames = [
      {
        timeMs: 0,
        balls: [
          { id: 'cue' as const, position: { x: 0, y: 0 } },
          { id: 1 as const, position: { x: 0.5, y: 0.2 } },
        ],
      },
      {
        timeMs: 100,
        balls: [{ id: 'cue' as const, position: { x: 0.4, y: 0.2 } }], // 1-ball pocketed!
      },
    ]

    const start = sampleFrameLayout(frames, 0)
    expect(start.balls).toHaveLength(2)
    expect(start.balls[0]!.position).toEqual({ x: 0, y: 0 })

    const midEarly = sampleFrameLayout(frames, 25)
    expect(midEarly.balls).toHaveLength(2)
    expect(midEarly.balls[0]!.position.x).toBeCloseTo(0.1, 4)
    expect(midEarly.balls[0]!.position.y).toBeCloseTo(0.05, 4)

    const midLate = sampleFrameLayout(frames, 75)
    expect(midLate.balls).toHaveLength(1) // 1-ball disappeared cleanly after pocket drop
    expect(midLate.balls[0]!.position.x).toBeCloseTo(0.3, 4)

    const end = sampleFrameLayout(frames, 200)
    expect(end.balls).toHaveLength(1)
    expect(end.balls[0]!.position).toEqual({ x: 0.4, y: 0.2 })
  })

  it('builds single-shot and multi-shot full run-out timelines with accurate step progression', () => {
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.35, y: 0.08 } },
        { id: 1, position: { x: 0.45, y: 0.22 } },
        { id: 2, position: { x: 0.35, y: -0.28 } },
        { id: 3, position: { x: -0.5, y: -0.2 } },
      ],
    }

    const rec = recommendShot(layout)
    expect(rec.kind).toBe('direct-pot')
    expect(rec.fullPlan && rec.fullPlan.length).toBe(3)

    // Single shot timeline
    const single = buildSingleShotPlayback(layout, rec.strike!, rec.aimAngle!, 'medium', 0)
    expect(single).not.toBeNull()
    expect(single!.isFullRunout).toBe(false)
    expect(single!.segments).toHaveLength(1)
    expect(single!.totalDurationMs).toBeGreaterThan(500)

    const s0 = samplePlaybackTimeline(single!, 0)
    expect(s0.finished).toBe(false)
    expect(s0.layout.balls).toHaveLength(4)

    const sEnd = samplePlaybackTimeline(single!, single!.totalDurationMs + 10)
    expect(sEnd.finished).toBe(true)
    expect(sEnd.layout.balls.some((b) => b.id === 1)).toBe(false)

    // Full run-out timeline across all 3 balls
    const runout = buildRunoutPlayback(rec.fullPlan!, 'medium')
    expect(runout).not.toBeNull()
    expect(runout!.isFullRunout).toBe(true)
    expect(runout!.segments).toHaveLength(3)

    const rStart = samplePlaybackTimeline(runout!, 0)
    expect(rStart.stepIndex).toBe(0)
    expect(rStart.layout.balls).toHaveLength(4)

    const seg2Start = runout!.segments[1]!.startTimeMs + 50
    const rMid = samplePlaybackTimeline(runout!, seg2Start)
    expect(rMid.stepIndex).toBe(1)
    expect(rMid.layout.balls.some((b) => b.id === 1)).toBe(false)

    const rEnd = samplePlaybackTimeline(runout!, runout!.totalDurationMs + 10)
    expect(rEnd.finished).toBe(true)
    expect(rEnd.stepIndex).toBe(2)
    expect(rEnd.layout.balls.some((b) => b.id === 3)).toBe(false)
  })
})
