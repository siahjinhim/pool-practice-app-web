/**
 * Adapted from https://github.com/tailuge/billiards (commit 8de2f6da2350857ed2c8886eb583b7024cc456df)
 * Licensed under GPL-3.0.
 */
import type { Ball } from './ball'

export enum OutcomeType {
  Pot = 'Pot',
  Cushion = 'Cushion',
  Collision = 'Collision',
}

export class Outcome {
  type: OutcomeType
  timestamp: number
  ballA: Ball
  ballB: Ball
  incidentSpeed: number
  cushion?: string
  pocketName?: string

  constructor(
    type: OutcomeType,
    ballA: Ball,
    ballB: Ball,
    incidentSpeed: number,
    timestamp: number,
    cushion?: string,
    pocketName?: string,
  ) {
    this.type = type
    this.ballA = ballA
    this.ballB = ballB
    this.incidentSpeed = incidentSpeed
    this.timestamp = timestamp
    this.cushion = cushion
    this.pocketName = pocketName
  }

  static pot(ballA: Ball, incidentSpeed: number, timestamp: number, pocketName?: string): Outcome {
    return new Outcome(OutcomeType.Pot, ballA, ballA, incidentSpeed, timestamp, undefined, pocketName)
  }

  static cushion(
    ballA: Ball,
    incidentSpeed: number,
    timestamp: number,
    cushion?: string,
  ): Outcome {
    return new Outcome(OutcomeType.Cushion, ballA, ballA, incidentSpeed, timestamp, cushion)
  }

  static collision(
    ballA: Ball,
    ballB: Ball,
    incidentSpeed: number,
    timestamp: number,
  ): Outcome {
    return new Outcome(OutcomeType.Collision, ballA, ballB, incidentSpeed, timestamp)
  }
}
