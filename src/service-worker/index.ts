import { GITHUB_CLIENT_ID, GITHUB_OAUTH_SCOPE, RETRY_RECORD_TTL_MS } from "../config";
import { GithubApi, parseRepository } from "../github/github-api";
import { pollDeviceFlow, startDeviceFlow } from "../github/device-flow";
import { assertSourceTabIsActive, captureAndCropVisibleTab } from "../platform/capture";
import {
  createRetryOperationStore,
  revisionOf,
  type RetryOperation,
  type RevisionedRetryOperation,
} from "../platform/retry-store";
import {
  formatRepositoryTarget,
  getSettings,
  resolveRepositoryForOrigin,
  restrictStorageToTrustedContexts,
} from "../platform/settings";
import { clearGitHubToken, getGitHubToken, setGitHubToken } from "../platform/token";
import { startSelectionInTab } from "../platform/tabs";
import {
  assertScreenshotDataUrl,
  assertTotalScreenshotSize,
  dataUrlToBlob,
  MAX_SCREENSHOTS,
} from "../shared/data-url";
import type {
  CaptureSuccess,
  DiscardReportSuccess,
  ExtensionRequest,
  GithubAuthPollResponse,
  GithubAuthStartResponse,
  GithubAuthStatusResponse,
  PageSettingsResponse,
  RepositoryValidationResponse,
  ReportSuccess,
  RetryReportRequest,
  SubmitReportRequest,
} from "../shared/contracts";
import { ExtensionError } from "../shared/errors";
import { sanitizePageUrl } from "../shared/privacy";
import {
  createRuntimeMessageListener,
  dispatchExtensionRequest,
  isExtensionPageSender,
  requireSourceMetadata,
  type ExtensionRequestHandlers,
} from "./message-routing";
import { processRetryOperation } from "./report-flow";
import { normalizeReportForm, updateRetryOperationForm } from "./retry-form";
import {
  cleanupStoredRetryOperations,
  discardRetryOperation,
} from "./retry-lifecycle";

const retryStore = createRetryOperationStore();
let initializationPromise: Promise<void> | null = null;

const CLEANUP_ALARM_NAME = "web-feedback-cleanup";
const CLEANUP_ALARM_PERIOD_MINUTES = 5;

async function requireToken(): Promise<string> {
  const token = await getGitHubToken();
  if (!token) {
    throw new ExtensionError(
      "GITHUB_NOT_AUTHENTICATED",
      "GitHubへ接続していません。設定画面から認証してください。",
    );
  }
  return token;
}

async function handleCapture(
  request: Extract<ExtensionRequest, { type: "CAPTURE_REQUEST" }>,
  sender: chrome.runtime.MessageSender,
): Promise<CaptureSuccess> {
  if (
    request.area.viewport.width !== request.page.viewport.width ||
    request.area.viewport.height !== request.page.viewport.height
  ) {
    throw new ExtensionError("CAPTURE_FAILED", "キャプチャ時の表示領域が一致しません。");
  }
  const source = await assertSourceTabIsActive(sender, request.page.origin);
  const dataUrl = await captureAndCropVisibleTab(source.windowId, request.area);
  return { ok: true, dataUrl };
}

