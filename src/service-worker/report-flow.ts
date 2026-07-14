import {
  createOperationIdMarker,
  generateIssueBody,
  replaceScreenshotUrls,
  resolveIssueLabels,
  type IssueType,
} from "../domain";
import { ATTACHMENT_TIMEOUT_MS, RETRY_RECORD_TTL_MS } from "../config";
import { GithubApi, parseRepository } from "../github/github-api";
import { blobToDataUrlInWorker } from "../platform/capture";
import type {
  AttachmentReference,
  PendingTabCleanup,
  RetryOperation,
  RetryOperationStore,
} from "../platform/retry-store";
import { revisionOf } from "../platform/retry-store";
import type { RepositoryTarget } from "../platform/settings";
import { uploadScreenshotInInactiveTab } from "../platform/tabs";
import type { ReportSuccess } from "../shared/contracts";
import { ExtensionError } from "../shared/errors";
import { closeOwnedTemporaryTab, withoutTemporaryTab } from "./retry-lifecycle";
import { areReportFormsEqual } from "./retry-form";

type ReportGithubApi = Pick<
  GithubApi,
  | "getViewer"
  | "findIssueByOperationMarker"
  | "getIssue"
  | "listLabels"
  | "createIssue"
  | "updateIssue"
  | "updateIssueBody"
>;

type ReportFlowDependencies = {
  api?: ReportGithubApi;
  blobToDataUrl?: typeof blobToDataUrlInWorker;
  uploadScreenshot?: typeof uploadScreenshotInInactiveTab;
  getTab?: (tabId: number) => Promise<chrome.tabs.Tab | null>;
  removeTab?: (tabId: number) => Promise<void>;
  now?: () => number;
};

function nowAndExpiry(now = Date.now()): { updatedAt: number; expiresAt: number } {
  return { updatedAt: now, expiresAt: now + RETRY_RECORD_TTL_MS };
}

function commonFields(operation: RetryOperation) {
  return {
    operationId: operation.operationId,
    screenshots: operation.screenshots,
    source: operation.source,
    repo: operation.repo,
    form: operation.form,
    page: operation.page,
    captureMode: operation.captureMode,
    configuredLabel: operation.configuredLabel,
    createdAt: operation.createdAt,
  };
}

function temporaryTabFields(operation: RetryOperation): { tempTabId?: number } {
  return operation.tempTabId === undefined ? {} : { tempTabId: operation.tempTabId };
}

export function createIssueBody(operation: RetryOperation): string {
  return generateIssueBody({
    description: operation.form.description,
    note: operation.form.notes,
    pageUrl: operation.page.url,
    pageTitle: operation.page.title.replace(/[\r\n]+/gu, " "),
    browser: operation.page.browser,
    viewport: operation.page.viewport,
    captureMode: operation.captureMode,
    operationId: operation.operationId,
    screenshotCount: operation.screenshots.length,
  });
}

export function createIssueTitle(operation: RetryOperation): string {
  return operation.form.title.replace(/[\r\n]+/gu, " ").slice(0, 120);
}

function repositoryRef(target: RepositoryTarget) {
  return parseRepository(`${target.owner}/${target.repo}`);
}

const ORPHAN_TAB_CLEANUP_PREFIX = "orphan-tab:";

/**
 * 孤児タブの TAB_CLEANUP レコードに使う一意キー。成功時の
 * store.delete(operationId) に巻き込まれないよう、元 operationId には依存せず
 * 毎回一意な UUID を採番する。元 ID を切り詰める旧方式では、長い ID 同士が
 * 切り詰め後に衝突して別 operation の孤児レコードを上書きしうるため廃止した。
 * operationId の検証（`[A-Za-z0-9][A-Za-z0-9._:-]{0,127}`）に収まる形にする。
 */
export function orphanTabCleanupId(): string {
  return `${ORPHAN_TAB_CLEANUP_PREFIX}${crypto.randomUUID()}`;
}

