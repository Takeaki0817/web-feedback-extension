import {
  RETRY_TARGETS,
  type IssueReference,
  type RetryTarget,
} from "../domain/report-operation";
import { MAX_SCREENSHOTS } from "../domain/issue";
import type {
  CaptureMode,
  PageContext,
  ReportFormInput,
} from "../shared/contracts";
import { isPageContext, isReportFormInput } from "../shared/validation";
import { MAX_SCREENSHOT_BLOB_BYTES } from "../shared/data-url";
import { isRepositoryTarget, type RepositoryTarget } from "./settings";

export const RETRY_DATABASE_NAME = "web-feedback-extension";
export const RETRY_DATABASE_VERSION = 1;
export const RETRY_STORE_NAME = "retry-operations";
export const RETRY_EXPIRES_AT_INDEX = "expiresAt";

export type SourceDocumentMetadata = Readonly<{
  tabId: number;
  windowId: number;
  documentId?: string;
  frameId?: number;
}>;

export type AttachmentReference = Readonly<{
  url: string;
}>;

type RetryOperationBase = Readonly<{
  operationId: string;
  /**
   * キャプチャ画像（1〜MAX_SCREENSHOTS 枚）。撮影順を保持する。旧レコードの
   * 単数 `screenshot` は読み取り時に 1 要素配列へ正規化する（後方互換）。
   */
  screenshots: readonly Blob[];
  source: SourceDocumentMetadata;
  repo: RepositoryTarget;
  form: ReportFormInput;
  page: PageContext;
  captureMode: CaptureMode;
  configuredLabel: string;
  tempTabId?: number;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  /**
   * レコード書き込みごとに単調増加する版数。cleanup と report 処理が同じ
   * レコードを競合して触るとき、読み取り時点の版数を条件にした条件付き
   * 更新・削除（putIfRevision / deleteIfRevision）で lost update を防ぐ。
   * 既存レコードや旧フィクスチャは undefined を 0 とみなす。
   */
  revision?: number;
}>;

export type CreatingIssueRetryOperation = RetryOperationBase &
  Readonly<{
    phase: "CREATING_ISSUE";
    submittedForm: ReportFormInput;
    issue?: never;
    attachments?: never;
  }>;

export type AttachingImageRetryOperation = RetryOperationBase &
  Readonly<{
    phase: "ATTACHING_IMAGE";
    submittedForm?: never;
    issue: IssueReference;
    /**
     * 添付済み URL の進捗リスト（0〜screenshots.length-1 枚）。全枚数の添付が
     * 完了したら UPDATING_ISSUE へ遷移する。再試行は length 枚目から再開する。
     */
    attachments: readonly AttachmentReference[];
  }>;

export type UpdatingIssueRetryOperation = RetryOperationBase &
  Readonly<{
    phase: "UPDATING_ISSUE";
    submittedForm?: never;
    issue: IssueReference;
    /** 全キャプチャ分の添付 URL（length === screenshots.length）。 */
    attachments: readonly AttachmentReference[];
  }>;

export type RetryOperation =
  | CreatingIssueRetryOperation
  | AttachingImageRetryOperation
  | UpdatingIssueRetryOperation;

export type PendingTabCleanup = Readonly<{
  recordType: "TAB_CLEANUP";
  operationId: string;
  tempTabId: number;
  issueUrl: string;
  createdAt: number;
  updatedAt: number;
  /**
   * claim を発行した cleanup 実行を一意に識別する ID。restore/complete/delete は
   * この claimId が一致するときだけ実行し、別実行や再入の取り違えを防ぐ。
   * report-flow が残す独立の孤児タブ cleanup（復元不要）では省略される。
   */
  claimId?: string;
  /**
   * claim 前の元 operation スナップショット。SW が停止しても、次回 cleanup が
   * これを使って元 operation を無傷で復元できる（最小レコードへの置換で元データ
   * を失わない）。孤児タブ cleanup では省略される。
   */
  operation?: RetryOperation;
}>;

export type RevisionedRetryOperation = RetryOperation & Readonly<{ revision: number }>;