async function createInitialOperation(
  request: SubmitReportRequest,
  sender: chrome.runtime.MessageSender,
): Promise<RetryOperation> {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(request.operationId)) {
    throw new ExtensionError("CAPTURE_FAILED", "報告処理IDが不正です。");
  }
  const dataUrls = request.screenshotDataUrls;
  if (dataUrls.length < 1 || dataUrls.length > MAX_SCREENSHOTS) {
    throw new ExtensionError(
      "CAPTURE_FAILED",
      `キャプチャは1〜${MAX_SCREENSHOTS}枚で送信してください。`,
    );
  }
  for (const dataUrl of dataUrls) {
    assertScreenshotDataUrl(dataUrl);
  }
  // 報告単位の合計サイズ上限を、decode 前に長さベースで判定する。
  assertTotalScreenshotSize(dataUrls);
  const source = requireSourceMetadata(sender, request.page.origin);
  const settings = await getSettings();
  const configuredTarget = resolveRepositoryForOrigin(settings, request.page.origin);
  if (!configuredTarget) {
    throw new ExtensionError(
      "REPOSITORY_NOT_CONFIGURED",
      "このドメインの送信先リポジトリが未設定です。",
    );
  }
  const form = normalizeReportForm(request.form, configuredTarget);

  // 逐次 decode（全枚数を同時に持たない）。
  const screenshots: Blob[] = [];
  for (const dataUrl of dataUrls) {
    screenshots.push(await dataUrlToBlob(dataUrl));
  }
  const now = Date.now();
  return {
    operationId: request.operationId,
    phase: "CREATING_ISSUE",
    screenshots,
    source,
    repo: configuredTarget,
    form,
    submittedForm: form,
    page: {
      ...request.page,
      url: sanitizePageUrl(request.page.url),
      title: request.page.title.replace(/[\r\n]+/gu, " ").slice(0, 300),
    },
    captureMode: request.area.mode,
    configuredLabel: settings.labelMapping[request.form.kind],
    createdAt: now,
    updatedAt: now,
    expiresAt: now + RETRY_RECORD_TTL_MS,
  };
}

async function updateOperationForm(
  operation: RevisionedRetryOperation,
  form: RetryReportRequest["form"],
): Promise<RetryOperation> {
  const normalized = normalizeReportForm(form, operation.repo);
  const configuredLabel = operation.phase === "CREATING_ISSUE"
    ? (await getSettings()).labelMapping[normalized.kind]
    : operation.configuredLabel;
  const now = Date.now();
  const updated = updateRetryOperationForm({
    operation,
    form: normalized,
    configuredLabel,
    now,
  });
  if (updated === operation) return operation;
  // フォーム変更を CAS で書き込む。get 後・put 前にクリーンアップが割り込んで
  // 版数を進めていたら committed:false になり、競合として中断する。成功時は
  // 新版数を付与して返し、processRetryOperation の lease CAS に引き継ぐ。
  const outcome = await retryStore.putIfRevision(updated, revisionOf(operation));
  if (!outcome.committed) {
    throw new ExtensionError(
      "RETRY_RECORD_CONFLICT",
      "報告処理が別の操作と競合しました。時間をおいて再試行してください。",
      { retryable: true },
    );
  }
  return { ...updated, revision: outcome.revision } as RevisionedRetryOperation;
}

async function handleSubmit(
  request: SubmitReportRequest,
  sender: chrome.runtime.MessageSender,
): Promise<ReportSuccess> {
  const existing = await retryStore.get(request.operationId);
  let operation: RetryOperation;
  if (existing) {
    const source = requireSourceMetadata(sender, existing.page.origin);
    if (source.tabId !== existing.source.tabId) {
      throw new ExtensionError("RETRY_RECORD_NOT_FOUND", "別のタブからは再試行できません。");
    }
    operation = await updateOperationForm(existing, request.form);
  } else {
    const initial = await createInitialOperation(request, sender);
    // 無条件 put ではなく create-only。既存キーがあれば競合として扱い、
    // 既存レコードの取り違え上書きを防ぐ。
    const created = await retryStore.createIfAbsent(initial);
    if (!created.committed) {
      throw new ExtensionError(
        "RETRY_RECORD_CONFLICT",
        "同じ報告処理が既に進行中です。時間をおいて再試行してください。",
        { retryable: true },
      );
    }
    // 作成でストア上の版数が created.revision になったので、処理へ渡す
    // operation にも同じ版数を載せる（processRetryOperation の lease CAS が
    // ストアの版数と一致するようにする）。
    operation = { ...initial, revision: created.revision } as RevisionedRetryOperation;
  }
  return processRetryOperation({ operation, store: retryStore, token: await requireToken() });
}

