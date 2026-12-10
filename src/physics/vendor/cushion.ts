/**
 * Adapted from https://github.com/tailuge/billiards (commit 8de2f6da2350857ed2c8886eb583b7024cc456df)
 * Licensed under GPL-3.0.
 */
import type { Ball } from './ball'
import { TableGeometry } from './tablegeometry'
import { type CushionModel, bounceHanBlend, rotateApplyUnrotate } from './physics'
import type { Vector3 } from './vec3'
import { PocketGeometry } from './pocketgeometry'

export class Cushion {
  static bounceAny(
    ball: Ball,
    t: number,
    hasPockets = true,
    cushionModel: CushionModel = bounceHanBlend,
  ): { incidentSpeed: number; cushion: string } | undefined {
    const futurePosition = ball.futurePosition(t)

    if (Cushion.willBounceLong(futurePosition, hasPockets)) {
      const isTop = futurePosition.y > TableGeometry.tableY
      // Only bounce if ball is actually heading INTO this rail
      if ((isTop && ball.vel.y <= 0) || (!isTop && ball.vel.y >= 0)) {
        return undefined
      }
      const dir = isTop ? -Math.PI / 2 : Math.PI / 2
      const cushion = isTop ? 'L' : 'l'
      return {
        incidentSpeed: Cushion.bounceIn(dir, ball, cushionModel),
        cushion,
      }
    }

    if (Cushion.willBounceShort(futurePosition, hasPockets)) {
      const isRight = futurePosition.x > TableGeometry.tableX
      if ((isRight && ball.vel.x <= 0) || (!isRight && ball.vel.x >= 0)) {
        return undefined
      }
      const dir = isRight ? 0 : Math.PI
      const cushion = isRight ? 'S' : 's'
      return {
        incidentSpeed: Cushion.bounceIn(dir, ball, cushionModel),
        cushion,
      }
    }

    return undefined
  }

  static willBounceShort(futurePosition: Vector3, hasPockets: boolean): boolean {
    if (!hasPockets) {
      return Cushion.willBounceShortSegment(
        TableGeometry.Y,
        -TableGeometry.Y,
        futurePosition,
      )
    }
    return Cushion.willBounceShortSegment(
      PocketGeometry.pockets.pocketNW.knuckleSW.pos.y,
      PocketGeometry.pockets.pocketSW.knuckleNW.pos.y,
      futurePosition,
    )
  }

  static willBounceLong(futurePosition: Vector3, hasPockets: boolean): boolean {
    if (!hasPockets) {
      return Cushion.willBounceLongSegment(
        -TableGeometry.X,
        TableGeometry.X,
        futurePosition,
      )
    }
    return (
      Cushion.willBounceLongSegment(
        PocketGeometry.pockets.pocketNW.knuckleNE.pos.x,
        PocketGeometry.pockets.pocketN.knuckleNW.pos.x,
        futurePosition,
      ) ||
      Cushion.willBounceLongSegment(
        PocketGeometry.pockets.pocketN.knuckleNE.pos.x,
        PocketGeometry.pockets.pocketNE.knuckleNW.pos.x,
        futurePosition,
      )
    )
  }

  private static willBounceLongSegment(
    left: number,
    right: number,
    futurePosition: Vector3,
  ): boolean {
    return (
      futurePosition.x > left &&
      futurePosition.x < right &&
      Math.abs(futurePosition.y) > TableGeometry.tableY
    )
  }

  private static willBounceShortSegment(
    top: number,
    bottom: number,
    futurePosition: Vector3,
  ): boolean {
    return (
      futurePosition.y > bottom &&
      futurePosition.y < top &&
      Math.abs(futurePosition.x) > TableGeometry.tableX
    )
  }

  private static bounceIn(
    rotation: number,
    ball: Ball,
    cushionModel: CushionModel,
  ): number {
    const delta = rotateApplyUnrotate(
      rotation,
      ball.vel,
      ball.rvel,
      cushionModel,
    )
    ball.vel.add(delta.v)
    ball.rvel.add(delta.w)
    return delta.v.length()
  }
}
