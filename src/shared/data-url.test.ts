import {
  assertScreenshotDataUrl,
  assertTotalScreenshotSize,
  dataUrlToBlob,
  MAX_TOTAL_SCREENSHOT_BYTES,
} from "./data-url";

describe("screenshot Data URLs", () => {
  it("accepts only PNG base64 URLs", () => {
    expect(() => assertScreenshotDataUrl("data:image/png;base64,cG5n")).not.toThrow();
    // キャプチャは常に PNG のため JPEG は入口で拒否する（永続化スキーマと一致）。
    expect(() => assertScreenshotDataUrl("data:image/jpeg;base64,anBlZw==")).toThrow();
  });

  it("rejects unsupported, malformed, or badly padded URLs", () => {
    expect(() => assertScreenshotDataUrl("data:image/svg+xml;base64,PHN2Zz4=")).toThrow();
    expect(() => assertScreenshotDataUrl("https://example.com/image.png")).toThrow();
    // base64 本体長が 4 の倍数でない（decode 不能）を拒否する。
    expect(() => assertScreenshotDataUrl("data:image/png;base64,cG5")).toThrow();
    // '=' が本体途中にある不正 padding を拒否する。
    expect(() => assertScreenshotDataUrl("data:image/png;base64,c=5n")).toThrow();
  });

  it("converts a valid Data URL to a non-empty Blob", async () => {
    const blob = await dataUrlToBlob("data:image/png;base64,cG5n");
    expect(blob.type).toBe("image/png");
    expect(blob.size).toBe(3);
  });

  it("enforces a report-wide total screenshot size limit", () => {
    // 個々は妥当だが、合計が上限を超える 3 枚を拒否する。
    const bigBase64 = "A".repeat(Math.ceil((MAX_TOTAL_SCREENSHOT_BYTES / 3) * (4 / 3) / 4) * 4);
    const big = `data:image/png;base64,${bigBase64}`;
    expect(() => assertTotalScreenshotSize([big, big, big])).toThrow();
    // 1 枚の小さな dataURL は許可。
    expect(() => assertTotalScreenshotSize(["data:image/png;base64,cG5n"])).not.toThrow();
  });
});
