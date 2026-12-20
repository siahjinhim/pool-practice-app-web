import type { BallId, ObjectBallId, PocketSpec } from './types'

/** Standard 9 ft pool table playing surface in metres between cushion noses */
export const TABLE_LENGTH = 2.54
export const TABLE_WIDTH = 1.27
export const HALF_LENGTH = TABLE_LENGTH / 2 // 1.27 m
export const HALF_WIDTH = TABLE_WIDTH / 2 // 0.635 m

/** Standard 2.25 in pool ball radius in metres */
export const BALL_RADIUS = 0.028575
export const BALL_DIAMETER = BALL_RADIUS * 2 // 0.05715 m

/** Valid centre limits for a ball resting on the playing surface (allows rail-frozen) */
export const MIN_BALL_X = -HALF_LENGTH + BALL_RADIUS
export const MAX_BALL_X = HALF_LENGTH - BALL_RADIUS
export const MIN_BALL_Y = -HALF_WIDTH + BALL_RADIUS
export const MAX_BALL_Y = HALF_WIDTH - BALL_RADIUS

/** Rail frame visual dimensions in metres (outside the playing surface) */
export const CUSHION_THICKNESS = 0.052
export const RAIL_FRAME_WIDTH = 0.145

/** All ball IDs in display order */
export const OBJECT_BALL_IDS: readonly ObjectBallId[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
export const ALL_BALL_IDS: readonly BallId[] = ['cue', ...OBJECT_BALL_IDS]

/** Standard BCA/WPA pool ball colours */
export interface BallStyle {
  id: BallId
  color: string
  striped: boolean
  label: string
}

export const BALL_STYLES: Record<BallId, BallStyle> = {
  cue: { id: 'cue', color: '#f7f5ee', striped: false, label: 'Cue' },
  1: { id: 1, color: '#f5c400', striped: false, label: '1' },
  2: { id: 2, color: '#1d4ed8', striped: false, label: '2' },
  3: { id: 3, color: '#dc2626', striped: false, label: '3' },
  4: { id: 4, color: '#7c3aed', striped: false, label: '4' },
  5: { id: 5, color: '#ea580c', striped: false, label: '5' },
  6: { id: 6, color: '#15803d', striped: false, label: '6' },
  7: { id: 7, color: '#881337', striped: false, label: '7' },
  8: { id: 8, color: '#18181b', striped: false, label: '8' },
  9: { id: 9, color: '#f5c400', striped: true, label: '9' },
  10: { id: 10, color: '#1d4ed8', striped: true, label: '10' },
  11: { id: 11, color: '#dc2626', striped: true, label: '11' },
  12: { id: 12, color: '#7c3aed', striped: true, label: '12' },
  13: { id: 13, color: '#ea580c', striped: true, label: '13' },
  14: { id: 14, color: '#15803d', striped: true, label: '14' },
  15: { id: 15, color: '#881337', striped: true, label: '15' },
}

/** Six standard pockets in table metre coordinates (+x right, +y top) */
export const POCKETS: readonly PocketSpec[] = [
  { id: 'top-left', center: { x: -HALF_LENGTH - 0.014, y: HALF_WIDTH + 0.014 }, radius: 0.062, isCorner: true },
  { id: 'top-middle', center: { x: 0, y: HALF_WIDTH + 0.032 }, radius: 0.066, isCorner: false },
  { id: 'top-right', center: { x: HALF_LENGTH + 0.014, y: HALF_WIDTH + 0.014 }, radius: 0.062, isCorner: true },
  { id: 'bottom-left', center: { x: -HALF_LENGTH - 0.014, y: -HALF_WIDTH - 0.014 }, radius: 0.062, isCorner: true },
  { id: 'bottom-middle', center: { x: 0, y: -HALF_WIDTH - 0.032 }, radius: 0.066, isCorner: false },
  { id: 'bottom-right', center: { x: HALF_LENGTH + 0.014, y: -HALF_WIDTH - 0.014 }, radius: 0.062, isCorner: true },
]

/** Aiming targets inside each pocket mouth (in metres) */
export const POCKET_AIM_TARGETS: Record<PocketSpec['id'], { x: number; y: number }> = {
  'top-left': { x: -HALF_LENGTH + 0.024, y: HALF_WIDTH - 0.024 },
  'top-middle': { x: 0, y: HALF_WIDTH + 0.004 },
  'top-right': { x: HALF_LENGTH - 0.024, y: HALF_WIDTH - 0.024 },
  'bottom-left': { x: -HALF_LENGTH + 0.024, y: -HALF_WIDTH + 0.024 },
  'bottom-middle': { x: 0, y: -HALF_WIDTH - 0.004 },
  'bottom-right': { x: HALF_LENGTH - 0.024, y: -HALF_WIDTH + 0.024 },
}

/** Standard table spots in metres */
export const HEAD_SPOT = { x: -HALF_LENGTH / 2, y: 0 } // -0.635, 0
export const CENTER_SPOT = { x: 0, y: 0 }
export const FOOT_SPOT = { x: HALF_LENGTH / 2, y: 0 } // +0.635, 0

/** Power descriptions for 1-10 scale */
export function describePower(power: number): string {
  const clamped = Math.max(1, Math.min(10, Math.round(power)))
  if (clamped <= 2) return 'very soft'
  if (clamped <= 4) return 'soft'
  if (clamped <= 6) return 'medium'
  if (clamped <= 8) return 'firm'
  return 'hard'
}

function formatTipsMagnitude(absTips: number): string {
  const rounded = Math.round(absTips * 2) / 2 // snap to half-tip increments for readable wording
  if (rounded === 0.5) return 'half a tip'
  if (rounded === 1) return 'one tip'
  if (rounded === 1.5) return '1.5 tips'
  if (rounded === 2) return 'two tips'
  if (rounded === 2.5) return '2.5 tips'
  if (rounded >= 3) return 'three tips'
  return `${rounded} tips`
}

/** Human-readable spin description, e.g. "one tip low, half a tip left" or "centre ball" */
export function describeSpin(tipsRight: number, tipsHigh: number): string {
  const v = Math.round(tipsHigh * 2) / 2
  const h = Math.round(tipsRight * 2) / 2
  const parts: string[] = []
  if (v > 0) parts.push(`${formatTipsMagnitude(v)} high`)
  else if (v < 0) parts.push(`${formatTipsMagnitude(-v)} low`)
  if (h > 0) parts.push(`${formatTipsMagnitude(h)} right`)
  else if (h < 0) parts.push(`${formatTipsMagnitude(-h)} left`)
  if (parts.length === 0) return 'centre ball'
  return parts.join(', ')
}
