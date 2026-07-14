import type { GithubAttachmentUploadMessage } from "../shared/contracts";
import { ExtensionError } from "../shared/errors";

type AttachmentAdapterResult =
  | {
      type: "GITHUB_ATTACHMENT_UPLOAD_RESULT";
      operationId: string;
      ok: true;
      attachmentUrl: string;
    }
  | {
      type: "GITHUB_ATTACHMENT_UPLOAD_RESULT";
      operationId: string;
      ok: false;
      error: { code: string; message: string };
    };

function isSupportedPageUrl(url: string | undefined): url is string {
  if (!url) return false;
  try {
    const protocol = new URL(url).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

export async function startSelectionInTab(tab: chrome.tabs.Tab): Promise<void> {
  if (tab.id === undefined || !isSupportedPageUrl(tab.url)) {
    throw new ExtensionError(
      "UNSUPPORTED_PAGE",
      "このページでは指摘モードを開始できません。HTTPまたはHTTPSページでお試しください。",
    );
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"],
    });
    await chrome.tabs.sendMessage(tab.id, { type: "BEGIN_SELECTION" });
  } catch (error) {
    throw new ExtensionError(
      "UNSUPPORTED_PAGE",
      "このページへ指摘UIを表示できません。ブラウザの制限ページでは利用できません。",
      { cause: error },
    );
  }
}

async function waitForTabComplete(tabId: number, timeoutMs: number): Promise<chrome.tabs.Tab> {
  const initial = await chrome.tabs.get(tabId).catch(() => null);
  if (!initial) {
    throw new ExtensionError("GITHUB_TAB_CLOSED", "GitHubタブが閉じられました。", {
      retryable: true,
    });
  }
  if (initial.status === "complete") {
    return initial;
  }

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      clearTimeout(timer);
    };
    const onUpdated = (
      updatedTabId: number,
      change: chrome.tabs.OnUpdatedInfo,
      tab: chrome.tabs.Tab,
    ) => {
      if (updatedTabId === tabId && change.status === "complete") {
        cleanup();
        resolve(tab);
      }
    };
    const onRemoved = (removedTabId: number) => {
      if (removedTabId === tabId) {
        cleanup();
        reject(
          new ExtensionError("GITHUB_TAB_CLOSED", "GitHubタブが閉じられました。", {
            retryable: true,
          }),
        );
      }
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(
        new ExtensionError("GITHUB_ATTACHMENT_TIMEOUT", "GitHubページの読み込みがタイムアウトしました。", {
          retryable: true,
        }),
      );
    }, timeoutMs);

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
  });
}

export type UploadScreenshotDependencies = Readonly<{
  createTab: (properties: Parameters<typeof chrome.tabs.create>[0]) => Promise<chrome.tabs.Tab>;
  waitForComplete: (tabId: number, timeoutMs: number) => Promise<chrome.tabs.Tab>;
  executeAdapter: (tabId: number) => Promise<void>;
  sendToAdapter: (tabId: number, message: GithubAttachmentUploadMessage) => Promise<unknown>;
  closeTab: typeof closeExpectedIssueTab;
}>;

const DEFAULT_UPLOAD_DEPENDENCIES: UploadScreenshotDependencies = {
  createTab: (properties) => chrome.tabs.create(properties),
  waitForComplete: waitForTabComplete,
  executeAdapter: async (tabId) => {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["github-attachment.js"],
    });
  },
  sendToAdapter: (tabId, message) => chrome.tabs.sendMessage(tabId, message),
  closeTab: closeExpectedIssueTab,
};

export function isExpectedIssuePage(actualUrl: string | undefined, expectedUrl: string): boolean {
  if (!actualUrl) return false;
  try {
    const actual = new URL(actualUrl);
    const expected = new URL(expectedUrl);
    return (
      actual.origin === "https://github.com" &&
      actual.origin === expected.origin &&
      actual.pathname.replace(/\/$/u, "").toLowerCase() ===
        expected.pathname.replace(/\/$/u, "").toLowerCase()
    );
  } catch {
    return false;
  }
}

