import {
  POINTER_DRAG_THRESHOLD_CSS_PX,
  classifyPointerGesture,
} from "./gesture";

describe("classifyPointerGesture", () => {
  it("classifies movement under 6 CSS px as a click", () => {
    expect(classifyPointerGesture({ x: 10, y: 20 }, { x: 13, y: 24 })).toEqual({
      kind: "click",
      point: { x: 13, y: 24 },
      distance: 5,
    });
  });

  it("classifies exactly 6 CSS px as a freeform selection", () => {
    expect(classifyPointerGesture({ x: 10, y: 20 }, { x: 16, y: 20 })).toEqual({
      kind: "freeform",
      rect: { x: 10, y: 20, width: 6, height: 0 },
      distance: POINTER_DRAG_THRESHOLD_CSS_PX,
    });
  });

  it("uses Euclidean distance for diagonal movement", () => {
    expect(classifyPointerGesture({ x: 0, y: 0 }, { x: 4, y: 5 }).kind).toBe("freeform");
  });

  it("normalizes a selection dragged toward the upper left", () => {
    expect(classifyPointerGesture({ x: 20, y: 30 }, { x: 10, y: 5 })).toMatchObject({
      kind: "freeform",
      rect: { x: 10, y: 5, width: 10, height: 25 },
    });
  });

  it("supports an explicit threshold", () => {
    expect(classifyPointerGesture({ x: 0, y: 0 }, { x: 1, y: 0 }, 1).kind).toBe(
      "freeform",
    );
  });

  it("rejects invalid points and thresholds", () => {
    expect(() => classifyPointerGesture({ x: Number.NaN, y: 0 }, { x: 1, y: 1 })).toThrow(
      RangeError,
    );
    expect(() => classifyPointerGesture({ x: 0, y: 0 }, { x: Infinity, y: 1 })).toThrow(
      RangeError,
    );
    expect(() => classifyPointerGesture({ x: 0, y: 0 }, { x: 1, y: 1 }, -1)).toThrow(
      RangeError,
    );
  });
});
