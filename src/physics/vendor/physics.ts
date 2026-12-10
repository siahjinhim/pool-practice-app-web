/**
 * Adapted from https://github.com/tailuge/billiards (commit 8de2f6da2350857ed2c8886eb583b7024cc456df)
 * Licensed under GPL-3.0.
 */
import { Vector3 } from './vec3'
import { sin, cos, hypot } from './utils'
import { norm, upCross, up } from './three-utils'
import { muS, muC, g, m, Mz, Mxy, R, I, e, ee, μs, μw } from './constants'
import { Mathavan } from './mathavan'

export interface MotionDelta {
  v: Vector3
  w: Vector3
}

export type CushionModel = (v: Vector3, w: Vector3) => MotionDelta

export function surfaceVelocity(v: Vector3, w: Vector3): Vector3 {
  return surfaceVelocityFull(v, w).setZ(0)
}

const sv = new Vector3()
export function surfaceVelocityFull(v: Vector3, w: Vector3): Vector3 {
  return sv.copy(v).addScaledVector(upCross(w), R)
}

const delta: MotionDelta = { v: new Vector3(), w: new Vector3() }

export function sliding(v: Vector3, w: Vector3): MotionDelta {
  const va = surfaceVelocity(v, w)
  delta.v.copy(norm(va).multiplyScalar(-muS * g))
  delta.w.copy(norm(upCross(va)).multiplyScalar(((5 / 2) * muS * g) / R))
  delta.w.setZ(-(5 / 2) * (Mz / (m * R * R)) * Math.sign(w.z))
  return delta
}

export function rollingFull(w: Vector3, v: Vector3, t: number): MotionDelta {
  const mag = hypot(w.x, w.y)
  const zmag = Math.abs(w.z)
  const zsign = Math.sign(w.z)
  const eps = 0.1

  if (mag < eps) {
    delta.v.set(-v.x / t, -v.y / t, 0)
    const spindownFactor = zmag > 24 ? 12 : 1
    delta.w.set(
      -w.x / t,
      -w.y / t,
      -(5 / 2) * (Mz / (m * R * R)) * spindownFactor * zsign,
    )
    return delta
  }

  const kw = ((5 / 7) * Mxy) / (m * R * R) / mag
  const dwx = -kw * w.x
  const dwy = -kw * w.y

  delta.w.set(dwx, dwy, -(5 / 2) * (Mz / (m * R * R)) * zsign)
  delta.v.set(R * (w.y + dwy) - v.x, -R * (w.x + dwx) - v.y, 0)
  return delta
}

export function forceRoll(v: Vector3, w: Vector3): void {
  const wz = w.z
  // Exact momentum-conserving lock to pure rolling: v_new = v - (2/7) * (v + up x w * R)
  const slip = surfaceVelocity(v, w)
  v.x -= (2 / 7) * slip.x
  v.y -= (2 / 7) * slip.y
  w.copy(upCross(v).multiplyScalar(1 / R))
  w.setZ(wz)
}

const vr_v = new Vector3()
const wr_v = new Vector3()

export function rotateApplyUnrotate(
  theta: number,
  v: Vector3,
  w: Vector3,
  model: CushionModel,
): MotionDelta {
  const vr = vr_v.copy(v).applyAxisAngle(up, theta)
  const wr = wr_v.copy(w).applyAxisAngle(up, theta)

  const res = model(vr, wr)

  res.v.applyAxisAngle(up, -theta)
  res.w.applyAxisAngle(up, -theta)
  return res
}

// Han paper cushion physics (cushion contact point 0.1*R above ball centre)
const theta_a = Math.asin(0.1)
const sin_a = sin(theta_a)
const cos_a = cos(theta_a)

export function s0(v: Vector3, w: Vector3): Vector3 {
  return new Vector3(
    v.x * sin_a - v.z * cos_a + R * w.y,
    -v.y - R * w.z * cos_a + R * w.x * sin_a,
  )
}

export function c0(v: Vector3): number {
  return v.x * cos_a
}

export function Pzs(s: Vector3): number {
  const A = 7 / 2 / m
  return s.length() / A
}

export function Pze(c: number): number {
  const B = 1 / m
  const coeff = restitutionCushion(new Vector3(c / cos_a, 0, 0))
  return (muC * ((1 + coeff) * c)) / B
}

export function isGripCushion(v: Vector3, w: Vector3): boolean {
  return Pzs(s0(v, w)) <= Pze(c0(v))
}

function basisHan(v: Vector3, w: Vector3) {
  return {
    c: c0(v),
    s: s0(v, w),
    A: 7 / 2 / m,
    B: 1 / m,
  }
}

