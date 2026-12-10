/**
 * Adapted from https://github.com/tailuge/billiards (commit 8de2f6da2350857ed2c8886eb583b7024cc456df)
 * Licensed under GPL-3.0.
 */
export function round(num: number): number {
  return Math.fround(num)
}

export function round2(num: number): number {
  return Math.round((num + Number.EPSILON) * 100) / 100
}

export function atan2(y: number, x: number): number {
  return Math.fround(Math.atan2(y, x))
}

export function pow(x: number, y: number): number {
  return Math.fround(Math.pow(x, y))
}

export function sin(theta: number): number {
  return Math.fround(Math.sin(theta))
}

export function cos(theta: number): number {
  return Math.fround(Math.cos(theta))
}

export function sqrt(theta: number): number {
  return Math.fround(Math.sqrt(theta))
}

export function exp(theta: number): number {
  return Math.fround(Math.exp(theta))
}

export function hypot(x: number, y: number): number {
  return Math.fround(Math.hypot(x, y))
}