/**
 * cleanup が「タブを閉じる前に」原子的に取得する所有権。既存レコードがあり、
 * かつ読み取った版数と一致するときだけ、単一トランザクション内でレコードを
 * claimId・元 operation 付きの TAB_CLEANUP レコードへ差し替える。成功したら
 * そのタブと元データは、この claimId を持つ実行が排他所有する。
 */
export type ClaimTabCleanupInput = Readonly<{
  operationId: string;
  expectedRevision: number;
  cleanup: PendingTabCleanup;
}>;

/** claim 済み cleanup レコードの後始末アクション。 */
export type FinalizeClaimAction = "complete" | "restore";

export type FinalizeClaimInput = Readonly<{
  operationId: string;
  claimId: string;
  action: FinalizeClaimAction;
}>;

export type RetryOperationStore = {
  put(operation: RetryOperation): Promise<void>;
  putTabCleanup(cleanup: PendingTabCleanup): Promise<void>;
  /**
   * まだ存在しないキーに限り作成する（add 相当）。既存キーがあれば作成せず
   * false を返す。初回作成専用で、既存レコードの無条件上書きを禁止する。
   */
  createIfAbsent(operation: RetryOperation): Promise<{ committed: boolean; revision: number }>;
  /**
   * 既存レコードがあり、その版数が期待版数と一致するときだけ書き込み、版数を
   * +1 する。レコードが欠損している場合は一致とみなさない（削除後の復活=ABA を
   * 防ぐ）。一致しなければ何も書かず committed: false を返す。
   */
  putIfRevision(
    operation: RetryOperation,
    expectedRevision: number,
  ): Promise<{ committed: boolean; revision: number }>;
  /**
   * 既存レコードがあり版数が一致するときだけ削除する。欠損は不一致扱い。
   */
  deleteIfRevision(operationId: string, expectedRevision: number): Promise<boolean>;
  /**
   * 既存レコードがあり版数が一致するときだけ、レコードを claimId・元 operation
   * 付き TAB_CLEANUP へ原子的に差し替える。成功すれば claim を取得したことになる。
   */
  claimTabCleanup(input: ClaimTabCleanupInput): Promise<boolean>;
  /**
   * claim 済み cleanup レコードを claimId 条件付きで後始末する。complete は
   * cleanup を削除、restore は保持していた元 operation を復元する。claimId が
   * 一致しない（別実行が触った・既に処理済み）場合は何もせず false。
   */
  finalizeClaim(input: FinalizeClaimInput): Promise<boolean>;
  get(operationId: string): Promise<RevisionedRetryOperation | null>;
  delete(operationId: string): Promise<void>;
  listAll(): Promise<RevisionedRetryOperation[]>;
  listTabCleanups(): Promise<PendingTabCleanup[]>;
  listExpired(now?: number): Promise<RetryOperation[]>;
  cleanupExpired(now?: number): Promise<number>;
  close(): Promise<void>;
};

export type RetryOperationStoreOptions = Readonly<{
  indexedDB?: IDBFactory;
  keyRange?: Pick<typeof IDBKeyRange, "upperBound">;
  databaseName?: string;
}>;

export function isRetryOperation(value: unknown): value is RetryOperation {
  if (!hasValidBaseFields(value) || !isRetryTarget(value.phase)) {
    return false;
  }

  const screenshotCount = value.screenshots.length;
  switch (value.phase) {
    case "CREATING_ISSUE":
      return (
        isReportFormInput(value.submittedForm) &&
        value.submittedForm.repository === `${value.repo.owner}/${value.repo.repo}` &&
        value.issue === undefined &&
        value.attachments === undefined
      );
    case "ATTACHING_IMAGE":
      // 進捗リスト: 0〜(全枚数-1)。全枚数に達したら UPDATING_ISSUE 側で表す。
      return (
        value.submittedForm === undefined &&
        isIssueReference(value.issue, value.repo) &&
        isAttachmentReferenceList(value.attachments) &&
        value.attachments.length < screenshotCount
      );
    case "UPDATING_ISSUE":
      // 全キャプチャ分の添付が揃っている。
      return (
        value.submittedForm === undefined &&
        isIssueReference(value.issue, value.repo) &&
        isAttachmentReferenceList(value.attachments) &&
        value.attachments.length === screenshotCount
      );
  }
}

