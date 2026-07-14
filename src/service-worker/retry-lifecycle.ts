import type {
  PendingTabCleanup,
  RetryOperation,
  RetryOperationStore,
  RevisionedRetryOperation,
} from "../platform/retry-store";
import { revisionOf } from "../platform/retry-store";
import { closeExpectedIssueTab } from "../platform/tabs";
import { ExtensionError } from "../shared/errors";
import { RETRY_STALE_AFTER_MS } from "../config";

/**
 * cleanup 実行の single-flight ガード。alarm と startup が同時に発火しても
 * 同一の走査を並行実行して、片方が復元した operation をもう片方が消す、という
 * 競合を避ける。実行中の Promise を共有し、完了後に解放する。
 */
let inFlightCleanup: Promise<void> | null = null;

function generateClaimId(): string {
  return `claim:${crypto.randomUUID()}`;
}

type TabAccess = Readonly<{
  getTab: (tabId: number) => Promise<chrome.tabs.Tab | null>;
  removeTab: (tabId: number) => Promise<void>;
}>;

const DEFAULT_TAB_ACCESS: TabAccess = {
  getTab: (tabId) => chrome.tabs.get(tabId).catch(() => null),
  removeTab: (tabId) => chrome.tabs.remove(tabId),
};

export function withoutTemporaryTab(operation: RetryOperation): RetryOperation {
  if (operation.tempTabId === undefined) return operation;
  const { tempTabId: _temporaryTabId, ...operationWithoutTab } = operation;
  void _temporaryTabId;
  return operationWithoutTab as RetryOperation;
}

export async function closeOwnedTemporaryTab(
  operation: RetryOperation,
  tabAccess: TabAccess = DEFAULT_TAB_ACCESS,
): Promise<boolean> {
  if (operation.tempTabId === undefined || operation.phase === "CREATING_ISSUE") {
    return true;
  }

  return closeExpectedIssueTab({
    tabId: operation.tempTabId,
    expectedUrl: operation.issue.url,
    getTab: tabAccess.getTab,
    removeTab: tabAccess.removeTab,
  });
}

export function cleanupStoredRetryOperations(input: {
  store: RetryOperationStore;
  now?: number;
  staleAfterMs?: number;
  tabAccess?: TabAccess;
}): Promise<void> {
  // single-flight: alarm と startup が同時に発火しても走査を直列化し、片方が
  // 復元した operation をもう片方が削除する競合を防ぐ。直前の実行（成否問わず）
  // の完了を待ってから今回の走査を開始し、最後の実行が終わったらスロットを解放
  // する（チェーンを無限に伸ばさない）。
  const previous = inFlightCleanup ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(() => runCleanupOnce(input));
  const slot = run.catch(() => undefined).then(() => {
    if (inFlightCleanup === slot) inFlightCleanup = null;
  });
  inFlightCleanup = slot;
  return run;
}

async function runCleanupOnce(input: {
  store: RetryOperationStore;
  now?: number;
  staleAfterMs?: number;
  tabAccess?: TabAccess;
}): Promise<void> {
  const now = input.now ?? Date.now();
  const staleAfterMs = input.staleAfterMs ?? RETRY_STALE_AFTER_MS;

  // 1) 既存の claim / 孤児タブ cleanup を先に後始末する。SW 停止をまたいで
  //    残った claim も、保持した元 operation から無傷で復元・完了できる。
  const pendingTabCleanups = await input.store.listTabCleanups();
  for (const cleanup of pendingTabCleanups) {
    await finalizePendingCleanup({ cleanup, store: input.store, now, tabAccess: input.tabAccess });
  }

  // 2) 期限切れ・stale な operation を claim して回収する。claim は「タブを
  //    閉じる前に」原子的に取得し、閉じた後の後始末は上と同じ finalize 経路に
  //    委ねる（この run 内で新規 claim → 即 finalize）。
  const operations = await input.store.listAll();
  for (const operation of operations) {
    const isExpired = operation.expiresAt <= now;
    // lease/heartbeat を握って実行中の operation は updatedAt が新しく保たれる
    // ため stale 判定に入らない。期限切れ、または更新が stale しきい値を超えて
    // 止まっているものだけを孤児として扱う。
    const isStale = operation.updatedAt + staleAfterMs <= now;
    if (!isExpired && !isStale) continue;
    await claimAndFinalizeOperation({
      operation,
      store: input.store,
      now,
      restoreOnRelease: !isExpired,
      tabAccess: input.tabAccess,
    });
  }

  await input.store.cleanupExpired(now);
}

/**
 * claim 済み cleanup レコード（またはこの run で作った claim）1件を後始末する。
 * - タブがあれば閉じる（所有権は claim 取得済みなので安全）。
 * - claimId 付きで restore/complete を条件付き実行する。別実行が既に触っていた
 *   ら finalize は no-op になる（取り違え防止）。
 * - operation を保持していない孤児タブ cleanup は、閉じられたら削除する。
 */