function withIssueUrl(error: unknown, issueUrl: string): ExtensionError {
  if (error instanceof ExtensionError) {
    return new ExtensionError(error.code, error.message, {
      retryable: error.retryable,
      issueUrl: error.issueUrl ?? issueUrl,
      cause: error,
    });
  }
  return new ExtensionError("UNKNOWN_ERROR", "報告処理を完了できませんでした。", {
    retryable: true,
    issueUrl,
    cause: error,
  });
}

export async function processRetryOperation(input: {
  operation: RetryOperation;
  store: RetryOperationStore;
  token: string;
  dependencies?: ReportFlowDependencies;
}): Promise<ReportSuccess> {
  const getTab =
    input.dependencies?.getTab ??
    ((tabId: number) => chrome.tabs.get(tabId).catch(() => null));
  const removeTab =
    input.dependencies?.removeTab ??
    ((tabId: number) => chrome.tabs.remove(tabId));
  const createTimestamps = () => nowAndExpiry(input.dependencies?.now?.() ?? Date.now());
  let current = input.operation;
  let currentRevision = revisionOf(input.operation);
  // レコードを版数条件付きで書き込み、成功したら版数を進める。周期クリーン
  // アップの claim（版数一致が条件）は、report がこの経路で版数を進めるたびに
  // 失敗するようになり、実行中 operation の巻き戻し・タブ close を防ぐ。競合で
  // 書けなかった場合は、cleanup 等が割り込んだと判断して再試行に委ねる。
  const persist = async (next: RetryOperation, issueUrl?: string): Promise<void> => {
    const outcome = await input.store.putIfRevision(next, currentRevision);
    if (!outcome.committed) {
      throw new ExtensionError(
        "RETRY_RECORD_CONFLICT",
        "報告処理が別の操作と競合しました。時間をおいて再試行してください。",
        { retryable: true, ...(issueUrl ? { issueUrl } : {}) },
      );
    }
    currentRevision = outcome.revision;
    current = next;
  };

  // processing lease を最初に CAS で取得する。updatedAt を進めることで、この
  // 処理が走っている間はクリーンアップがこの operation を stale とみなさず、
  // タブ操作・巻き戻しをしない。lease 取得に失敗する（版数不一致）まで、既存
  // 一時タブの close や GitHub API 呼び出しを一切行わない。ここで競合が判明した
  // ら、他実行/クリーンアップが介入したとみなして安全に中断する。
  const issueUrlForLease = current.phase === "CREATING_ISSUE" ? undefined : current.issue.url;
  await persist({ ...current, ...createTimestamps() }, issueUrlForLease);

  if (current.tempTabId !== undefined && current.phase !== "CREATING_ISSUE") {
    const canReleaseTab = await closeOwnedTemporaryTab(current, { getTab, removeTab });
    if (!canReleaseTab) {
      throw new ExtensionError(
        "GITHUB_ATTACHMENT_FAILED",
        "前回の一時GitHubタブを閉じられませんでした。タブを閉じて再試行してください。",
        { retryable: true, issueUrl: current.issue.url },
      );
    }
    await persist(withoutTemporaryTab(current), current.issue.url);
  }
  const api = input.dependencies?.api ?? new GithubApi(input.token);
  const convertBlob = input.dependencies?.blobToDataUrl ?? blobToDataUrlInWorker;
  const uploadScreenshot =
    input.dependencies?.uploadScreenshot ?? uploadScreenshotInInactiveTab;
  const viewer = await api.getViewer();
  const repository = repositoryRef(current.repo);
  const warnings: string[] = [];

  while (true) {
    switch (current.phase) {
      case "CREATING_ISSUE": {
        const body = createIssueBody(current);
        let labels: string[] = [];
        let issue = await api.findIssueByOperationMarker(
          repository,
          createOperationIdMarker(current.operationId),
          viewer.login,
        );

        if (issue) {
          if (!areReportFormsEqual(current.form, current.submittedForm)) {
            const matchesRequested =
              issue.title === createIssueTitle(current) && issue.body === createIssueBody(current);
            if (!matchesRequested) {
              throw new ExtensionError(
                "CONFIGURATION_ERROR",
                "作成済みIssueとの競合を避けるため、フォーム変更の自動反映を中止しました。Issueを確認してください。",
                { issueUrl: issue.htmlUrl },
              );
            }
          }
        } else {
          const existingLabels = await api.listLabels(repository);
          const resolution = resolveIssueLabels(
            current.form.kind as IssueType,
            { [current.form.kind]: current.configuredLabel },
            existingLabels,
          );
          labels = [...resolution.labels];
          if (resolution.warning) {
            warnings.push("対応するGitHubラベルがないため、ラベルなしで作成しました。");
          }
          await persist({
            ...current,
            submittedForm: current.form,
            ...createTimestamps(),
          });
          issue = await api.createIssue(repository, {
            title: createIssueTitle(current),
            body,
            labels,
          });
        }
        const actualLabels = new Set(issue.labels.map((label) => label.toLowerCase()));
        if (labels.some((label) => !actualLabels.has(label.toLowerCase()))) {
          warnings.push(
            "設定したGitHubラベルを付与できませんでした。ラベル名またはpush権限を確認してください。",
          );
        }

        await persist({
          ...commonFields(current),
          phase: "ATTACHING_IMAGE",
          issue: { number: issue.number, url: issue.htmlUrl },
          attachments: [],
          ...createTimestamps(),
        });
        break;
      }

      case "ATTACHING_IMAGE": {
        // issue はこの phase で不変。クロージャ内では current の型が広がるため、
        // 安定した issue 参照/URL/ID/進捗を取り出しておく。この iteration では
        // 「次の未添付 1 枚」だけを扱い、進捗を1件だけ進める。全枚数が揃うまで
        // ATTACHING_IMAGE に留まり、揃ったら UPDATING_ISSUE へ遷移する。
        const issue = current.issue;
        const issueUrl = issue.url;
        const operationId = current.operationId;
        const createdAt = current.createdAt;
        const uploadedSoFar = current.attachments;
        const nextIndex = uploadedSoFar.length;
        const nextScreenshot = current.screenshots[nextIndex];
        if (nextScreenshot === undefined) {
          throw new ExtensionError(
            "GITHUB_ATTACHMENT_FAILED",
            "添付対象のキャプチャが見つかりませんでした。",
            { retryable: false, issueUrl },
          );
        }

        // 添付 URL を取得できたか（=adapter が URL を返し onAttachmentUrl まで
        // 到達したか）を記録する。到達後は、たとえチェックポイント保存や後続の
        // close が失敗しても進捗を巻き戻さない。巻き戻すと取得済み URL を捨てて
        // 再アップロードになる（「checkpoint 失敗→close→巻き戻し」の三重苦）
        // ため、URL 取得後は巻き戻さず retryable 中断に一本化する。
        let attachmentUrlObtained = false;
        const attachmentsAfter = (url: string): AttachmentReference[] => [
          ...uploadedSoFar,
          { url },
        ];
        // この 1 枚を添付し終えた後の次 phase を組み立てる。全枚数揃えば
        // UPDATING_ISSUE、まだ残れば ATTACHING_IMAGE のまま進捗だけ進める。
        const advancedRecord = (
          attachments: readonly AttachmentReference[],
          extra: { tempTabId?: number } = {},
        ): RetryOperation => {
          const isComplete = attachments.length >= current.screenshots.length;
          return {
            ...commonFields(current),
            phase: isComplete ? "UPDATING_ISSUE" : "ATTACHING_IMAGE",
            issue,
            attachments,
            ...extra,
            ...createTimestamps(),
          };
        };

        let uploadResult: Awaited<ReturnType<typeof uploadScreenshot>>;
        try {
          const dataUrl = await convertBlob(nextScreenshot);
          uploadResult = await uploadScreenshot({
            issueUrl,
            sourceWindowId: current.source.windowId,
            operationId,
            expectedLogin: viewer.login,
            dataUrl,
            timeoutMs: ATTACHMENT_TIMEOUT_MS,
            onTabCreated: async (tabId) => {
              await persist(
                { ...current, tempTabId: tabId, ...createTimestamps() },
                issueUrl,
              );
            },
            // チェックポイント: adapter が URL を返した直後・close 前に、進捗
            // （この 1 枚を含む attachments）を tempTabId 付きで永続化する。以降の
            // close 失敗・SW 停止でも添付 URL を失わず、再試行は次の未添付分から
            // 再開できる。
            onAttachmentUrl: async (attachmentUrl, tabId) => {
              attachmentUrlObtained = true;
              await persist(
                advancedRecord(attachmentsAfter(attachmentUrl), { tempTabId: tabId }),
                issueUrl,
              );
            },
          });
        } catch (error) {
          if (!attachmentUrlObtained) {
            // URL 未取得の純粋な添付失敗のみ、進捗を保ったまま ATTACHING_IMAGE を
            // 維持して再試行に委ねる（重複添付は operation marker による冪等回復で
            // 防がれる）。
            await persist(
              {
                ...commonFields(current),
                phase: "ATTACHING_IMAGE",
                issue,
                attachments: uploadedSoFar,
                ...temporaryTabFields(current),
                ...createTimestamps(),
              },
              issueUrl,
            );
          }
          throw withIssueUrl(error, issueUrl);
        }

        // 添付は成功した。孤児タブがあれば、独立キーの TAB_CLEANUP を確実に
        // 永続化してから operation 側の tempTabId を落とす。
        if (uploadResult.orphanTabId !== undefined) {
          const orphanNow = input.dependencies?.now?.() ?? Date.now();
          const orphanCleanup: PendingTabCleanup = {
            recordType: "TAB_CLEANUP",
            operationId: orphanTabCleanupId(),
            tempTabId: uploadResult.orphanTabId,
            issueUrl,
            createdAt,
            updatedAt: orphanNow,
          };
          await input.store.putTabCleanup(orphanCleanup);
        }
        // 進捗を確実に前進させる（tempTabId 無し）。onAttachmentUrl が走っていれば
        // current は既に進捗済みだが、uploadResult.attachmentUrl から明示的に
        // 組み立て直すことで、コールバック有無に依存せず前進させ無限ループを防ぐ。
        await persist(advancedRecord(attachmentsAfter(uploadResult.attachmentUrl)), issueUrl);
        break;
      }

      case "UPDATING_ISSUE": {
        try {
          const issue = await api.getIssue(repository, current.issue.number);
          const operationMarker = createOperationIdMarker(current.operationId);
          if (!issue.body.includes(operationMarker)) {
            throw new Error("operation marker was not found in the current Issue body");
          }
          const configuredLabel = current.configuredLabel.trim().toLowerCase();
          const hasConfiguredLabel = issue.labels.some(
            (label) => label.trim().toLowerCase() === configuredLabel,
          );
          if (
            configuredLabel &&
            !hasConfiguredLabel &&
            !warnings.some((warning) => warning.includes("ラベル"))
          ) {
            warnings.push(
              "設定したGitHubラベルを付与できませんでした。ラベル名またはpush権限を確認してください。",
            );
          }
          const body = replaceScreenshotUrls(
            issue.body,
            current.attachments.map((attachment) => attachment.url),
          );
          await api.updateIssueBody(repository, current.issue.number, body);
        } catch (error) {
          throw new ExtensionError("ISSUE_UPDATE_FAILED", "画像は添付されましたが、Issue本文を更新できませんでした。", {
            retryable: true,
            issueUrl: current.issue.url,
            cause: error,
          });
        }
        await input.store.delete(current.operationId);
        return { ok: true, issueUrl: current.issue.url, warnings };
      }
    }
  }
}
