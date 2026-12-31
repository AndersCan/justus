import { svg, type SVGTemplateResult } from "lit-html";
import type { Point } from "./field-layout";
import type { Side } from "./where-it-broke";

export interface BrokenLineOptions {
  /** The peer's end; the other is this phone's. */
  to: Point;
  side: Side | undefined;
}

/** How far from this phone the line breaks, as a part of its length. */
export const BREAK_AT: Record<Side, number> = { yours: 0.3, between: 0.5, theirs: 0.7 };

/**
 * A line that stops at a cross where the trouble is, as SVG parts to put inside an `svg`. When the side is unknown,
 * nothing says where it broke: one muted dashed line runs the whole way, with no cross.
 */
export function brokenLine(from: Point, options: BrokenLineOptions): SVGTemplateResult {
  if (options.side === undefined) {
    return svg`<line
    class="peer-line-missed"
    x1="${from.x}"
    y1="${from.y}"
    x2="${options.to.x}"
    y2="${options.to.y}"></line>`;
  }
  const fraction = BREAK_AT[options.side];
  const deltaX = options.to.x - from.x;
  const deltaY = options.to.y - from.y;
  const length = Math.hypot(deltaX, deltaY);
  // A zero-length line has no direction; a unit of 0 keeps every point at `from`.
  const unit: Point = { x: deltaX / (length || 1), y: deltaY / (length || 1) };
  const breakDistance = fraction * length;
  const reachedEnd = pointAt({ from, unit, distance: breakDistance - GAP_UNITS });
  const missedStart = pointAt({ from, unit, distance: breakDistance + GAP_UNITS });
  const breakPoint = pointAt({ from, unit, distance: breakDistance });
  const crossLines = crossOf(breakPoint);
  return svg`<line
    class="peer-line-reached"
    x1="${from.x}"
    y1="${from.y}"
    x2="${reachedEnd.x}"
    y2="${reachedEnd.y}"></line>
  <line
    class="peer-line-missed"
    x1="${missedStart.x}"
    y1="${missedStart.y}"
    x2="${options.to.x}"
    y2="${options.to.y}"></line>
  <g class="peer-line-cross">
    <line
      x1="${crossLines.firstFrom.x}"
      y1="${crossLines.firstFrom.y}"
      x2="${crossLines.firstTo.x}"
      y2="${crossLines.firstTo.y}"></line>
    <line
      x1="${crossLines.secondFrom.x}"
      y1="${crossLines.secondFrom.y}"
      x2="${crossLines.secondTo.x}"
      y2="${crossLines.secondTo.y}"></line>
  </g>`;
}

/** Space left between a line and the break, in the drawing's units. */
const GAP_UNITS = 8;
/** How far each arm of the cross reaches from the break, in the drawing's units. */
const CROSS_REACH = 5;

interface PointAtOptions {
  from: Point;
  unit: Point;
  distance: number;
}

/** The point `distance` units along the direction `unit` from `from`. */
function pointAt(options: PointAtOptions): Point {
  return {
    x: options.from.x + options.unit.x * options.distance,
    y: options.from.y + options.unit.y * options.distance,
  };
}

interface CrossLines {
  firstFrom: Point;
  firstTo: Point;
  secondFrom: Point;
  secondTo: Point;
}

/** The two diagonals of an X centred on `center`. */
function crossOf(center: Point): CrossLines {
  return {
    firstFrom: { x: center.x - CROSS_REACH, y: center.y - CROSS_REACH },
    firstTo: { x: center.x + CROSS_REACH, y: center.y + CROSS_REACH },
    secondFrom: { x: center.x + CROSS_REACH, y: center.y - CROSS_REACH },
    secondTo: { x: center.x - CROSS_REACH, y: center.y + CROSS_REACH },
  };
}