async function handleRetry(
  request: RetryReportRequest,
  sender: chrome.runtime.MessageSender,
): Promise<ReportSuccess> {
  const stored = await retryStore.get(request.operationId);
  if (!stored) {
    throw new ExtensionError(
      "RETRY_RECORD_NOT_FOUND",
      "再試行データが見つかりません。スクリーンショットを選び直してください。",
    );
  }
  const source = requireSourceMetadata(sender, stored.page.origin);
  if (source.tabId !== stored.source.tabId) {
    throw new ExtensionError("RETRY_RECORD_NOT_FOUND", "別のタブからは再試行できません。");
  }
  const operation = await updateOperationForm(stored, request.form);
  return processRetryOperation({ operation, store: retryStore, token: await requireToken() });
}

async function handleDiscard(
  operationId: string,
  sender: chrome.runtime.MessageSender,
): Promise<DiscardReportSuccess> {
  const operation = await retryStore.get(operationId);
  if (!operation) return { ok: true };

  const source = requireSourceMetadata(sender, operation.page.origin);
  await discardRetryOperation({
    operation,
    sourceTabId: source.tabId,
    sourceOrigin: operation.page.origin,
    store: retryStore,
  });
  return { ok: true };
}

async function handlePageSettings(origin: string, sender: chrome.runtime.MessageSender): Promise<PageSettingsResponse> {
  requireSourceMetadata(sender, origin);
  const settings = await getSettings();
  const target = resolveRepositoryForOrigin(settings, origin);
  return {
    ok: true,
    repository: target ? formatRepositoryTarget(target) : null,
    labelMapping: settings.labelMapping,
  };
}

function requireExtensionPage(sender: chrome.runtime.MessageSender): void {
  if (!isExtensionPageSender(sender, chrome.runtime.id, chrome.runtime.getURL(""))) {
    throw new ExtensionError("CONFIGURATION_ERROR", "この操作は設定画面から実行してください。");
  }
}

async function handleAuthStart(sender: chrome.runtime.MessageSender): Promise<GithubAuthStartResponse> {
  requireExtensionPage(sender);
  const flow = await startDeviceFlow(GITHUB_CLIENT_ID, GITHUB_OAUTH_SCOPE);
  return {
    ok: true,
    deviceCode: flow.deviceCode,
    userCode: flow.userCode,
    verificationUri: flow.verificationUri,
    expiresIn: flow.expiresIn,
    interval: flow.interval,
  };
}

async function handleAuthPoll(
  deviceCode: string,
  interval: number,
  sender: chrome.runtime.MessageSender,
): Promise<GithubAuthPollResponse> {
  requireExtensionPage(sender);
  const result = await pollDeviceFlow(GITHUB_CLIENT_ID, deviceCode, interval);
  if (result.status === "pending") {
    return { ok: true, status: "pending", interval: result.interval };
  }
  await setGitHubToken(result.accessToken);
  try {
    const viewer = await new GithubApi(result.accessToken).getViewer();
    return { ok: true, status: "authenticated", login: viewer.login };
  } catch (error) {
    await clearGitHubToken();
    throw error;
  }
}

async function handleAuthStatus(sender: chrome.runtime.MessageSender): Promise<GithubAuthStatusResponse> {
  requireExtensionPage(sender);
  const token = await getGitHubToken();
  if (!token) return { ok: true, authenticated: false };
  try {
    const viewer = await new GithubApi(token).getViewer();
    return { ok: true, authenticated: true, login: viewer.login };
  } catch {
    await clearGitHubToken();
    return { ok: true, authenticated: false };
  }
}

async function handleRepositoryValidation(
  value: string,
  sender: chrome.runtime.MessageSender,
): Promise<RepositoryValidationResponse> {
  requireExtensionPage(sender);
  const token = await requireToken();
  const repository = parseRepository(value);
  const api = new GithubApi(token);
  const [details, labels] = await Promise.all([
    api.getRepository(repository),
    api.listLabels(repository),
  ]);
  return {
    ok: true,
    repository: details.fullName,
    hasIssues: details.hasIssues,
    canWrite: details.hasIssues && !details.archived,
    canApplyLabels: details.canApplyLabels,
    labels,
  };
}

