/**
 * Adapted from https://github.com/tailuge/billiards (commit 8de2f6da2350857ed2c8886eb583b7024cc456df)
 * Licensed under GPL-3.0.
 */
import { Vector3 } from './vec3'
import { Knuckle } from './knuckle'
import { Pocket } from './pocket'
import { TableGeometry } from './tablegeometry'
import { R } from './constants'

export interface CornerPocketSet {
  pocket: Pocket
  knuckleNE?: Knuckle
  knuckleSW?: Knuckle
  knuckleNW?: Knuckle
  knuckleSE?: Knuckle
}

export interface PocketsMap {
  pocketNW: { pocket: Pocket; knuckleNE: Knuckle; knuckleSW: Knuckle }
  pocketN: { pocket: Pocket; knuckleNE: Knuckle; knuckleNW: Knuckle }
  pocketS: { pocket: Pocket; knuckleSE: Knuckle; knuckleSW: Knuckle }
  pocketNE: { pocket: Pocket; knuckleNW: Knuckle; knuckleSE: Knuckle }
  pocketSE: { pocket: Pocket; knuckleNE: Knuckle; knuckleSW: Knuckle }
  pocketSW: { pocket: Pocket; knuckleSE: Knuckle; knuckleNW: Knuckle }
}

export class PocketGeometry {
  static PX: number
  static PY: number
  static knuckleInset: number
  static knuckleRadius: number
  static middleKnuckleInset: number
  static middleKnuckleRadius: number
  static cornerRadius: number
  static middleRadius: number

  static pockets: PocketsMap
  static knuckles: Knuckle[]
  static pocketCenters: Pocket[]

  static {
    PocketGeometry.scaleToRadius(R)
  }

  static scaleToRadius(r: number): void {
    PocketGeometry.PX = TableGeometry.tableX + r * (0.8 / 0.5)
    PocketGeometry.PY = TableGeometry.tableY + r * (0.8 / 0.5)
    PocketGeometry.knuckleInset = (r * 1.6) / 0.5
    PocketGeometry.knuckleRadius = (r * 0.31) / 0.5
    PocketGeometry.middleKnuckleInset = (r * 1.385) / 0.5
    PocketGeometry.middleKnuckleRadius = (r * 0.2) / 0.5
    PocketGeometry.cornerRadius = (r * 1.1) / 0.5
    PocketGeometry.middleRadius = (r * 0.9) / 0.5
    PocketGeometry.pocketLayout(r)
    PocketGeometry.enumerateCenters()
    PocketGeometry.enumerateKnuckles()
  }

  static enumerateKnuckles(): void {
    PocketGeometry.knuckles = [
      PocketGeometry.pockets.pocketNW.knuckleNE,
      PocketGeometry.pockets.pocketNW.knuckleSW,
      PocketGeometry.pockets.pocketN.knuckleNW,
      PocketGeometry.pockets.pocketN.knuckleNE,
      PocketGeometry.pockets.pocketS.knuckleSW,
      PocketGeometry.pockets.pocketS.knuckleSE,
      PocketGeometry.pockets.pocketNE.knuckleNW,
      PocketGeometry.pockets.pocketNE.knuckleSE,
      PocketGeometry.pockets.pocketSE.knuckleNE,
      PocketGeometry.pockets.pocketSE.knuckleSW,
      PocketGeometry.pockets.pocketSW.knuckleSE,
      PocketGeometry.pockets.pocketSW.knuckleNW,
    ]
  }

  static enumerateCenters(): void {
    PocketGeometry.pocketCenters = [
      PocketGeometry.pockets.pocketNW.pocket,
      PocketGeometry.pockets.pocketSW.pocket,
      PocketGeometry.pockets.pocketN.pocket,
      PocketGeometry.pockets.pocketS.pocket,
      PocketGeometry.pockets.pocketNE.pocket,
      PocketGeometry.pockets.pocketSE.pocket,
    ]
  }

