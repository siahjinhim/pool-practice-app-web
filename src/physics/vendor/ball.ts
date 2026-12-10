/**
 * Adapted from https://github.com/tailuge/billiards (commit 8de2f6da2350857ed2c8886eb583b7024cc456df)
 * Licensed under GPL-3.0.
 */
import { Vector3 } from './vec3'
import { zero, passesThroughZero } from './three-utils'
import {
  forceRoll,
  rollingFull,
  sliding,
  surfaceVelocityFull,
} from './physics'
import type { Pocket } from './pocket'

export enum State {
  Stationary = 'Stationary',
  Rolling = 'Rolling',
  Sliding = 'Sliding',
  Falling = 'Falling',
  InPocket = 'InPocket',
}

export class Ball {
  readonly pos: Vector3
  readonly vel: Vector3 = zero.clone()
  readonly rvel: Vector3 = zero.clone()
  readonly futurePos: Vector3 = zero.clone()
  state: State = State.Stationary
  pocket: Pocket | undefined
  readonly id: number
  readonly label: string

  static readonly transition = 0.05

  readonly velBefore: Vector3 = new Vector3()

  constructor(pos: Vector3, id: number, label: string) {
    this.pos = pos.clone()
    this.id = id
    this.label = label
  }

  update(t: number): void {
    if (this.state === State.Falling) {
      this.updatePosition(t)
      this.pocket?.updateFall(this, t)
    } else if (this.state === State.Rolling) {
      this.velBefore.copy(this.vel)
      this.updateVelocity(t)
      this.pos.addScaledVector(this.velBefore, t / 2)
      this.pos.addScaledVector(this.vel, t / 2)
    } else {
      this.updatePosition(t)
      this.updateVelocity(t)
    }
  }

  private updatePosition(t: number): void {
    this.pos.addScaledVector(this.vel, t)
  }

  private updateVelocity(t: number): void {
    if (this.inMotion()) {
      if (this.isRolling()) {
        this.state = State.Rolling
        forceRoll(this.vel, this.rvel)
        this.addDelta(t, rollingFull(this.rvel, this.vel, t))
      } else {
        this.state = State.Sliding
        this.addDelta(t, sliding(this.vel, this.rvel))
      }
    }
  }

  private addDelta(t: number, delta: { v: Vector3; w: Vector3 }): void {
    delta.v.multiplyScalar(t)
    delta.w.multiplyScalar(t)

    if (this.passesZero(delta)) {
      this.setStationary()
    } else {
      this.vel.add(delta.v)
      this.rvel.add(delta.w)
    }
  }

  private passesZero(delta: { v: Vector3; w: Vector3 }): boolean {
    const vz = passesThroughZero(this.vel, delta.v)
    const wz = passesThroughZero(this.rvel, delta.w)
    const halts = this.state === State.Rolling ? vz || wz : vz && wz

    if (!halts) return false
    return Math.abs(this.rvel.z) <= Math.abs(delta.w.z)
  }

  setStationary(): void {
    this.vel.copy(zero)
    this.rvel.copy(zero)
    this.state = State.Stationary
  }

  isRolling(): boolean {
    return (
      this.rvel.lengthSq() !== 0 &&
      surfaceVelocityFull(this.vel, this.rvel).length() < Ball.transition
    )
  }

  onTable(): boolean {
    return this.state !== State.Falling && this.state !== State.InPocket
  }

  inMotion(): boolean {
    return (
      this.state === State.Rolling ||
      this.state === State.Sliding ||
      this.isFalling()
    )
  }

  isFalling(): boolean {
    return this.state === State.Falling
  }

  futurePosition(t: number): Vector3 {
    this.futurePos.copy(this.pos).addScaledVector(this.vel, t)
    return this.futurePos
  }

  fround(): void {
    this.pos.x = Math.fround(this.pos.x)
    this.pos.y = Math.fround(this.pos.y)
    this.vel.x = Math.fround(this.vel.x)
    this.vel.y = Math.fround(this.vel.y)
    this.rvel.x = Math.fround(this.rvel.x)
    this.rvel.y = Math.fround(this.rvel.y)
    this.rvel.z = Math.fround(this.rvel.z)
  }
}