export function assertRetryOperation(value: unknown): asserts value is RetryOperation {
  if (!isRetryOperation(value)) {
    throw new TypeError("Invalid retry operation");
  }
}

export function isPendingTabCleanup(value: unknown): value is PendingTabCleanup {
  return (
    isRecord(value) &&
    Object.keys(value).every((key) =>
      [
        "recordType",
        "operationId",
        "tempTabId",
        "issueUrl",
        "createdAt",
        "updatedAt",
        "claimId",
        "operation",
      ].includes(key),
    ) &&
    value.recordType === "TAB_CLEANUP" &&
    typeof value.operationId === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value.operationId) &&
    isNonNegativeInteger(value.tempTabId) &&
    isGithubIssueUrl(value.issueUrl) &&
    isTimestamp(value.createdAt) &&
    isTimestamp(value.updatedAt) &&
    value.createdAt <= value.updatedAt &&
    (value.claimId === undefined ||
      (typeof value.claimId === "string" && value.claimId.length > 0)) &&
    (value.operation === undefined || isRetryOperation(value.operation))
  );
}

export function assertPendingTabCleanup(value: unknown): asserts value is PendingTabCleanup {
  if (!isPendingTabCleanup(value)) {
    throw new TypeError("Invalid pending tab cleanup");
  }
}

export function selectExpiredRetryOperations(
  operations: readonly RetryOperation[],
  now: number,
): RetryOperation[] {
  assertTimestamp(now, "now");
  return operations.filter((operation) => operation.expiresAt <= now);
}

