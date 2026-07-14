import { afterEach, describe, expect, it, vi } from "vitest";

import type { CaptureArea } from "../domain";
import { ExtensionError } from "../shared/errors";
import {
  assertSourceTabIsActive,
  blobToDataUrlInWorker,
  captureAndCropVisibleTab,
} from "./capture";

const ORIGIN = "https://app.example.com";
const VALID_PNG_DATA_URL = "data:image/png;base64,cG5n";

const AREA: CaptureArea = {
  mode: "element",
  x: 10,
  y: 10,
  width: 40,
  height: 30,
  viewport: { width: 200, height: 100 },
};

// jsdom's global Blob (and the Blob returned by its Response) lacks
// arrayBuffer(); blobToDataUrlInWorker only reads arrayBuffer() and type, so a
// minimal stub exercises the production path faithfully.
function blobLike(bytes: Uint8Array, type: string): Blob {
  return {
    type,
    arrayBuffer: () =>
      Promise.resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)),
  } as unknown as Blob;
}

function pngBlob(bytes: Uint8Array): Blob {
  return blobLike(bytes, "image/png");
}

type BitmapStub = { width: number; height: number; close: () => void };

function stubCaptureGlobals(overrides: {
  captureVisibleTab?: () => Promise<string>;
  fetchImpl?: typeof fetch;
  createImageBitmapImpl?: (blob: Blob) => Promise<BitmapStub>;
  getContext?: () => unknown;
  drawImage?: () => void;
  convertToBlob?: () => Promise<Blob>;
  offscreenCanvasImpl?: unknown;
} = {}): { close: ReturnType<typeof vi.fn> } {
  const close = vi.fn();
  const bitmap: BitmapStub = { width: 400, height: 200, close };

  vi.stubGlobal("chrome", {
    tabs: {
      captureVisibleTab:
        overrides.captureVisibleTab ?? (() => Promise.resolve(VALID_PNG_DATA_URL)),
      query: vi.fn(),
    },
  });
  vi.stubGlobal("fetch", overrides.fetchImpl ?? fetchReturningPngBlob());
  vi.stubGlobal(
    "createImageBitmap",
    overrides.createImageBitmapImpl ?? (() => Promise.resolve(bitmap)),
  );
  vi.stubGlobal(
    "OffscreenCanvas",
    overrides.offscreenCanvasImpl ??
      class {
        constructor(
          public width: number,
          public height: number,
        ) {}
        getContext =
          overrides.getContext ??
          (() => ({ drawImage: overrides.drawImage ?? vi.fn() }));
        convertToBlob =
          overrides.convertToBlob ?? (() => Promise.resolve(pngBlob(new Uint8Array([9]))));
      },
  );

  return { close };
}

// fetch() returning a data-url blob is simpler to stub as a Response-like object
// exposing blob(); the production code only calls `.blob()` on the result.
function fetchReturningPngBlob(): typeof fetch {
  return (() =>
    Promise.resolve({
      blob: () => Promise.resolve(pngBlob(new Uint8Array([1, 2, 3]))),
    })) as unknown as typeof fetch;
}

describe("blobToDataUrlInWorker", () => {
  it("encodes an empty blob as a base64 png data url", async () => {
    const dataUrl = await blobToDataUrlInWorker(pngBlob(new Uint8Array()));
    expect(dataUrl).toBe("data:image/png;base64,");
  });

  it("falls back to image/png when the blob has no type", async () => {
    const dataUrl = await blobToDataUrlInWorker(blobLike(new Uint8Array([1]), ""));
    expect(dataUrl.startsWith("data:image/png;base64,")).toBe(true);
  });

  it("encodes data spanning multiple 0x8000 chunks without stack overflow", async () => {
    const size = 0x8000 * 2 + 5;
    const dataUrl = await blobToDataUrlInWorker(pngBlob(new Uint8Array(size).fill(65)));
    const base64 = dataUrl.split(",")[1] ?? "";
    expect(atob(base64).length).toBe(size);
  });
});

describe("assertSourceTabIsActive", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubActiveTab(activeTabId: number | undefined): void {
    vi.stubGlobal("chrome", {
      tabs: {
        query: () => Promise.resolve(activeTabId === undefined ? [] : [{ id: activeTabId }]),
      },
    });
  }

  it("rejects when the sender is not a top frame", async () => {
    await expect(
      assertSourceTabIsActive(
        { tab: { id: 1, windowId: 2 }, frameId: 1, url: `${ORIGIN}/page` } as chrome.runtime.MessageSender,
        ORIGIN,
      ),
    ).rejects.toMatchObject({ code: "CAPTURE_FAILED" });
  });

  it("rejects when the sender origin does not match the expected origin", async () => {
    await expect(
      assertSourceTabIsActive(
        {
          tab: { id: 1, windowId: 2 },
          frameId: 0,
          url: "https://evil.example.com/page",
        } as chrome.runtime.MessageSender,
        ORIGIN,
      ),
    ).rejects.toMatchObject({ code: "CAPTURE_FAILED" });
  });

  it("rejects with SOURCE_TAB_INACTIVE when another tab is active", async () => {
    stubActiveTab(99);
    await expect(
      assertSourceTabIsActive(
        { tab: { id: 1, windowId: 2 }, frameId: 0, url: `${ORIGIN}/page` } as chrome.runtime.MessageSender,
        ORIGIN,
      ),
    ).rejects.toMatchObject({ code: "SOURCE_TAB_INACTIVE", retryable: true });
  });

  it("returns source metadata when the source tab is active", async () => {
    stubActiveTab(1);
    await expect(
      assertSourceTabIsActive(
        {
          tab: { id: 1, windowId: 2 },
          frameId: 0,
          documentId: "doc-1",
          url: `${ORIGIN}/page`,
        } as chrome.runtime.MessageSender,
        ORIGIN,
      ),
    ).resolves.toEqual({ tabId: 1, windowId: 2, documentId: "doc-1", frameId: 0 });
  });
});