export async function closeExpectedIssueTab(input: {
  tabId: number;
  expectedUrl: string;
  getTab?: (tabId: number) => Promise<chrome.tabs.Tab | null>;
  removeTab?: (tabId: number) => Promise<void>;
}): Promise<boolean> {
  const getTab = input.getTab ?? ((tabId: number) => chrome.tabs.get(tabId).catch(() => null));
  const removeTab = input.removeTab ?? ((tabId: number) => chrome.tabs.remove(tabId));
  const tab = await getTab(input.tabId);
  if (!tab?.url || !isExpectedIssuePage(tab.url, input.expectedUrl)) return true;
  try {
    await removeTab(input.tabId);
    return true;
  } catch {
    return false;
  }
}

function isAttachmentAdapterResult(value: unknown, operationId: string): value is AttachmentAdapterResult {
  const hasValidEnvelope =
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    value.type === "GITHUB_ATTACHMENT_UPLOAD_RESULT" &&
    "operationId" in value &&
    value.operationId === operationId &&
    "ok" in value &&
    typeof value.ok === "boolean";
  if (!hasValidEnvelope) return false;

  if (value.ok) {
    return "attachmentUrl" in value && typeof value.attachmentUrl === "string";
  }
  return (
    "error" in value &&
    typeof value.error === "object" &&
    value.error !== null &&
    "code" in value.error &&
    typeof value.error.code === "string" &&
    "message" in value.error &&
    typeof value.error.message === "string"
  );
}

export type UploadScreenshotResult = Readonly<{
  attachmentUrl: string;
  /**
   * 添付は成功したがタブを閉じられなかった場合の孤児タブ ID。呼び出し側が
   * TAB_CLEANUP レコードを確実に永続化する責務を負う（ここでは握り潰さない）。
   */
  orphanTabId?: number;
}>;

