/**
 * Adapted from https://github.com/tailuge/billiards (commit 8de2f6da2350857ed2c8886eb583b7024cc456df)
 * Licensed under GPL-3.0.
 */
import { Vector3 } from './vec3'

export const zero = new Vector3(0, 0, 0)
export const up = new Vector3(0, 0, 1)

export function vec(v: { x: number; y: number; z?: number }): Vector3 {
  return new Vector3(v.x, v.y, v.z ?? 0)
}

const upCrossVec = new Vector3()
export function upCross(v: Vector3): Vector3 {
  return upCrossVec.copy(up).cross(v)
}

const normVec = new Vector3()
export function norm(v: Vector3): Vector3 {
  return normVec.copy(v).normalize()
}

const vc = new Vector3()
export function passesThroughZero(v: Vector3, dv: Vector3): boolean {
  return vc.copy(v).add(dv).dot(v) <= 0
}