describe("captureAndCropVisibleTab", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const OUT_OF_BOUNDS: CaptureArea = {
    mode: "element",
    x: 1_000,
    y: 1_000,
    width: 10,
    height: 10,
    viewport: { width: 200, height: 100 },
  };

  it("returns a cropped png data url on success and closes the bitmap once", async () => {
    const { close } = stubCaptureGlobals();
    const dataUrl = await captureAndCropVisibleTab(2, AREA);
    expect(dataUrl.startsWith("data:image/png;base64,")).toBe(true);
    expect(close).toHaveBeenCalledOnce();
  });

  it("maps captureVisibleTab rejection to a retryable CAPTURE_FAILED", async () => {
    stubCaptureGlobals({
      captureVisibleTab: () => Promise.reject(new Error("quota exceeded")),
    });
    await expect(captureAndCropVisibleTab(2, AREA)).rejects.toMatchObject({
      code: "CAPTURE_FAILED",
      retryable: true,
    });
  });

  it("normalizes a fetch failure into CAPTURE_FAILED instead of leaking it", async () => {
    stubCaptureGlobals({
      fetchImpl: (() => Promise.reject(new TypeError("network error"))) as unknown as typeof fetch,
    });
    const error = await captureAndCropVisibleTab(2, AREA).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ExtensionError);
    expect((error as ExtensionError).code).toBe("CAPTURE_FAILED");
  });

  it("normalizes a createImageBitmap failure into CAPTURE_FAILED", async () => {
    stubCaptureGlobals({
      createImageBitmapImpl: () => Promise.reject(new Error("decode failed")),
    });
    const error = await captureAndCropVisibleTab(2, AREA).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ExtensionError);
    expect((error as ExtensionError).code).toBe("CAPTURE_FAILED");
  });

  it("throws CAPTURE_FAILED and closes the bitmap when the selection is out of bounds", async () => {
    const { close } = stubCaptureGlobals();
    await expect(captureAndCropVisibleTab(2, OUT_OF_BOUNDS)).rejects.toMatchObject({
      code: "CAPTURE_FAILED",
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("throws CAPTURE_FAILED and closes the bitmap when a 2d context cannot be created", async () => {
    const { close } = stubCaptureGlobals({ getContext: () => null });
    await expect(captureAndCropVisibleTab(2, AREA)).rejects.toMatchObject({
      code: "CAPTURE_FAILED",
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("normalizes a convertToBlob failure into CAPTURE_FAILED and closes the bitmap", async () => {
    const { close } = stubCaptureGlobals({
      convertToBlob: () => Promise.reject(new Error("encode failed")),
    });
    const error = await captureAndCropVisibleTab(2, AREA).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ExtensionError);
    expect((error as ExtensionError).code).toBe("CAPTURE_FAILED");
    expect(close).toHaveBeenCalledOnce();
  });

  it("normalizes an OffscreenCanvas constructor failure into CAPTURE_FAILED and closes the bitmap", async () => {
    const { close } = stubCaptureGlobals({
      offscreenCanvasImpl: class {
        constructor() {
          throw new Error("OffscreenCanvas unavailable");
        }
      },
    });
    const error = await captureAndCropVisibleTab(2, AREA).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ExtensionError);
    expect((error as ExtensionError).code).toBe("CAPTURE_FAILED");
    expect(close).toHaveBeenCalledOnce();
  });

  it("normalizes a drawImage failure into CAPTURE_FAILED and closes the bitmap", async () => {
    const { close } = stubCaptureGlobals({
      drawImage: () => {
        throw new Error("drawImage failed");
      },
    });
    const error = await captureAndCropVisibleTab(2, AREA).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ExtensionError);
    expect((error as ExtensionError).code).toBe("CAPTURE_FAILED");
    expect(close).toHaveBeenCalledOnce();
  });

  it("normalizes a Blob.arrayBuffer failure into CAPTURE_FAILED and closes the bitmap", async () => {
    const failingBlob = {
      type: "image/png",
      arrayBuffer: () => Promise.reject(new Error("arrayBuffer failed")),
    } as unknown as Blob;
    const { close } = stubCaptureGlobals({
      convertToBlob: () => Promise.resolve(failingBlob),
    });
    const error = await captureAndCropVisibleTab(2, AREA).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ExtensionError);
    expect((error as ExtensionError).code).toBe("CAPTURE_FAILED");
    expect(close).toHaveBeenCalledOnce();
  });
});
