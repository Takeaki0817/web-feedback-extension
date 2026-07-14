import { calculateImagePixelCrop, type CaptureArea } from "../domain";
import { assertScreenshotDataUrl } from "../shared/data-url";
import { ExtensionError } from "../shared/errors";

export async function blobToDataUrlInWorker(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let index = 0; index < bytes.length; index += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(index, index + chunkSize)));
  }
  return `data:${blob.type || "image/png"};base64,${btoa(chunks.join(""))}`;
}

export async function assertSourceTabIsActive(
  sender: chrome.runtime.MessageSender,
  expectedOrigin: string,
): Promise<{ tabId: number; windowId: number; documentId?: string; frameId: number }> {
  const tab = sender.tab;
  if (tab?.id === undefined || tab.windowId === undefined || sender.frameId !== 0) {
    throw new ExtensionError("CAPTURE_FAILED", "キャプチャ元タブを確認できませんでした。");
  }

  try {
    if (!sender.url || new URL(sender.url).origin !== expectedOrigin) {
      throw new Error("origin mismatch");
    }
  } catch {
    throw new ExtensionError("CAPTURE_FAILED", "キャプチャ元ページが変更されました。");
  }

  const [activeTab] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  if (activeTab?.id !== tab.id) {
    throw new ExtensionError(
      "SOURCE_TAB_INACTIVE",
      "撮影前に別のタブへ切り替わりました。元のタブを表示して再試行してください。",
      { retryable: true },
    );
  }

  return {
    tabId: tab.id,
    windowId: tab.windowId,
    ...(sender.documentId ? { documentId: sender.documentId } : {}),
    frameId: sender.frameId,
  };
}

export async function captureAndCropVisibleTab(
  windowId: number,
  area: CaptureArea,
): Promise<string> {
  let sourceDataUrl: string;
  try {
    sourceDataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
  } catch (error) {
    throw new ExtensionError("CAPTURE_FAILED", "表示中のタブを撮影できませんでした。", {
      retryable: true,
      cause: error,
    });
  }

  let bitmap: ImageBitmap;
  try {
    const sourceBlob = await (await fetch(sourceDataUrl)).blob();
    bitmap = await createImageBitmap(sourceBlob);
  } catch (error) {
    if (error instanceof ExtensionError) throw error;
    throw new ExtensionError("CAPTURE_FAILED", "撮影した画像を読み込めませんでした。", {
      cause: error,
    });
  }

  try {
    const crop = calculateImagePixelCrop(area, { width: bitmap.width, height: bitmap.height });
    if (!crop) {
      throw new ExtensionError("CAPTURE_FAILED", "選択範囲が表示領域の外にあります。");
    }

    const canvas = new OffscreenCanvas(crop.width, crop.height);
    const context = canvas.getContext("2d");
    if (!context) {
      throw new ExtensionError("CAPTURE_FAILED", "画像処理を開始できませんでした。");
    }
    context.drawImage(
      bitmap,
      crop.x,
      crop.y,
      crop.width,
      crop.height,
      0,
      0,
      crop.width,
      crop.height,
    );
    const croppedBlob = await canvas.convertToBlob({ type: "image/png" });
    const croppedDataUrl = await blobToDataUrlInWorker(croppedBlob);
    assertScreenshotDataUrl(croppedDataUrl);
    return croppedDataUrl;
  } catch (error) {
    // OffscreenCanvas / drawImage / convertToBlob / arrayBuffer は native 例外を
    // 投げうる。ExtensionError（範囲外・context 失敗・サイズ超過等）はそのまま
    // 保ち、それ以外は CAPTURE_FAILED に正規化して UNKNOWN_ERROR 漏れを防ぐ。
    if (error instanceof ExtensionError) throw error;
    throw new ExtensionError("CAPTURE_FAILED", "画像を処理できませんでした。", {
      cause: error,
    });
  } finally {
    bitmap.close();
  }
}