export function createRetryOperationStore(
  options: RetryOperationStoreOptions = {},
): RetryOperationStore {
  const factory = options.indexedDB ?? globalThis.indexedDB;
  const keyRange = options.keyRange ?? globalThis.IDBKeyRange;
  const databaseName = options.databaseName ?? RETRY_DATABASE_NAME;
  let databasePromise: Promise<IDBDatabase> | null = null;

  function getDatabase(): Promise<IDBDatabase> {
    if (databasePromise) {
      return databasePromise;
    }

    const opening = openDatabase(factory, databaseName);
    databasePromise = opening;
    void opening.then(
      (database) => {
        database.onversionchange = () => {
          database.close();
          databasePromise = null;
        };
        database.addEventListener(
          "close",
          () => {
            databasePromise = null;
          },
          { once: true },
        );
      },
      () => {
        databasePromise = null;
      },
    );
    return opening;
  }

  return {
    async put(operation) {
      assertRetryOperation(operation);
      const database = await getDatabase();
      const transaction = database.transaction(RETRY_STORE_NAME, "readwrite");
      const request = transaction.objectStore(RETRY_STORE_NAME).put(operation);
      await Promise.all([requestToPromise(request), waitForTransaction(transaction)]);
    },

    async putTabCleanup(cleanup) {
      assertPendingTabCleanup(cleanup);
      const database = await getDatabase();
      const transaction = database.transaction(RETRY_STORE_NAME, "readwrite");
      const request = transaction.objectStore(RETRY_STORE_NAME).put(cleanup);
      await Promise.all([requestToPromise(request), waitForTransaction(transaction)]);
    },

    async createIfAbsent(operation) {
      assertRetryOperation(operation);
      const database = await getDatabase();
      const transaction = database.transaction(RETRY_STORE_NAME, "readwrite");
      const store = transaction.objectStore(RETRY_STORE_NAME);
      const nextRevision = revisionOf(operation) + 1;
      const committed = await runConditionalTransaction(transaction, store, {
        operationId: operation.operationId,
        // 欠損時のみ作成する。既存レコード（operation でも cleanup でも）が
        // あれば作成しない。無条件上書きを禁止する add 相当。
        decide: (stored, currentStore) => {
          if (stored !== undefined) return false;
          currentStore.put(withRevision(operation, nextRevision));
          return true;
        },
      });
      return committed
        ? { committed: true, revision: nextRevision }
        : { committed: false, revision: revisionOf(operation) };
    },

    async putIfRevision(operation, expectedRevision) {
      assertRetryOperation(operation);
      const database = await getDatabase();
      const transaction = database.transaction(RETRY_STORE_NAME, "readwrite");
      const store = transaction.objectStore(RETRY_STORE_NAME);
      const nextRevision = expectedRevision + 1;
      const committed = await runConditionalTransaction(transaction, store, {
        operationId: operation.operationId,
        // 既存 operation レコードがあり、版数一致のときだけ更新する。欠損は
        // 不一致扱い（削除後の復活 ABA を禁止）。
        decide: (stored, currentStore) => {
          if (!isRetryOperation(stored) || revisionOf(stored) !== expectedRevision) {
            return false;
          }
          currentStore.put(withRevision(operation, nextRevision));
          return true;
        },
      });
      return committed
        ? { committed: true, revision: nextRevision }
        : { committed: false, revision: expectedRevision };
    },

    async deleteIfRevision(operationId, expectedRevision) {
      assertOperationId(operationId);
      const database = await getDatabase();
      const transaction = database.transaction(RETRY_STORE_NAME, "readwrite");
      const store = transaction.objectStore(RETRY_STORE_NAME);
      return runConditionalTransaction(transaction, store, {
        operationId,
        decide: (stored, currentStore) => {
          if (!isRetryOperation(stored) || revisionOf(stored) !== expectedRevision) {
            return false;
          }
          currentStore.delete(operationId);
          return true;
        },
      });
    },

    async claimTabCleanup(input) {
      assertOperationId(input.operationId);
      assertPendingTabCleanup(input.cleanup);
      const database = await getDatabase();
      const transaction = database.transaction(RETRY_STORE_NAME, "readwrite");
      const store = transaction.objectStore(RETRY_STORE_NAME);
      return runConditionalTransaction(transaction, store, {
        operationId: input.operationId,
        // 既存 operation があり版数一致のときだけ、cleanup レコードへ差し替える。
        decide: (stored, currentStore) => {
          if (
            !isRetryOperation(stored) ||
            revisionOf(stored) !== input.expectedRevision
          ) {
            return false;
          }
          currentStore.put(input.cleanup);
          return true;
        },
      });
    },

    async finalizeClaim(input) {
      assertOperationId(input.operationId);
      const database = await getDatabase();
      const transaction = database.transaction(RETRY_STORE_NAME, "readwrite");
      const store = transaction.objectStore(RETRY_STORE_NAME);
      return runConditionalTransaction(transaction, store, {
        operationId: input.operationId,
        // claimId が一致する cleanup レコードのときだけ後始末する。complete は
        // 削除、restore は保持していた元 operation を復元する。
        decide: (stored, currentStore) => {
          if (
            !isPendingTabCleanup(stored) ||
            stored.claimId === undefined ||
            stored.claimId !== input.claimId
          ) {
            return false;
          }
          if (input.action === "restore" && stored.operation !== undefined) {
            currentStore.put(
              withRevision(stored.operation, revisionOf(stored.operation)),
            );
          } else {
            currentStore.delete(input.operationId);
          }
          return true;
        },
      });
    },

    async get(operationId) {
      assertOperationId(operationId);
      const database = await getDatabase();
      const transaction = database.transaction(RETRY_STORE_NAME, "readonly");
      const request = transaction.objectStore(RETRY_STORE_NAME).get(operationId);
      const [stored] = await Promise.all([
        requestToPromise(request),
        waitForTransaction(transaction),
      ]);

      if (stored === undefined) {
        return null;
      }
      if (isPendingTabCleanup(stored)) {
        return null;
      }
      const normalized = normalizeLegacyOperation(stored);
      assertRetryOperation(normalized);
      return withRevision(normalized, revisionOf(normalized));
    },

    async delete(operationId) {
      assertOperationId(operationId);
      const database = await getDatabase();
      const transaction = database.transaction(RETRY_STORE_NAME, "readwrite");
      const request = transaction.objectStore(RETRY_STORE_NAME).delete(operationId);
      await Promise.all([requestToPromise(request), waitForTransaction(transaction)]);
    },

    async listAll() {
      const database = await getDatabase();
      const transaction = database.transaction(RETRY_STORE_NAME, "readonly");
      const request = transaction.objectStore(RETRY_STORE_NAME).getAll();
      const [stored] = await Promise.all([
        requestToPromise(request),
        waitForTransaction(transaction),
      ]);
      return stored
        .map(normalizeLegacyOperation)
        .filter(isRetryOperation)
        .map((operation) => withRevision(operation, revisionOf(operation)));
    },

    async listTabCleanups() {
      const database = await getDatabase();
      const transaction = database.transaction(RETRY_STORE_NAME, "readonly");
      const request = transaction.objectStore(RETRY_STORE_NAME).getAll();
      const [stored] = await Promise.all([
        requestToPromise(request),
        waitForTransaction(transaction),
      ]);
      return stored.filter(isPendingTabCleanup);
    },

    async listExpired(now = Date.now()) {
      assertTimestamp(now, "now");
      const database = await getDatabase();
      const transaction = database.transaction(RETRY_STORE_NAME, "readonly");
      const request = transaction
        .objectStore(RETRY_STORE_NAME)
        .index(RETRY_EXPIRES_AT_INDEX)
        .getAll(keyRange.upperBound(now));
      const [stored] = await Promise.all([
        requestToPromise(request),
        waitForTransaction(transaction),
      ]);

      for (const operation of stored) {
        assertRetryOperation(operation);
      }
      return stored;
    },

    async cleanupExpired(now = Date.now()) {
      assertTimestamp(now, "now");
      const database = await getDatabase();
      const transaction = database.transaction(RETRY_STORE_NAME, "readwrite");
      const request = transaction
        .objectStore(RETRY_STORE_NAME)
        .openCursor();
      const transactionComplete = waitForTransaction(transaction);
      const deletedCount = await deleteExpiredOrInvalidFromCursor(request, now);
      await transactionComplete;
      return deletedCount;
    },

    async close() {
      if (!databasePromise) {
        return;
      }

      const database = await databasePromise;
      database.close();
      databasePromise = null;
    },
  };
}