const MESSAGE_HANDLERS: ExtensionRequestHandlers = {
  CAPTURE_REQUEST: handleCapture,
  SUBMIT_REPORT: handleSubmit,
  RETRY_REPORT: handleRetry,
  DISCARD_REPORT: (request, sender) => handleDiscard(request.operationId, sender),
  GET_PAGE_SETTINGS: (request, sender) => handlePageSettings(request.origin, sender),
  OPEN_OPTIONS: async () => {
    await chrome.runtime.openOptionsPage();
    return { ok: true };
  },
  GITHUB_AUTH_START: (_request, sender) => handleAuthStart(sender),
  GITHUB_AUTH_POLL: (request, sender) =>
    handleAuthPoll(request.deviceCode, request.interval, sender),
  GITHUB_AUTH_STATUS: (_request, sender) => handleAuthStatus(sender),
  GITHUB_LOGOUT: async (_request, sender) => {
    requireExtensionPage(sender);
    await clearGitHubToken();
    return { ok: true };
  },
  VALIDATE_REPOSITORY: (request, sender) =>
    handleRepositoryValidation(request.repository, sender),
};

async function routeMessage(
  request: ExtensionRequest,
  sender: chrome.runtime.MessageSender,
): Promise<unknown> {
  await ensureInitialized();
  return dispatchExtensionRequest(request, sender, MESSAGE_HANDLERS);
}

async function initialize(): Promise<void> {
  await restrictStorageToTrustedContexts();
  await cleanupStoredRetryOperations({ store: retryStore });
}

/**
 * MV3 の service worker は suspend されると in-flight な処理が破棄され、
 * 同一セッション内の wakeup では onStartup が発火しない。孤児化した一時
 * GitHubタブや期限切れの retry レコードを回収するため、周期アラームで
 * cleanupStoredRetryOperations を継続的にキックする。
 *
 * アラームが何らかの理由で失われても自己修復できるよう、存在を確認して
 * 無ければ作り直す。作成に失敗しても致命的ではないため警告に留める。
 */
async function ensureCleanupAlarm(): Promise<void> {
  try {
    const existing = await chrome.alarms.get(CLEANUP_ALARM_NAME);
    if (!existing) {
      await chrome.alarms.create(CLEANUP_ALARM_NAME, {
        periodInMinutes: CLEANUP_ALARM_PERIOD_MINUTES,
      });
    }
  } catch {
    console.warn("周期クリーンアップ用アラームを登録できませんでした。");
  }
}

function ensureInitialized(): Promise<void> {
  if (!initializationPromise) {
    initializationPromise = initialize().catch((error: unknown) => {
      initializationPromise = null;
      throw error;
    });
  }
  return initializationPromise;
}

// service worker が wakeup した時点（onInstalled/onStartup が発火しない同一
// セッション内の再起動を含む）でも周期アラームを確実に確保する。存在すれば
// 何もしないため冪等。
void ensureCleanupAlarm();

chrome.runtime.onInstalled.addListener(() => {
  void ensureCleanupAlarm();
  void ensureInitialized().then(() =>
    chrome.storage.local.set({ installedVersion: chrome.runtime.getManifest().version }),
  );
});
chrome.runtime.onStartup.addListener(() => {
  void ensureCleanupAlarm();
  initializationPromise = null;
  void ensureInitialized();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== CLEANUP_ALARM_NAME) return;
  void cleanupStoredRetryOperations({ store: retryStore }).catch(() => {
    console.warn("周期クリーンアップの実行に失敗しました。");
  });
});

chrome.action.onClicked.addListener((tab) => {
  void ensureInitialized().then(() => startSelectionInTab(tab)).catch(async (error: unknown) => {
    if (tab.id === undefined) return;
    const tabId = tab.id;
    const message = error instanceof ExtensionError ? error.message : "指摘モードを開始できませんでした。";
    await chrome.action.setBadgeText({ tabId, text: "!" });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: "#b42318" });
    await chrome.action.setTitle({ tabId, title: message });
    setTimeout(() => void chrome.action.setBadgeText({ tabId, text: "" }), 5_000);
  });
});

chrome.runtime.onMessage.addListener(
  createRuntimeMessageListener({
    runtimeId: chrome.runtime.id,
    routeMessage,
  }),
);
