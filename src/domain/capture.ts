export const CAPTURE_MODES = ["element", "freeform"] as const;

export type CaptureMode = (typeof CAPTURE_MODES)[number];

export type Rect = Readonly<{
  x: number;
  y: number;
  width: number;
  height: number;
}>;

export type Viewport = Readonly<{
  width: number;
  height: number;
}>;

export type CaptureArea = Readonly<
  Rect & {
    mode: CaptureMode;
    viewport: Viewport;
  }
>;

export type ImageSize = Readonly<{
  width: number;
  height: number;
}>;

export type ImagePixelCrop = Readonly<{
  x: number;
  y: number;
  width: number;
  height: number;
}>;

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number`);
  }
}

function assertPositive(value: number, name: string): void {
  assertFinite(value, name);

  if (value <= 0) {
    throw new RangeError(`${name} must be greater than zero`);
  }
}

export function normalizeRect(rect: Rect): Rect {
  assertFinite(rect.x, "rect.x");
  assertFinite(rect.y, "rect.y");
  assertFinite(rect.width, "rect.width");
  assertFinite(rect.height, "rect.height");

  const x = rect.width < 0 ? rect.x + rect.width : rect.x;
  const y = rect.height < 0 ? rect.y + rect.height : rect.y;

  return {
    x,
    y,
    width: Math.abs(rect.width),
    height: Math.abs(rect.height),
  };
}

export function normalizeViewport(viewport: Viewport): Viewport {
  assertPositive(viewport.width, "viewport.width");
  assertPositive(viewport.height, "viewport.height");

  return {
    width: viewport.width,
    height: viewport.height,
  };
}

export function normalizeCaptureArea(area: CaptureArea): CaptureArea {
  return {
    ...normalizeRect(area),
    mode: area.mode,
    viewport: normalizeViewport(area.viewport),
  };
}

export function intersectRects(first: Rect, second: Rect): Rect | null {
  const normalizedFirst = normalizeRect(first);
  const normalizedSecond = normalizeRect(second);
  const x = Math.max(normalizedFirst.x, normalizedSecond.x);
  const y = Math.max(normalizedFirst.y, normalizedSecond.y);
  const right = Math.min(
    normalizedFirst.x + normalizedFirst.width,
    normalizedSecond.x + normalizedSecond.width,
  );
  const bottom = Math.min(
    normalizedFirst.y + normalizedFirst.height,
    normalizedSecond.y + normalizedSecond.height,
  );

  if (right <= x || bottom <= y) {
    return null;
  }

  return {
    x,
    y,
    width: right - x,
    height: bottom - y,
  };
}

export function intersectCaptureAreaWithViewport(area: CaptureArea): CaptureArea | null {
  const normalizedArea = normalizeCaptureArea(area);
  const intersection = intersectRects(normalizedArea, {
    x: 0,
    y: 0,
    ...normalizedArea.viewport,
  });

  if (!intersection) {
    return null;
  }

  return {
    ...intersection,
    mode: normalizedArea.mode,
    viewport: normalizedArea.viewport,
  };
}

/**
 * Converts a CSS-pixel capture area into integer screenshot pixels.
 *
 * The scale is derived independently for each axis from the captured image's
 * actual dimensions. devicePixelRatio is intentionally not part of the input,
 * because browser zoom and capture behavior can make it differ from this ratio.
 */
export function calculateImagePixelCrop(
  area: CaptureArea,
  imageSize: ImageSize,
): ImagePixelCrop | null {
  assertPositive(imageSize.width, "imageSize.width");
  assertPositive(imageSize.height, "imageSize.height");

  const visibleArea = intersectCaptureAreaWithViewport(area);

  if (!visibleArea) {
    return null;
  }

  const scaleX = imageSize.width / visibleArea.viewport.width;
  const scaleY = imageSize.height / visibleArea.viewport.height;
  const left = Math.max(0, Math.floor(visibleArea.x * scaleX));
  const top = Math.max(0, Math.floor(visibleArea.y * scaleY));
  const right = Math.min(
    imageSize.width,
    Math.ceil((visibleArea.x + visibleArea.width) * scaleX),
  );
  const bottom = Math.min(
    imageSize.height,
    Math.ceil((visibleArea.y + visibleArea.height) * scaleY),
  );

  if (right <= left || bottom <= top) {
    return null;
  }

  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  };
}