async function finalizePendingCleanup(input: {
  cleanup: PendingTabCleanup;
  store: RetryOperationStore;
  now: number;
  tabAccess?: TabAccess;
}): Promise<void> {
  const { cleanup, store, now } = input;
  const canReleaseTab = await closeExpectedIssueTab({
    tabId: cleanup.tempTabId,
    expectedUrl: cleanup.issueUrl,
    ...(input.tabAccess
      ? { getTab: input.tabAccess.getTab, removeTab: input.tabAccess.removeTab }
      : {}),
  });
  if (!canReleaseTab) return;

  // claimId 無し = 復元不要の孤児タブ cleanup。閉じられたので削除するだけ。
  if (cleanup.claimId === undefined) {
    await store.delete(cleanup.operationId);
    return;
  }

  // claimId 付き = operation を保持する claim。保持 operation が期限切れなら
  // complete（削除）、未期限切れなら restore（元 operation を復元）。
  const shouldRestore =
    cleanup.operation !== undefined && cleanup.operation.expiresAt > now;
  await store.finalizeClaim({
    operationId: cleanup.operationId,
    claimId: cleanup.claimId,
    action: shouldRestore ? "restore" : "complete",
  });
}

/**
 * 期限切れ / stale な operation を claim してから finalize する。
 * - temp タブが無い（または CREATING_ISSUE）: 版数条件で単純に条件付き削除。
 * - temp タブ有り: 「閉じる前に」claimId・元 operation 付き cleanup へ原子的
 *   差し替え。claim 失敗（report が版数を進めた等）なら触らない。claim 成功後は
 *   finalizePendingCleanup と同じ経路で閉じて restore/complete する。
 *
 * restoreOnRelease=true（stale・未期限切れ）のとき、復元対象は「tempTabId を
 * 落とした operation」。claim レコードには復元用にこの縮約 operation を積み、
 * 閉じるべき実タブ情報は tempTabId/issueUrl に持たせる。
 */
async function claimAndFinalizeOperation(input: {
  operation: RevisionedRetryOperation;
  store: RetryOperationStore;
  now: number;
  restoreOnRelease: boolean;
  tabAccess?: TabAccess;
}): Promise<void> {
  const { operation, store, now, restoreOnRelease } = input;
  const expectedRevision = revisionOf(operation);
  const hasClosableTab =
    operation.tempTabId !== undefined && operation.phase !== "CREATING_ISSUE";

  if (!hasClosableTab) {
    // 閉じるタブが無い。期限切れなら条件付き削除。未期限切れの stale は放置。
    if (!restoreOnRelease) {
      await store.deleteIfRevision(operation.operationId, expectedRevision);
    }
    return;
  }

  const tempTabId = operation.tempTabId as number;
  const issueUrl = operation.issue.url;
  const claimId = generateClaimId();
  const cleanup: PendingTabCleanup = {
    recordType: "TAB_CLEANUP",
    operationId: operation.operationId,
    tempTabId,
    issueUrl,
    createdAt: operation.createdAt,
    updatedAt: now,
    claimId,
    // 復元対象。stale は tempTabId を落とした形、期限切れは復元しないので省略。
    ...(restoreOnRelease ? { operation: withoutTemporaryTab(operation) } : {}),
  };
  const claimed = await store.claimTabCleanup({
    operationId: operation.operationId,
    expectedRevision,
    cleanup,
  });
  if (!claimed) return;

  await finalizePendingCleanup({ cleanup, store, now, tabAccess: input.tabAccess });
}

export async function discardRetryOperation(input: {
  operation: RetryOperation;
  sourceTabId: number;
  sourceOrigin: string;
  store: RetryOperationStore;
  tabAccess?: TabAccess;
}): Promise<void> {
  if (
    input.sourceTabId !== input.operation.source.tabId ||
    input.sourceOrigin !== input.operation.page.origin
  ) {
    throw new ExtensionError("RETRY_RECORD_NOT_FOUND", "別のページからは破棄できません。");
  }
  const canReleaseTab = await closeOwnedTemporaryTab(input.operation, input.tabAccess);
  if (!canReleaseTab) {
    throw new ExtensionError(
      "GITHUB_ATTACHMENT_FAILED",
      "一時GitHubタブを閉じられなかったため、保存データを破棄できませんでした。タブを閉じて再試行してください。",
      {
        retryable: true,
        issueUrl:
          input.operation.phase === "CREATING_ISSUE" ? undefined : input.operation.issue.url,
      },
    );
  }
  await input.store.delete(input.operation.operationId);
}