function openDatabase(factory: IDBFactory, databaseName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(databaseName, RETRY_DATABASE_VERSION);
    let wasBlocked = false;

    request.onupgradeneeded = () => {
      const database = request.result;
      let store = database.objectStoreNames.contains(RETRY_STORE_NAME)
        ? request.transaction?.objectStore(RETRY_STORE_NAME)
        : database.createObjectStore(RETRY_STORE_NAME, { keyPath: "operationId" });

      if (!store) {
        request.transaction?.abort();
        return;
      }

      if (store.keyPath !== "operationId") {
        database.deleteObjectStore(RETRY_STORE_NAME);
        store = database.createObjectStore(RETRY_STORE_NAME, {
          keyPath: "operationId",
        });
      }

      if (store.indexNames.contains(RETRY_EXPIRES_AT_INDEX)) {
        const index = store.index(RETRY_EXPIRES_AT_INDEX);
        if (index.keyPath !== "expiresAt" || index.unique) {
          store.deleteIndex(RETRY_EXPIRES_AT_INDEX);
        }
      }

      if (!store.indexNames.contains(RETRY_EXPIRES_AT_INDEX)) {
        store.createIndex(RETRY_EXPIRES_AT_INDEX, "expiresAt", { unique: false });
      }
    };

    request.onerror = () => {
      reject(request.error ?? new Error("Failed to open retry operation database"));
    };
    request.onblocked = () => {
      wasBlocked = true;
      reject(new Error("Retry operation database upgrade was blocked"));
    };
    request.onsuccess = () => {
      const database = request.result;
      if (wasBlocked) {
        database.close();
        return;
      }
      resolve(database);
    };
  });
}

/**
 * 単一の readwrite トランザクション内でレコードを読み、期待版数と一致した
 * ときだけ apply の変更を適用してコミットする。不一致なら何も変更しない。
 * 読み取り・条件判定・書き込みが同一トランザクション境界で完結するため、
 * 別トランザクションの割り込みによる lost update が起きない。
 */
/**
 * 単一 readwrite トランザクション内でキーを読み、decide に判定と変更を委ねる。
 * decide は「コミットしたか」を返す（true で変更適用済み・false で無変更）。
 * 追随の書き込みは read の onsuccess ハンドラ内で「同期的に」発行する。.then
 * （マイクロタスク後）で発行すると IDB がトランザクションを auto-commit して
 * しまい書き込みが失敗しうるため、ここで直接扱う。
 */
