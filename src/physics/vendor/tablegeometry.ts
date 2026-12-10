/**
 * Adapted from https://github.com/tailuge/billiards (commit 8de2f6da2350857ed2c8886eb583b7024cc456df)
 * Licensed under GPL-3.0.
 */
import { R } from './constants'

export class TableGeometry {
  static tableX: number
  static tableY: number
  static X: number
  static Y: number
  static hasPockets: boolean = true

  static {
    TableGeometry.scaleToRadius(R)
  }

  static scaleToRadius(r: number): void {
    TableGeometry.tableX = r * 43
    TableGeometry.tableY = r * 21
    TableGeometry.X = TableGeometry.tableX + r
    TableGeometry.Y = TableGeometry.tableY + r
  }

  /** Set explicit playing surface half-dimensions (cushion nose to centre) */
  static configure9FtPool(halfLength: number, halfWidth: number, ballRadius: number): void {
    TableGeometry.X = halfLength
    TableGeometry.Y = halfWidth
    TableGeometry.tableX = halfLength - ballRadius
    TableGeometry.tableY = halfWidth - ballRadius
    TableGeometry.hasPockets = true
  }
}
