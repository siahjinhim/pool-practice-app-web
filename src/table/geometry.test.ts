import { describe, expect, it } from 'vitest'
import {
  BALL_DIAMETER,
  BALL_RADIUS,
  HALF_LENGTH,
  HALF_WIDTH,
  MAX_BALL_X,
  MAX_BALL_Y,
  MIN_BALL_X,
  MIN_BALL_Y,
  describePower,
  describeSpin,
} from './constants'
import {
  clampToPlayingSurface,
  distance,
  getLowestObjectBall,
  resolveBallPosition,
  upsertBall,
  validateLayout,
} from './geometry'
import { createLayoutHistory, pushLayout, redoLayout, undoLayout } from './history'
import type { Layout } from './types'

describe('Shared virtual table geometry', () => {
  it('enforces 9 ft table dimensions and ball radius in metres', () => {
    expect(HALF_LENGTH * 2).toBeCloseTo(2.54, 6)
    expect(HALF_WIDTH * 2).toBeCloseTo(1.27, 6)
    expect(BALL_RADIUS).toBeCloseTo(0.028575, 6)
    expect(MAX_BALL_X).toBeCloseTo(1.27 - 0.028575, 6)
    expect(MAX_BALL_Y).toBeCloseTo(0.635 - 0.028575, 6)
  })

  it('clamps balls inside playing surface and allows sitting frozen to any rail', () => {
    const clamped = clampToPlayingSurface({ x: 2.0, y: -1.5 })
    expect(clamped.x).toBeCloseTo(MAX_BALL_X, 6)
    expect(clamped.y).toBeCloseTo(MIN_BALL_Y, 6)

    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: MIN_BALL_X, y: 0 } },
        { id: 1, position: { x: MAX_BALL_X, y: MAX_BALL_Y } },
      ],
    }
    expect(validateLayout(layout).valid).toBe(true)
  })

  it('allows two balls to sit frozen to each other without overlapping', () => {
    const layout: Layout = {
      balls: [
        { id: 1, position: { x: 0, y: 0 } },
        { id: 2, position: { x: BALL_DIAMETER, y: 0 } },
      ],
    }
    expect(validateLayout(layout).valid).toBe(true)

    // Pushing ball 3 directly on top of ball 1 resolves to frozen contact
    const resolved = resolveBallPosition({ x: 0.005, y: 0.01 }, layout.balls, 3)
    expect(resolved).not.toBeNull()
    expect(distance(resolved!, layout.balls[0]!.position)).toBeGreaterThanOrEqual(BALL_DIAMETER - 1e-6)
    expect(distance(resolved!, layout.balls[1]!.position)).toBeGreaterThanOrEqual(BALL_DIAMETER - 1e-6)
  })

  it('resolves ball placement cleanly even in a corner with a blocking ball', () => {
    const layout: Layout = {
      balls: [{ id: 1, position: { x: MAX_BALL_X, y: MAX_BALL_Y } }],
    }
    const next = upsertBall(layout, 2, { x: MAX_BALL_X, y: MAX_BALL_Y })
    expect(validateLayout(next).valid).toBe(true)
    expect(next.balls).toHaveLength(2)
  })

  it('always identifies the lowest-numbered object ball for 9-ball / 10-ball', () => {
    const layout: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.5, y: 0 } },
        { id: 9, position: { x: 0.8, y: 0.2 } },
        { id: 3, position: { x: 0.2, y: -0.1 } },
        { id: 7, position: { x: 0.4, y: 0.3 } },
      ],
    }
    expect(getLowestObjectBall(layout)?.id).toBe(3)
  })

  it('supports undo and redo history', () => {
    let h = createLayoutHistory({ balls: [] })
    const l1: Layout = { balls: [{ id: 'cue', position: { x: -0.5, y: 0 } }] }
    const l2: Layout = {
      balls: [
        { id: 'cue', position: { x: -0.5, y: 0 } },
        { id: 1, position: { x: 0.5, y: 0 } },
      ],
    }
    h = pushLayout(h, l1)
    h = pushLayout(h, l2)
    expect(h.present.balls).toHaveLength(2)
    h = undoLayout(h)
    expect(h.present.balls).toHaveLength(1)
    h = undoLayout(h)
    expect(h.present.balls).toHaveLength(0)
    h = redoLayout(h)
    expect(h.present.balls).toHaveLength(1)
  })

  it('formats spin and power descriptions in plain English', () => {
    expect(describeSpin(0, 0)).toBe('centre ball')
    expect(describeSpin(-0.5, -1)).toBe('one tip low, half a tip left')
    expect(describeSpin(1.5, 2)).toBe('two tips high, 1.5 tips right')
    expect(describePower(4)).toBe('soft')
    expect(describePower(6)).toBe('medium')
    expect(describePower(9)).toBe('hard')
  })
})
