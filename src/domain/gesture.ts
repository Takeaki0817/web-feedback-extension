import { normalizeRect, type Rect } from "./capture";

export const POINTER_DRAG_THRESHOLD_CSS_PX = 6;

export type Point = Readonly<{
  x: number;
  y: number;
}>;

export type PointerGesture =
  | Readonly<{
      kind: "click";
      point: Point;
      distance: number;
    }>
  | Readonly<{
      kind: "freeform";
      rect: Rect;
      distance: number;
    }>;

function assertPoint(point: Point, name: string): void {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new RangeError(`${name} must contain finite coordinates`);
  }
}

export function classifyPointerGesture(
  start: Point,
  end: Point,
  threshold = POINTER_DRAG_THRESHOLD_CSS_PX,
): PointerGesture {
  assertPoint(start, "start");
  assertPoint(end, "end");

  if (!Number.isFinite(threshold) || threshold < 0) {
    throw new RangeError("threshold must be a finite, non-negative number");
  }

  const deltaX = end.x - start.x;
  const deltaY = end.y - start.y;
  const distance = Math.hypot(deltaX, deltaY);

  if (distance < threshold) {
    return {
      kind: "click",
      point: { ...end },
      distance,
    };
  }

  return {
    kind: "freeform",
    rect: normalizeRect({
      x: start.x,
      y: start.y,
      width: deltaX,
      height: deltaY,
    }),
    distance,
  };
}