function gripHan(v: Vector3, w: Vector3): MotionDelta {
  const { c, s, A, B } = basisHan(v, w)
  const ecB = (1 + e) * (c / B)
  const PX = (-s.x / A) * sin_a - ecB * cos_a
  const PY = s.y / A
  const PZ = (s.x / A) * cos_a - ecB * sin_a
  return impulseToDelta(PX, PY, PZ)
}

function slipHan(v: Vector3, w: Vector3): MotionDelta {
  const { c, B } = basisHan(v, w)
  const ecB = (1 + e) * (c / B)
  const muVal = muCushion(v)
  const phi = Math.atan2(v.y, v.x)
  const cos_phi = Math.cos(phi)
  const sin_phi = Math.sin(phi)
  const PX = -muVal * ecB * cos_phi * cos_a - ecB * cos_a
  const PY = muVal * ecB * sin_phi
  const PZ = muVal * ecB * cos_phi * cos_a - ecB * sin_a
  return impulseToDelta(PX, PY, PZ)
}

export function bounceHan(v: Vector3, w: Vector3): MotionDelta {
  if (isGripCushion(v, w)) {
    return gripHan(v, w)
  }
  return slipHan(v, w)
}

export function bounceHanBlend(v: Vector3, w: Vector3): MotionDelta {
  const deltaGrip = gripHan(v, w)
  const deltaSlip = slipHan(v, w)

  const isCheckSide = Math.sign(v.y) === Math.sign(w.z)
  const factor = isCheckSide ? Math.cos(Math.atan2(v.y, v.x)) : 1

  return {
    v: deltaSlip.v.lerp(deltaGrip.v, factor),
    w: deltaSlip.w.lerp(deltaGrip.w, factor),
  }
}

function impulseToDelta(PX: number, PY: number, PZ: number): MotionDelta {
  return {
    v: new Vector3(PX / m, PY / m, 0),
    w: new Vector3(
      (-R / I) * PY * sin_a,
      (R / I) * (PX * sin_a - PZ * cos_a),
      (R / I) * PY * cos_a,
    ),
  }
}

export function muCushion(v: Vector3): number {
  const theta = Math.atan2(Math.abs(v.y), v.x)
  return 0.471 - theta * 0.241
}

export function restitutionCushion(v: Vector3): number {
  return 0.39 + 0.257 * v.x - 0.044 * v.x * v.x
}

const c2bcMathavan = new Mathavan(m, R, ee, μs, μw)
const c2bcDelta: MotionDelta = { v: new Vector3(), w: new Vector3() }

function cartesionToBallCentric(v: Vector3, w: Vector3): MotionDelta {
  c2bcMathavan.configure(m, R, ee, μs, μw)
  c2bcMathavan.solve(v.x, v.y, w.x, w.y, w.z)

  c2bcDelta.v.set(c2bcMathavan.vx, c2bcMathavan.vy, 0).sub(v)
  c2bcDelta.w.set(c2bcMathavan.ωx, c2bcMathavan.ωy, c2bcMathavan.ωz).sub(w)

  return c2bcDelta
}

export function mathavanAdapter(v: Vector3, w: Vector3): MotionDelta {
  return rotateApplyUnrotate(Math.PI / 2, v, w, cartesionToBallCentric)
}

export interface VendorCueStrike {
  vel: Vector3
  rvel: Vector3
}

export function cueStrike(
  angle: number,
  power: number,
  offset: Vector3,
  elevation = 0,
): VendorCueStrike {
  const speed = power * (1 - 0.25 * offset.lengthSq())
  const vel = norm(new Vector3(cos(angle), sin(angle), 0)).multiplyScalar(speed)
  const velCos = vel.clone().multiplyScalar(cos(elevation))

  return {
    vel: velCos,
    rvel: cueToSpin(offset, vel, elevation),
  }
}

export function cueToSpin(offset: Vector3, v: Vector3, elevation = 0): Vector3 {
  const cosAlpha = Math.max(1e-3, Math.cos(elevation))
  const sinAlpha = Math.sin(elevation)

  const projection = Math.max(0.5, cosAlpha)
  const spinRate =
    ((5 / 2) * v.length() * (offset.length() * R)) / (R * R * projection)
  const dir = v.clone().normalize()
  const q = dir.clone().multiplyScalar(cosAlpha).addScaledVector(up, -sinAlpha)
  const spinAxis = Math.atan2(-offset.x, offset.y)
  const rvel = upCross(dir).applyAxisAngle(q, spinAxis).multiplyScalar(spinRate)
  return rvel
}
