/**
 * Adapted from https://github.com/tailuge/billiards (commit 8de2f6da2350857ed2c8886eb583b7024cc456df)
 * Licensed under GPL-3.0.
 */
import type { Ball } from './ball'
import { Vector3 } from './vec3'
import { R, e } from './constants'
import { PocketGeometry } from './pocketgeometry'

export class Knuckle {
  pos: Vector3
  radius: number

  constructor(pos: Vector3, radius: number) {
    this.pos = pos
    this.radius = radius
  }

  private static willBounce(knuckle: Knuckle, futurePosition: Vector3): boolean {
    return futurePosition.distanceTo(knuckle.pos) < R + knuckle.radius
  }

  public bounce(ball: Ball): number {
    const kb = ball.pos.clone().sub(this.pos).normalize()
    const velDotCenters = kb.dot(ball.vel)
    if (velDotCenters >= 0) {
      return 0
    }
    ball.vel.addScaledVector(kb, -(1 + e) * velDotCenters)
    ball.rvel.multiplyScalar(0.5)
    return Math.abs(velDotCenters)
  }

  static findBouncing(ball: Ball, t: number): Knuckle | undefined {
    const futurePosition = ball.futurePosition(t)
    return PocketGeometry.knuckles.find((k) => Knuckle.willBounce(k, futurePosition))
  }
}