export async function uploadScreenshotInInactiveTab(
  input: {
    issueUrl: string;
    sourceWindowId: number;
    operationId: string;
    expectedLogin: string;
    dataUrl: string;
    timeoutMs: number;
    onTabCreated?: (tabId: number) => Promise<void>;
    /**
     * adapter が添付 URL を返した直後・タブを閉じる前に呼ばれるチェックポイント。
     * 呼び出し側はここで「UPDATING_ISSUE + attachment.url + tempTabId」を永続化
     * することで、以降の close 失敗や SW 停止でも URL を失わない。tabId は閉じる
     * 前の一時タブ ID。
     */
    onAttachmentUrl?: (attachmentUrl: string, tabId: number) => Promise<void>;
  },
  dependencies: UploadScreenshotDependencies = DEFAULT_UPLOAD_DEPENDENCIES,
): Promise<UploadScreenshotResult> {
  let createdTabId: number | null = null;
  let attachmentUrl: string | null = null;
  let uploadError: ExtensionError | null = null;
  // URL は取得できたが checkpoint 永続化に失敗した場合の印。この場合はタブを
  // 閉じない（「checkpoint 失敗→close→次回同一画像を再アップロード」の連鎖を
  // 断つ）。開いたままの composer から次回 URL を回収できる余地を残す。
  let checkpointFailed = false;
  try {
    const createdTab = await dependencies.createTab({
      active: false,
      windowId: input.sourceWindowId,
      url: input.issueUrl,
    });
    if (createdTab.id === undefined) {
      throw new ExtensionError("GITHUB_ATTACHMENT_FAILED", "GitHubタブを作成できませんでした。", {
        retryable: true,
        issueUrl: input.issueUrl,
      });
    }
    createdTabId = createdTab.id;
    await input.onTabCreated?.(createdTab.id);
    const loadedTab = await dependencies.waitForComplete(createdTab.id, input.timeoutMs);
    if (!isExpectedIssuePage(loadedTab.url, input.issueUrl)) {
      throw new ExtensionError(
        "GITHUB_ATTACHMENT_INVALID_PAGE",
        "GitHub Issueページを開けませんでした。ログイン状態を確認してください。",
        { retryable: true, issueUrl: input.issueUrl },
      );
    }

    await dependencies.executeAdapter(createdTab.id);
    const message: GithubAttachmentUploadMessage = {
      type: "GITHUB_ATTACHMENT_UPLOAD",
      operationId: input.operationId,
      expectedLogin: input.expectedLogin,
      dataUrl: input.dataUrl,
      fileName: `web-feedback-${input.operationId}.png`,
      timeoutMs: input.timeoutMs,
    };
    const result = await dependencies.sendToAdapter(createdTab.id, message);
    if (!isAttachmentAdapterResult(result, input.operationId)) {
      throw new ExtensionError(
        "GITHUB_ATTACHMENT_FAILED",
        "GitHub画像添付から有効な応答がありませんでした。",
        { retryable: true, issueUrl: input.issueUrl },
      );
    }
    if (!result.ok) {
      const knownCode = result.error.code;
      const code =
        knownCode === "GITHUB_ATTACHMENT_UI_NOT_FOUND" ||
        knownCode === "GITHUB_ATTACHMENT_URL_NOT_FOUND" ||
        knownCode === "GITHUB_ATTACHMENT_TIMEOUT" ||
        knownCode === "GITHUB_ATTACHMENT_INVALID_PAGE" ||
        knownCode === "GITHUB_ATTACHMENT_INVALID_REQUEST" ||
        knownCode === "GITHUB_ACCOUNT_MISMATCH"
          ? knownCode
          : "GITHUB_ATTACHMENT_FAILED";
      throw new ExtensionError(code, result.error.message, {
        retryable: true,
        issueUrl: input.issueUrl,
      });
    }
    attachmentUrl = result.attachmentUrl;
    // タブを閉じる前に URL 確定チェックポイントを永続化する。これが失敗したら
    // URL は永続化できていないため、タブを閉じずに retryable 中断する（下の
    // checkpointFailed 分岐で close をスキップ）。開いたままにすることで、次回の
    // 再試行が同じ composer から URL を回収でき、同一画像の再アップロードを避ける。
    try {
      await input.onAttachmentUrl?.(result.attachmentUrl, createdTabId);
    } catch (checkpointError) {
      checkpointFailed = true;
      throw checkpointError;
    }
  } catch (error) {
    uploadError =
      error instanceof ExtensionError
        ? error
        : new ExtensionError(
            "GITHUB_ATTACHMENT_FAILED",
            "GitHubへ画像を添付できませんでした。",
            {
              retryable: true,
              issueUrl: input.issueUrl,
              cause: error,
            },
          );
  }

  // checkpoint 失敗時はタブを閉じない。URL 未永続化のまま close すると次回
  // 再アップロードになるため、composer を残して回収の余地を確保する。この
  // タブは孤児として周期クリーンアップが後で回収する。
  if (checkpointFailed) {
    if (uploadError) throw uploadError;
    throw new ExtensionError(
      "GITHUB_ATTACHMENT_FAILED",
      "添付結果の保存に失敗しました。タブは開いたまま残し、再試行します。",
      { retryable: true, issueUrl: input.issueUrl },
    );
  }

  let orphanTabId: number | undefined;
  if (createdTabId !== null) {
    const closed = await dependencies
      .closeTab({
        tabId: createdTabId,
        expectedUrl: input.issueUrl,
      })
      .catch(() => false);
    if (!closed && (uploadError !== null || attachmentUrl === null)) {
      // 添付URLをまだ取得できていない場合のみ、タブを閉じられないことを
      // 失敗として扱う。孤児タブを残したまま前進すると再アップロードで
      // 重複添付が起きうるため、この経路では中断して再試行に委ねる。
      throw new ExtensionError(
        "GITHUB_ATTACHMENT_FAILED",
        "一時GitHubタブを閉じられませんでした。タブを閉じて再試行してください。",
        { retryable: true, issueUrl: input.issueUrl },
      );
    }
    // 添付URL取得後のクローズ失敗は握り潰さず警告に降格する。孤児タブは
    // 呼び出し側が TAB_CLEANUP レコードとして確実に永続化し、service worker の
    // 周期クリーンアップ（chrome.alarms）で回収させる。ここでは孤児タブ ID を
    // 返して呼び出し側の永続化に委ねる（永続化失敗を握り潰さないため）。
    if (!closed) {
      console.warn("一時GitHubタブを閉じられませんでした。周期クリーンアップで回収します。");
      orphanTabId = createdTabId;
    }
  }

  if (uploadError) throw uploadError;
  if (attachmentUrl === null) {
    throw new ExtensionError(
      "GITHUB_ATTACHMENT_FAILED",
      "GitHub画像添付から有効な応答がありませんでした。",
      { retryable: true, issueUrl: input.issueUrl },
    );
  }
  return orphanTabId === undefined ? { attachmentUrl } : { attachmentUrl, orphanTabId };
}
