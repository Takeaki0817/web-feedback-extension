import { ExtensionError } from "./errors";

// キャプチャは常に PNG を生成するため、入口でも PNG に限定する（永続化スキーマ
// の image/png 要件と一致させ、想定外の形式を早期に弾く）。base64 本体は
// 「4 の倍数長・末尾のみ最大 2 個の '='」まで検証し、decode 不能を防ぐ。
const DATA_URL_PATTERN = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/;
export const MAX_SCREENSHOT_DATA_URL_BYTES = 32 * 1024 * 1024;
export const MAX_SCREENSHOT_BLOB_BYTES = 24 * 1024 * 1024;
/** 1報告あたりのキャプチャ上限枚数（プロトコル・ドメイン共通の単一ソース）。 */
export const MAX_SCREENSHOTS = 3;
/** 1報告あたりの合計キャプチャサイズ上限（単枚上限×3 ではなく報告単位で 24MB）。 */
export const MAX_TOTAL_SCREENSHOT_BYTES = MAX_SCREENSHOT_BLOB_BYTES;

/** base64 本体の長さから decode 後のバイト数を求める（padding を考慮）。 */
function base64ByteLength(base64: string): number {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return (base64.length * 3) / 4 - padding;
}

export function assertScreenshotDataUrl(dataUrl: string): void {
  const match = DATA_URL_PATTERN.exec(dataUrl);
  // 形式・PNG 限定・base64 の妥当性（4 の倍数長）をまとめて検証する。
  if (!match || match[1] === undefined || match[1].length % 4 !== 0) {
    throw new ExtensionError("CAPTURE_FAILED", "スクリーンショット形式が不正です。");
  }

  if (dataUrl.length > MAX_SCREENSHOT_DATA_URL_BYTES) {
    throw new ExtensionError(
      "SCREENSHOT_TOO_LARGE",
      "スクリーンショットが大きすぎます。範囲を小さくして再試行してください。",
    );
  }
}

/**
 * 複数キャプチャの合計サイズを報告単位で検証する（dataUrl 長ベース）。個々の
 * dataUrl 形式は呼び出し側で assertScreenshotDataUrl 済みの前提。
 */
export function assertTotalScreenshotSize(dataUrls: readonly string[]): void {
  let total = 0;
  for (const dataUrl of dataUrls) {
    const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
    total += base64ByteLength(base64);
  }
  if (total > MAX_TOTAL_SCREENSHOT_BYTES) {
    throw new ExtensionError(
      "SCREENSHOT_TOO_LARGE",
      "キャプチャの合計サイズが大きすぎます。枚数を減らすか範囲を小さくしてください。",
    );
  }
}

export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  assertScreenshotDataUrl(dataUrl);
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  if (blob.size === 0 || blob.size > MAX_SCREENSHOT_BLOB_BYTES) {
    throw new ExtensionError(
      "SCREENSHOT_TOO_LARGE",
      "スクリーンショットが大きすぎます。範囲を小さくして再試行してください。",
    );
  }
  return blob;
}
