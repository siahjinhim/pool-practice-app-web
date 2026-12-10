/**
 * Adapted from https://github.com/tailuge/billiards (commit 8de2f6da2350857ed2c8886eb583b7024cc456df)
 * Licensed under GPL-3.0.
 */
import { Cushion } from './cushion'
import { Collision } from './collision'
import { Knuckle } from './knuckle'
import { Pocket } from './pocket'
import type { Ball } from './ball'
import { TableGeometry } from './tablegeometry'
import { Outcome } from './outcome'
import { PocketGeometry } from './pocketgeometry'
import { type CushionModel, bounceHanBlend } from './physics'
import { R } from './constants'

interface Pair {
  a: Ball
  b: Ball
}

export class Table {
  balls: Ball[] = []
  pairs: Pair[] = []
  outcome: Outcome[] = []
  time = 0
  cueball: Ball
  cushionModel: CushionModel = bounceHanBlend

  constructor(balls: Ball[], cushionModel: CushionModel = bounceHanBlend) {
    this.cueball = balls[0]!
    this.cushionModel = cushionModel
    this.initialiseBalls(balls)
  }

  initialiseBalls(balls: Ball[]): void {
    this.balls = balls
    this.pairs = []
    for (let a = 0; a < balls.length; a++) {
      for (let b = a + 1; b < balls.length; b++) {
        this.pairs.push({ a: balls[a]!, b: balls[b]! })
      }
    }
  }

  advance(t: number): boolean {
    this.time += t * 1000
    let depth = 0
    while (!this.prepareAdvanceAll(t)) {
      if (depth++ > 100) {
        return false
      }
    }
    for (const a of this.balls) {
      a.update(t)
      a.fround()
    }
    return true
  }

  prepareAdvanceAll(t: number): boolean {
    return (
      this.pairs.every((pair) => this.prepareAdvancePair(pair.a, pair.b, t)) &&
      this.balls.every((ball) => this.prepareAdvanceToCushions(ball, t))
    )
  }

  private prepareAdvancePair(a: Ball, b: Ball, t: number): boolean {
    if (Collision.willCollide(a, b, t)) {
      // Only collide if balls are actually approaching each other (prevents frozen-ball sticking loop)
      const dx = b.pos.x - a.pos.x
      const dy = b.pos.y - a.pos.y
      const dvx = a.vel.x - b.vel.x
      const dvy = a.vel.y - b.vel.y
      if (dx * dvx + dy * dvy <= 0) {
        return true
      }
      const incidentSpeed = Collision.collide(a, b)
      this.outcome.push(Outcome.collision(a, b, incidentSpeed, this.time))
      return false
    }
    return true
  }

  private prepareAdvanceToCushions(a: Ball, t: number): boolean {
    if (!a.onTable()) {
      return true
    }
    const futurePosition = a.futurePosition(t)
    if (
      Math.abs(futurePosition.y) < TableGeometry.tableY &&
      Math.abs(futurePosition.x) < TableGeometry.tableX
    ) {
      return true
    }

    const result = Cushion.bounceAny(
      a,
      t,
      TableGeometry.hasPockets,
      this.cushionModel,
    )
    if (result && result.incidentSpeed) {
      this.outcome.push(
        Outcome.cushion(a, result.incidentSpeed, this.time, result.cushion),
      )
      return false
    }

    if (TableGeometry.hasPockets) {
      const k = Knuckle.findBouncing(a, t)
      if (k) {
        const knuckleIncidentSpeed = k.bounce(a)
        if (knuckleIncidentSpeed > 0) {
          this.outcome.push(Outcome.cushion(a, knuckleIncidentSpeed, this.time, 'knuckle'))
          return false
        }
      }
      const p = Pocket.findPocket(PocketGeometry.pocketCenters, a, t)
      if (p) {
        const pocketIncidentSpeed = p.fall(a, t)
        this.outcome.push(Outcome.pot(a, pocketIncidentSpeed, this.time, p.name))
        return false
      }
    }

    return true
  }

  allStationary(): boolean {
    return this.balls.every((b) => !b.inMotion())
  }

  static get ballRadius(): number {
    return R
  }
}