  static pocketLayout(r: number): void {
    PocketGeometry.pockets = {
      pocketNW: {
        pocket: new Pocket(
          new Vector3(-PocketGeometry.PX, PocketGeometry.PY, 0),
          PocketGeometry.cornerRadius,
          'top-left',
        ),
        knuckleNE: new Knuckle(
          new Vector3(
            -TableGeometry.X + PocketGeometry.knuckleInset,
            TableGeometry.Y + PocketGeometry.knuckleRadius,
            0,
          ),
          PocketGeometry.knuckleRadius,
        ),
        knuckleSW: new Knuckle(
          new Vector3(
            -TableGeometry.X - PocketGeometry.knuckleRadius,
            TableGeometry.Y - PocketGeometry.knuckleInset,
            0,
          ),
          PocketGeometry.knuckleRadius,
        ),
      },
      pocketN: {
        pocket: new Pocket(
          new Vector3(0, PocketGeometry.PY + (r * 0.7) / 0.5, 0),
          PocketGeometry.middleRadius,
          'top-middle',
        ),
        knuckleNE: new Knuckle(
          new Vector3(
            PocketGeometry.middleKnuckleInset,
            TableGeometry.Y + PocketGeometry.middleKnuckleRadius,
            0,
          ),
          PocketGeometry.middleKnuckleRadius,
        ),
        knuckleNW: new Knuckle(
          new Vector3(
            -PocketGeometry.middleKnuckleInset,
            TableGeometry.Y + PocketGeometry.middleKnuckleRadius,
            0,
          ),
          PocketGeometry.middleKnuckleRadius,
        ),
      },
      pocketS: {
        pocket: new Pocket(
          new Vector3(0, -PocketGeometry.PY - (r * 0.7) / 0.5, 0),
          PocketGeometry.middleRadius,
          'bottom-middle',
        ),
        knuckleSE: new Knuckle(
          new Vector3(
            PocketGeometry.middleKnuckleInset,
            -TableGeometry.Y - PocketGeometry.middleKnuckleRadius,
            0,
          ),
          PocketGeometry.middleKnuckleRadius,
        ),
        knuckleSW: new Knuckle(
          new Vector3(
            -PocketGeometry.middleKnuckleInset,
            -TableGeometry.Y - PocketGeometry.middleKnuckleRadius,
            0,
          ),
          PocketGeometry.middleKnuckleRadius,
        ),
      },
      pocketNE: {
        pocket: new Pocket(
          new Vector3(PocketGeometry.PX, PocketGeometry.PY, 0),
          PocketGeometry.cornerRadius,
          'top-right',
        ),
        knuckleNW: new Knuckle(
          new Vector3(
            TableGeometry.X - PocketGeometry.knuckleInset,
            TableGeometry.Y + PocketGeometry.knuckleRadius,
            0,
          ),
          PocketGeometry.knuckleRadius,
        ),
        knuckleSE: new Knuckle(
          new Vector3(
            TableGeometry.X + PocketGeometry.knuckleRadius,
            TableGeometry.Y - PocketGeometry.knuckleInset,
            0,
          ),
          PocketGeometry.knuckleRadius,
        ),
      },
      pocketSE: {
        pocket: new Pocket(
          new Vector3(PocketGeometry.PX, -PocketGeometry.PY, 0),
          PocketGeometry.cornerRadius,
          'bottom-right',
        ),
        knuckleNE: new Knuckle(
          new Vector3(
            TableGeometry.X + PocketGeometry.knuckleRadius,
            -TableGeometry.Y + PocketGeometry.knuckleInset,
            0,
          ),
          PocketGeometry.knuckleRadius,
        ),
        knuckleSW: new Knuckle(
          new Vector3(
            TableGeometry.X - PocketGeometry.knuckleInset,
            -TableGeometry.Y - PocketGeometry.knuckleRadius,
            0,
          ),
          PocketGeometry.knuckleRadius,
        ),
      },
      pocketSW: {
        pocket: new Pocket(
          new Vector3(-PocketGeometry.PX, -PocketGeometry.PY, 0),
          PocketGeometry.cornerRadius,
          'bottom-left',
        ),
        knuckleSE: new Knuckle(
          new Vector3(
            -TableGeometry.X + PocketGeometry.knuckleInset,
            -TableGeometry.Y - PocketGeometry.knuckleRadius,
            0,
          ),
          PocketGeometry.knuckleRadius,
        ),
        knuckleNW: new Knuckle(
          new Vector3(
            -TableGeometry.X - PocketGeometry.knuckleRadius,
            -TableGeometry.Y + PocketGeometry.knuckleInset,
            0,
          ),
          PocketGeometry.knuckleRadius,
        ),
      },
    }
  }
}
