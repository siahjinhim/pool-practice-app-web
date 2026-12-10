/**
 * Adapted from https://github.com/tailuge/billiards (commit 8de2f6da2350857ed2c8886eb583b7024cc456df)
 * Licensed under GPL-3.0.
 */
import { Vector3 } from './vec3'
import type { Ball } from './ball'
import { Collision } from './collision'
import { I, m, R } from './constants'
import { exp } from './utils'

const ab_v = new Vector3()
const abTangent_v = new Vector3()
const vPoint_v = new Vector3()
const vRelTangentialVec_v = new Vector3()
const impulseTangential_v = new Vector3()
const impulseNormal_v = new Vector3()
const angularImpulse_v = new Vector3()
const temp_v = new Vector3()

export class CollisionThrow {
  normalImpulse = 0
  tangentialImpulse = 0

  private dynamicFriction(vRel: number): number {
    return 0.01 + 0.108 * exp(-1.088 * vRel)
  }

  public updateVelocities(a: Ball, b: Ball): number {
    const contact = Collision.positionsAtContact(a, b)
    const ab = ab_v.subVectors(contact.b, contact.a).normalize()
    const abTangent = abTangent_v.set(-ab.y, ab.x, 0)

    const e = 0.925
    const vPoint = vPoint_v
      .copy(a.vel)
      .sub(b.vel)
      .add(temp_v.copy(ab).multiplyScalar(-R).cross(a.rvel))
      .sub(temp_v.copy(ab).multiplyScalar(R).cross(b.rvel))

    const vRelNormalMag = ab.dot(vPoint)
    const vRelTangentialVec = vRelTangentialVec_v
      .copy(vPoint)
      .addScaledVector(ab, -vRelNormalMag)
    const vRelMag = vRelTangentialVec.length()

    const μ = this.dynamicFriction(vRelMag)

    this.normalImpulse = (-(1 + e) * vRelNormalMag) / (2 / m)

    const impulseTangential = impulseTangential_v.set(0, 0, 0)
    if (vRelMag > 1e-8) {
      const maxJt_friction = μ * Math.abs(this.normalImpulse)
      const maxJt_stick = (m / 7) * vRelMag
      const jtMag = Math.min(maxJt_friction, maxJt_stick)
      impulseTangential.copy(vRelTangentialVec).multiplyScalar(-jtMag / vRelMag)
      this.tangentialImpulse = impulseTangential.dot(abTangent)
    } else {
      this.tangentialImpulse = 0
    }

    const impulseNormal = impulseNormal_v
      .copy(ab)
      .multiplyScalar(this.normalImpulse)

    a.vel
      .addScaledVector(impulseNormal, 1 / m)
      .addScaledVector(impulseTangential, 1 / m)
    a.vel.z = 0
    b.vel
      .addScaledVector(impulseNormal, -1 / m)
      .addScaledVector(impulseTangential, -1 / m)
    b.vel.z = 0

    const angularImpulse = angularImpulse_v
      .copy(ab)
      .multiplyScalar(R)
      .cross(impulseTangential)

    a.rvel.addScaledVector(angularImpulse, 1 / I)
    b.rvel.addScaledVector(angularImpulse, 1 / I)

    return vRelNormalMag
  }
}
