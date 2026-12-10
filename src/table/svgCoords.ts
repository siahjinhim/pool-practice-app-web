import { HALF_LENGTH, HALF_WIDTH, RAIL_FRAME_WIDTH } from './constants'
import type { Point } from './types'

/** 1 metre = 1000 SVG user units (millimetres) for crisp rendering across browsers */
export const SVG_SCALE = 1000

export const SVG_PADDING_M = RAIL_FRAME_WIDTH + 0.015 // 0.16 m around playing surface
export const SVG_MIN_X = -(HALF_LENGTH + SVG_PADDING_M) * SVG_SCALE
export const SVG_MIN_Y = -(HALF_WIDTH + SVG_PADDING_M) * SVG_SCALE
export const SVG_WIDTH = (HALF_LENGTH + SVG_PADDING_M) * 2 * SVG_SCALE
export const SVG_HEIGHT = (HALF_WIDTH + SVG_PADDING_M) * 2 * SVG_SCALE
export const SVG_VIEWBOX = `${SVG_MIN_X} ${SVG_MIN_Y} ${SVG_WIDTH} ${SVG_HEIGHT}`

/** Convert table coordinates (metres, +y up) to SVG user coordinates (mm, +y down) */
export function tableToSvg(p: Point): { x: number; y: number } {
  return { x: p.x * SVG_SCALE, y: -p.y * SVG_SCALE }
}

/** Convert SVG user coordinates (mm, +y down) to table coordinates (metres, +y up) */
export function svgToTable(sx: number, sy: number): Point {
  return { x: sx / SVG_SCALE, y: -sy / SVG_SCALE }
}

/** Convert a client (screen) pixel point to table metres using an SVG element's CTM */
export function clientToTablePoint(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
  liftScreenPx = 0,
): Point | null {
  const ctm = svg.getScreenCTM()
  if (!ctm) return null
  const inv = ctm.inverse()
  const pt = svg.createSVGPoint()
  pt.x = clientX
  pt.y = clientY - liftScreenPx
  const svgPt = pt.matrixTransform(inv)
  return svgToTable(svgPt.x, svgPt.y)
}