function runConditionalTransaction(
  transaction: IDBTransaction,
  store: IDBObjectStore,
  input: {
    operationId: string;
    decide: (stored: unknown, store: IDBObjectStore) => boolean;
  },
): Promise<boolean> {
  const transactionComplete = waitForTransaction(transaction);
  const decided = new Promise<boolean>((resolve, reject) => {
    const readRequest = store.get(input.operationId);
    readRequest.onerror = () => {
      reject(readRequest.error ?? new Error("IndexedDB request failed"));
    };
    readRequest.onsuccess = () => {
      // 旧スキーマのレコードも版数一致・型判定できるよう正規化して渡す。
      // 一致して書き込む場合、caller は新スキーマの operation を書くため、
      // 実レコードは新スキーマへ in-place で昇格する。
      resolve(input.decide(normalizeLegacyOperation(readRequest.result as unknown), store));
    };
  });
  return Promise.all([decided, transactionComplete]).then(([committed]) => committed);
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      reject(request.error ?? new Error("IndexedDB request failed"));
    };
  });
}

function waitForTransaction(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => {
      reject(transaction.error ?? new Error("IndexedDB transaction was aborted"));
    };
    transaction.onerror = () => {
      reject(transaction.error ?? new Error("IndexedDB transaction failed"));
    };
  });
}

function deleteExpiredOrInvalidFromCursor(
  request: IDBRequest<IDBCursorWithValue | null>,
  now: number,
): Promise<number> {
  return new Promise((resolve, reject) => {
    let deletedCount = 0;

    request.onerror = () => {
      reject(request.error ?? new Error("Failed to read expired retry operations"));
    };
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        resolve(deletedCount);
        return;
      }

      const operation = normalizeLegacyOperation(cursor.value);
      if (
        (!isRetryOperation(operation) && !isPendingTabCleanup(operation)) ||
        (isRetryOperation(operation) && operation.expiresAt <= now)
      ) {
        cursor.delete();
        deletedCount += 1;
      }
      cursor.continue();
    };
  });
}

function hasValidBaseFields(value: unknown): value is Record<string, unknown> & RetryOperationBase {
  if (!isRecord(value) || !isRecord(value.source)) {
    return false;
  }

  const source = value.source;
  return (
    typeof value.operationId === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value.operationId) &&
    isValidScreenshotList(value.screenshots) &&
    isNonNegativeInteger(source.tabId) &&
    isNonNegativeInteger(source.windowId) &&
    (source.documentId === undefined || typeof source.documentId === "string") &&
    (source.frameId === undefined || isNonNegativeInteger(source.frameId)) &&
    isRepositoryTarget(value.repo) &&
    isReportFormInput(value.form) &&
    (value.captureMode === "element" || value.captureMode === "freeform") &&
    typeof value.configuredLabel === "string" &&
    value.form.repository === `${value.repo.owner}/${value.repo.repo}` &&
    isPageContext(value.page) &&
    isPageOriginConsistent(value.page) &&
    (value.tempTabId === undefined || isNonNegativeInteger(value.tempTabId)) &&
    isTimestamp(value.createdAt) &&
    isTimestamp(value.updatedAt) &&
    isTimestamp(value.expiresAt) &&
    (value.revision === undefined || isNonNegativeInteger(value.revision)) &&
    value.createdAt <= value.updatedAt &&
    value.updatedAt <= value.expiresAt
  );
}

/** レコードの現在版数。未設定（旧レコード）は 0 とみなす。 */
export function revisionOf(operation: RetryOperationBase): number {
  return operation.revision ?? 0;
}

/**
 * 旧スキーマ（単数 `screenshot` / `attachment`）のレコードを、新スキーマ
 * （`screenshots[]` / `attachments[]`）へ非破壊的に正規化する。IndexedDB から
 * 値を読む全境界（get / listAll / 条件付きトランザクション / cursor cleanup）で
 * 適用し、24h TTL 内に残る旧レコードを引き続き使えるようにする（後方互換）。
 * TAB_CLEANUP レコードは自身は変換せず、内部に保持する元 operation を再帰的に
 * 正規化する（claim 復元経路で旧 operation が不可視化しないように）。既に新
 * スキーマ、または対象外はそのまま返す。
 */
