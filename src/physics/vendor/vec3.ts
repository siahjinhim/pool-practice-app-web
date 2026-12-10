/**
 * Minimal 3D vector drop-in replacing three.js Vector3 for headless physics simulation.
 * Used by the vendored tailuge/billiards physics engine (GPL-3.0).
 */
export class Vector3 {
  x: number
  y: number
  z: number

  constructor(x = 0, y = 0, z = 0) {
    this.x = x
    this.y = y
    this.z = z
  }

  set(x: number, y: number, z: number): this {
    this.x = x
    this.y = y
    this.z = z
    return this
  }

  setZ(z: number): this {
    this.z = z
    return this
  }

  copy(v: Vector3): this {
    this.x = v.x
    this.y = v.y
    this.z = v.z
    return this
  }

  clone(): Vector3 {
    return new Vector3(this.x, this.y, this.z)
  }

  add(v: Vector3): this {
    this.x += v.x
    this.y += v.y
    this.z += v.z
    return this
  }

  sub(v: Vector3): this {
    this.x -= v.x
    this.y -= v.y
    this.z -= v.z
    return this
  }

  subVectors(a: Vector3, b: Vector3): this {
    this.x = a.x - b.x
    this.y = a.y - b.y
    this.z = a.z - b.z
    return this
  }

  addScaledVector(v: Vector3, s: number): this {
    this.x += v.x * s
    this.y += v.y * s
    this.z += v.z * s
    return this
  }

  multiplyScalar(s: number): this {
    this.x *= s
    this.y *= s
    this.z *= s
    return this
  }

  dot(v: Vector3): number {
    return this.x * v.x + this.y * v.y + this.z * v.z
  }

  cross(v: Vector3): this {
    const ax = this.x
    const ay = this.y
    const az = this.z
    const bx = v.x
    const by = v.y
    const bz = v.z
    this.x = ay * bz - az * by
    this.y = az * bx - ax * bz
    this.z = ax * by - ay * bx
    return this
  }

  lengthSq(): number {
    return this.x * this.x + this.y * this.y + this.z * this.z
  }

  length(): number {
    return Math.sqrt(this.lengthSq())
  }

  distanceToSquared(v: Vector3): number {
    const dx = this.x - v.x
    const dy = this.y - v.y
    const dz = this.z - v.z
    return dx * dx + dy * dy + dz * dz
  }

  distanceTo(v: Vector3): number {
    return Math.sqrt(this.distanceToSquared(v))
  }

  normalize(): this {
    const len = this.length()
    if (len > 0) {
      this.x /= len
      this.y /= len
      this.z /= len
    }
    return this
  }

  lerp(v: Vector3, alpha: number): this {
    this.x += (v.x - this.x) * alpha
    this.y += (v.y - this.y) * alpha
    this.z += (v.z - this.z) * alpha
    return this
  }

  /** Rodrigues' rotation formula matching three.js Vector3.applyAxisAngle(axis, angle) */
  applyAxisAngle(axis: Vector3, angle: number): this {
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    const oneMinusC = 1 - c
    const ax = axis.x
    const ay = axis.y
    const az = axis.z
    const vx = this.x
    const vy = this.y
    const vz = this.z
    const dot = ax * vx + ay * vy + az * vz
    // cross = axis x v
    const cx = ay * vz - az * vy
    const cy = az * vx - ax * vz
    const cz = ax * vy - ay * vx
    this.x = vx * c + cx * s + ax * dot * oneMinusC
    this.y = vy * c + cy * s + ay * dot * oneMinusC
    this.z = vz * c + cz * s + az * dot * oneMinusC
    return this
  }
}
