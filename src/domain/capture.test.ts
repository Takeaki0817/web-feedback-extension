import {
  calculateImagePixelCrop,
  intersectCaptureAreaWithViewport,
  intersectRects,
  normalizeCaptureArea,
  normalizeRect,
  normalizeViewport,
  type CaptureArea,
} from "./capture";

const viewport = { width: 1000, height: 500 };

describe("normalizeRect", () => {
  it("normalizes a rectangle drawn toward the upper left", () => {
    expect(normalizeRect({ x: 50, y: 80, width: -30, height: -50 })).toEqual({
      x: 20,
      y: 30,
      width: 30,
      height: 50,
    });
  });

  it("keeps an already normalized rectangle", () => {
    expect(normalizeRect({ x: -5, y: 2, width: 10, height: 12 })).toEqual({
      x: -5,
      y: 2,
      width: 10,
      height: 12,
    });
  });

  it("rejects non-finite coordinates", () => {
    expect(() => normalizeRect({ x: Number.NaN, y: 0, width: 1, height: 1 })).toThrow(
      RangeError,
    );
    expect(() => normalizeRect({ x: 0, y: Infinity, width: 1, height: 1 })).toThrow(
      RangeError,
    );
    expect(() => normalizeRect({ x: 0, y: 0, width: Number.NaN, height: 1 })).toThrow(
      RangeError,
    );
    expect(() => normalizeRect({ x: 0, y: 0, width: 1, height: -Infinity })).toThrow(
      RangeError,
    );
  });
});

describe("viewport and capture area normalization", () => {
  it("normalizes the rectangle while preserving capture metadata", () => {
    expect(
      normalizeCaptureArea({
        mode: "freeform",
        x: 20,
        y: 30,
        width: -10,
        height: -15,
        viewport,
      }),
    ).toEqual({
      mode: "freeform",
      x: 10,
      y: 15,
      width: 10,
      height: 15,
      viewport,
    });
  });

  it("accepts positive finite viewport dimensions", () => {
    expect(normalizeViewport(viewport)).toEqual(viewport);
  });

  it.each([
    { width: 0, height: 1 },
    { width: -1, height: 1 },
    { width: 1, height: Number.NaN },
  ])("rejects invalid viewport dimensions: %o", (invalidViewport) => {
    expect(() => normalizeViewport(invalidViewport)).toThrow(RangeError);
  });
});

describe("intersectRects", () => {
  it("returns the overlapping portion after normalizing both rectangles", () => {
    expect(
      intersectRects(
        { x: 10, y: 10, width: 30, height: 20 },
        { x: 35, y: 25, width: -20, height: -20 },
      ),
    ).toEqual({ x: 15, y: 10, width: 20, height: 15 });
  });

  it("returns null for separated or edge-touching rectangles", () => {
    expect(
      intersectRects(
        { x: 0, y: 0, width: 10, height: 10 },
        { x: 20, y: 20, width: 5, height: 5 },
      ),
    ).toBeNull();
    expect(
      intersectRects(
        { x: 0, y: 0, width: 10, height: 10 },
        { x: 10, y: 0, width: 5, height: 5 },
      ),
    ).toBeNull();
  });
});

describe("intersectCaptureAreaWithViewport", () => {
  it("clips an area to the visible viewport", () => {
    expect(
      intersectCaptureAreaWithViewport({
        mode: "element",
        x: -20,
        y: 450,
        width: 100,
        height: 100,
        viewport,
      }),
    ).toEqual({
      mode: "element",
      x: 0,
      y: 450,
      width: 80,
      height: 50,
      viewport,
    });
  });

  it("returns null when the area is outside the viewport", () => {
    expect(
      intersectCaptureAreaWithViewport({
        mode: "element",
        x: 1100,
        y: 0,
        width: 100,
        height: 100,
        viewport,
      }),
    ).toBeNull();
  });
});

describe("calculateImagePixelCrop", () => {
  const area: CaptureArea = {
    mode: "element",
    x: 100,
    y: 50,
    width: 200,
    height: 100,
    viewport,
  };

  it("uses actual image-to-viewport ratios instead of DPR", () => {
    expect(calculateImagePixelCrop(area, { width: 1500, height: 1000 })).toEqual({
      x: 150,
      y: 100,
      width: 300,
      height: 200,
    });
  });

  it("rounds outer edges outward so fractional source pixels are not lost", () => {
    expect(
      calculateImagePixelCrop(
        {
          mode: "freeform",
          x: 10.2,
          y: 10.2,
          width: 10.1,
          height: 10.1,
          viewport: { width: 100, height: 100 },
        },
        { width: 150, height: 150 },
      ),
    ).toEqual({ x: 15, y: 15, width: 16, height: 16 });
  });

  it("clips in CSS pixels before scaling to the image bounds", () => {
    expect(
      calculateImagePixelCrop(
        {
          mode: "element",
          x: -50,
          y: 450,
          width: 150,
          height: 100,
          viewport,
        },
        { width: 2000, height: 1500 },
      ),
    ).toEqual({ x: 0, y: 1350, width: 200, height: 150 });
  });

  it("returns null for an area with no visible pixels", () => {
    expect(
      calculateImagePixelCrop(
        { mode: "element", x: -10, y: -10, width: 5, height: 5, viewport },
        { width: 2000, height: 1000 },
      ),
    ).toBeNull();
  });

  it.each([
    { width: 0, height: 100 },
    { width: 100, height: -1 },
    { width: Number.NaN, height: 100 },
  ])("rejects invalid image dimensions: %o", (imageSize) => {
    expect(() => calculateImagePixelCrop(area, imageSize)).toThrow(RangeError);
  });
});