function normalizeLegacyOperation(value: unknown): unknown {
  if (!isRecord(value)) {
    return value;
  }
  // TAB_CLEANUP: 内部 operation を再帰正規化して差し替える。
  if (value.recordType === "TAB_CLEANUP") {
    if (value.operation === undefined) return value;
    const normalizedInner = normalizeLegacyOperation(value.operation);
    return normalizedInner === value.operation
      ? value
      : { ...value, operation: normalizedInner };
  }
  if (Array.isArray(value.screenshots)) {
    return value;
  }
  const legacyScreenshot = value.screenshot;
  if (!(legacyScreenshot instanceof Blob)) {
    return value;
  }
  const { screenshot: _screenshot, attachment, ...rest } = value;
  void _screenshot;
  const normalized: Record<string, unknown> = {
    ...rest,
    screenshots: [legacyScreenshot],
  };
  if (value.phase === "UPDATING_ISSUE" && isRecord(attachment)) {
    normalized.attachments = [attachment];
  } else if (value.phase === "ATTACHING_IMAGE") {
    normalized.attachments = [];
  }
  return normalized;
}

function withRevision(operation: RetryOperation, revision: number): RevisionedRetryOperation {
  return { ...operation, revision } as RevisionedRetryOperation;
}

function isRetryTarget(value: unknown): value is RetryTarget {
  return typeof value === "string" && RETRY_TARGETS.includes(value as RetryTarget);
}

function isIssueReference(
  value: unknown,
  repository: RepositoryTarget,
): value is IssueReference {
  if (
    !isRecord(value) ||
    typeof value.number !== "number" ||
    !Number.isInteger(value.number) ||
    value.number <= 0 ||
    typeof value.url !== "string"
  ) {
    return false;
  }
  try {
    const url = new URL(value.url);
    const expectedPath = `/${repository.owner}/${repository.repo}/issues/${value.number}`;
    return (
      url.origin === "https://github.com" &&
      url.pathname.toLowerCase() === expectedPath.toLowerCase()
    );
  } catch {
    return false;
  }
}

function isAttachmentReference(value: unknown): value is AttachmentReference {
  if (!isRecord(value) || typeof value.url !== "string") {
    return false;
  }
  try {
    const url = new URL(value.url);
    return (
      url.origin === "https://github.com" &&
      /^\/user-attachments\/assets\/[A-Za-z0-9_-]{16,}$/u.test(url.pathname)
    );
  } catch {
    return false;
  }
}

/** 0〜MAX_SCREENSHOTS 件の妥当な attachment 参照リストか。 */
function isAttachmentReferenceList(value: unknown): value is readonly AttachmentReference[] {
  return (
    Array.isArray(value) &&
    value.length <= MAX_SCREENSHOTS &&
    value.every((entry) => isAttachmentReference(entry))
  );
}

function isValidScreenshotBlob(value: unknown): value is Blob {
  return (
    value instanceof Blob &&
    value.type === "image/png" &&
    value.size > 0 &&
    value.size <= MAX_SCREENSHOT_BLOB_BYTES
  );
}

/** 1〜MAX_SCREENSHOTS 枚の妥当な PNG Blob 配列か。 */
function isValidScreenshotList(value: unknown): value is readonly Blob[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= MAX_SCREENSHOTS &&
    value.every((entry) => isValidScreenshotBlob(entry))
  );
}

function isGithubIssueUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return (
      url.origin === "https://github.com" &&
      /^\/[^/]+\/[^/]+\/issues\/[1-9]\d*$/u.test(url.pathname)
    );
  } catch {
    return false;
  }
}

function isPageOriginConsistent(page: PageContext): boolean {
  try {
    const url = new URL(page.url);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.origin === page.origin
    );
  } catch {
    return false;
  }
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function assertOperationId(operationId: string): void {
  if (operationId.length === 0) {
    throw new TypeError("Operation ID must not be empty");
  }
}

function assertTimestamp(value: number, name: string): void {
  if (!isTimestamp(value)) {
    throw new TypeError(`${name} must be a non-negative finite timestamp`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
