import type {
  AttachingImageRetryOperation,
  PendingTabCleanup,
  RetryOperation,
  RetryOperationStore,
  RevisionedRetryOperation,
} from "../platform/retry-store";
import { revisionOf } from "../platform/retry-store";
import {
  cleanupStoredRetryOperations,
  discardRetryOperation,
  withoutTemporaryTab,
} from "./retry-lifecycle";

function createOperation(
  overrides: Partial<AttachingImageRetryOperation> = {},
): AttachingImageRetryOperation {
  return {
    operationId: "operation-1",
    phase: "ATTACHING_IMAGE",
    screenshots: [new Blob(["png"], { type: "image/png" })],
    source: { tabId: 10, windowId: 20, documentId: "document-1", frameId: 0 },
    repo: { owner: "octo-org", repo: "feedback" },
    form: {
      kind: "Bug",
      description: "Save does not work",
      notes: "",
      repository: "octo-org/feedback",
      title: "[Bug] Save does not work",
    },
    page: {
      url: "https://app.example.com/settings",
      title: "Settings",
      origin: "https://app.example.com",
      browser: "Chrome 149",
      viewport: { width: 1280, height: 720 },
      devicePixelRatio: 2,
    },
    captureMode: "element",
    configuredLabel: "bug",
    issue: { number: 42, url: "https://github.com/octo-org/feedback/issues/42" },
    attachments: [],
    tempTabId: 30,
    createdAt: 1_000,
    updatedAt: 1_000,
    expiresAt: 10_000,
    ...overrides,
  };
}

function createStore(initial: RetryOperation[]) {
  const records = new Map<string, RevisionedRetryOperation>(
    initial.map((operation) => [
      operation.operationId,
      { ...operation, revision: revisionOf(operation) } as RevisionedRetryOperation,
    ]),
  );
  const cleanups = new Map<string, PendingTabCleanup>();
  const store: RetryOperationStore = {
    put(operation) {
      records.set(operation.operationId, {
        ...operation,
        revision: revisionOf(operation),
      } as RevisionedRetryOperation);
      cleanups.delete(operation.operationId);
      return Promise.resolve();
    },
    putTabCleanup(cleanup) {
      records.delete(cleanup.operationId);
      cleanups.set(cleanup.operationId, cleanup);
      return Promise.resolve();
    },
    createIfAbsent(operation) {
      if (records.has(operation.operationId) || cleanups.has(operation.operationId)) {
        return Promise.resolve({ committed: false, revision: revisionOf(operation) });
      }
      const nextRevision = revisionOf(operation) + 1;
      records.set(operation.operationId, {
        ...operation,
        revision: nextRevision,
      } as RevisionedRetryOperation);
      return Promise.resolve({ committed: true, revision: nextRevision });
    },
    putIfRevision(operation, expectedRevision) {
      const current = records.get(operation.operationId);
      // 欠損は不一致扱い（ABA 防止）。
      if (!current || revisionOf(current) !== expectedRevision) {
        return Promise.resolve({ committed: false, revision: expectedRevision });
      }
      const nextRevision = expectedRevision + 1;
      records.set(operation.operationId, {
        ...operation,
        revision: nextRevision,
      } as RevisionedRetryOperation);
      cleanups.delete(operation.operationId);
      return Promise.resolve({ committed: true, revision: nextRevision });
    },
    deleteIfRevision(operationId, expectedRevision) {
      const current = records.get(operationId);
      if (!current || revisionOf(current) !== expectedRevision) {
        return Promise.resolve(false);
      }
      records.delete(operationId);
      return Promise.resolve(true);
    },
    claimTabCleanup(input) {
      const current = records.get(input.operationId);
      if (!current || revisionOf(current) !== input.expectedRevision) {
        return Promise.resolve(false);
      }
      records.delete(input.operationId);
      cleanups.set(input.cleanup.operationId, input.cleanup);
      return Promise.resolve(true);
    },
    finalizeClaim(input) {
      const cleanup = cleanups.get(input.operationId);
      if (!cleanup || cleanup.claimId === undefined || cleanup.claimId !== input.claimId) {
        return Promise.resolve(false);
      }
      cleanups.delete(input.operationId);
      if (input.action === "restore" && cleanup.operation !== undefined) {
        records.set(cleanup.operation.operationId, {
          ...cleanup.operation,
          revision: revisionOf(cleanup.operation),
        } as RevisionedRetryOperation);
      }
      return Promise.resolve(true);
    },
    get(operationId) {
      return Promise.resolve(records.get(operationId) ?? null);
    },
    delete(operationId) {
      records.delete(operationId);
      cleanups.delete(operationId);
      return Promise.resolve();
    },
    listAll() {
      return Promise.resolve([...records.values()]);
    },
    listTabCleanups() {
      return Promise.resolve([...cleanups.values()]);
    },
    listExpired(now = Date.now()) {
      return Promise.resolve([...records.values()].filter((operation) => operation.expiresAt <= now));
    },
    cleanupExpired(now = Date.now()) {
      let count = 0;
      for (const operation of records.values()) {
        if (operation.expiresAt <= now) {
          records.delete(operation.operationId);
          count += 1;
        }
      }
      return Promise.resolve(count);
    },
    close() {
      return Promise.resolve();
    },
  };
  return { store, records, cleanups };
}

describe("retry lifecycle startup cleanup", () => {
  it("closes and detaches a stale non-expired owned temporary tab", async () => {
    // updatedAt is well past the stale threshold, so this is a genuine orphan.
    const operation = createOperation({ updatedAt: 1_000, expiresAt: 10_000_000 });
    const { store, records } = createStore([operation]);
    const removed: number[] = [];

    await cleanupStoredRetryOperations({
      store,
      now: 5_000_000,
      staleAfterMs: 60_000,
      tabAccess: {
        getTab: () => Promise.resolve({ id: 30, url: operation.issue.url } as chrome.tabs.Tab),
        removeTab: (tabId) => {
          removed.push(tabId);
          return Promise.resolve();
        },
      },
    });

    expect(removed).toEqual([30]);
    expect(records.get(operation.operationId)?.tempTabId).toBeUndefined();
  });

  it("leaves an in-flight operation and its tab untouched", async () => {
    // updatedAt is recent relative to the stale threshold: an upload may still
    // be running, so the periodic cleanup must not close its tab or rewind it.
    const operation = createOperation({ updatedAt: 4_990_000, expiresAt: 10_000_000 });
    const { store, records } = createStore([operation]);
    const removed: number[] = [];

    await cleanupStoredRetryOperations({
      store,
      now: 5_000_000,
      staleAfterMs: 60_000,
      tabAccess: {
        getTab: () => Promise.resolve({ id: 30, url: operation.issue.url } as chrome.tabs.Tab),
        removeTab: (tabId) => {
          removed.push(tabId);
          return Promise.resolve();
        },
      },
    });

    expect(removed).toEqual([]);
    expect(records.get(operation.operationId)?.tempTabId).toBe(30);
  });

  it("does not close a stale tab that the user navigated elsewhere", async () => {
    const operation = createOperation({ updatedAt: 1_000, expiresAt: 10_000_000 });
    const { store, records } = createStore([operation]);
    const removed: number[] = [];

    await cleanupStoredRetryOperations({
      store,
      now: 5_000_000,
      staleAfterMs: 60_000,
      tabAccess: {
        getTab: () =>
          Promise.resolve({ id: 30, url: "https://github.com/octo-org/elsewhere" } as chrome.tabs.Tab),
        removeTab: (tabId) => {
          removed.push(tabId);
          return Promise.resolve();
        },
      },
    });

    expect(removed).toEqual([]);
    expect(records.get(operation.operationId)?.tempTabId).toBeUndefined();
  });

  it("does not touch an operation that report processing advanced before the claim", async () => {
    // The cleanup scans a stale snapshot, but report processing advances the
    // record's revision before cleanup can atomically claim it. The revision-
    // conditioned claim must fail so cleanup never closes the tab or rewinds it.
    const operation = createOperation({ updatedAt: 1_000, expiresAt: 10_000_000 });
    const { store, records } = createStore([operation]);
    const removed: number[] = [];

    // Simulate report processing racing ahead: advance the stored revision so
    // the claim (conditioned on the snapshot revision 0) can no longer match.
    const baseClaim = store.claimTabCleanup.bind(store);
    store.claimTabCleanup = (input) => {
      records.set(operation.operationId, {
        ...operation,
        updatedAt: 4_999_000,
        revision: 5,
      } as RevisionedRetryOperation);
      return baseClaim(input);
    };

    await cleanupStoredRetryOperations({
      store,
      now: 5_000_000,
      staleAfterMs: 60_000,
      tabAccess: {
        getTab: () => Promise.resolve({ id: 30, url: operation.issue.url } as chrome.tabs.Tab),
        removeTab: (tabId) => {
          removed.push(tabId);
          return Promise.resolve();
        },
      },
    });

    // The claim failed, so no tab was closed and the newer state is preserved.
    expect(removed).toEqual([]);
    expect(records.get(operation.operationId)?.updatedAt).toBe(4_999_000);
    expect(records.get(operation.operationId)?.tempTabId).toBe(30);
  });

  it("aborts an expired claim when report processing advanced the revision", async () => {
    const operation = createOperation({ updatedAt: 1_000, expiresAt: 5_000 });
    const { store, records } = createStore([operation]);
    const removed: number[] = [];

    const baseClaim = store.claimTabCleanup.bind(store);
    store.claimTabCleanup = (input) => {
      // Report processing revives the record with a renewed (future) TTL and a
      // bumped revision before cleanup's claim runs.
      records.set(operation.operationId, {
        ...operation,
        expiresAt: 10_000_000,
        revision: 3,
      } as RevisionedRetryOperation);
      return baseClaim(input);
    };

    await cleanupStoredRetryOperations({
      store,
      now: 6_000,
      tabAccess: {
        getTab: () => Promise.resolve({ id: 30, url: operation.issue.url } as chrome.tabs.Tab),
        removeTab: (tabId) => {
          removed.push(tabId);
          return Promise.resolve();
        },
      },
    });

    // The claim did not match, so the tab stays open and the revived record
    // (no longer expired) survives the final expiry sweep.
    expect(removed).toEqual([]);
    expect(records.has(operation.operationId)).toBe(true);
  });

  it("deletes expired operations after attempting owned-tab cleanup", async () => {
    const operation = createOperation({ expiresAt: 5_000 });
    const { store, records } = createStore([operation]);

    await cleanupStoredRetryOperations({
      store,
      now: 5_000,
      tabAccess: {
        getTab: () => Promise.resolve(null),
        removeTab: () => Promise.resolve(),
      },
    });

    expect(records.has(operation.operationId)).toBe(false);
  });

  it("drops an expired screenshot but keeps minimal tab ownership when close fails", async () => {
    const operation = createOperation({ expiresAt: 5_000 });
    const { store, records, cleanups } = createStore([operation]);

    await cleanupStoredRetryOperations({
      store,
      now: 5_000,
      tabAccess: {
        getTab: () => Promise.resolve({ id: 30, url: operation.issue.url } as chrome.tabs.Tab),
        removeTab: () => Promise.reject(new Error("tab close failed")),
      },
    });

    expect(records.has(operation.operationId)).toBe(false);
    const claimRecord = cleanups.get(operation.operationId);
    expect(claimRecord).toMatchObject({
      recordType: "TAB_CLEANUP",
      operationId: operation.operationId,
      tempTabId: 30,
      issueUrl: operation.issue.url,
      createdAt: operation.createdAt,
      updatedAt: 5_000,
    });
    // 期限切れなので復元用 operation は積まない（screenshot も残さない）。
    expect(claimRecord?.operation).toBeUndefined();
    expect(typeof claimRecord?.claimId).toBe("string");
    expect("screenshot" in (claimRecord ?? {})).toBe(false);
  });

  it("restores the full operation from a leftover claim after a worker restart", async () => {
    // 前回の cleanup が claim を作った直後に SW が停止し、claim レコードだけが
    // 残ったケース。次回 cleanup は保持している元 operation を無傷で復元できる。
    const operation = createOperation({ updatedAt: 1_000, expiresAt: 10_000_000 });
    const { store, records, cleanups } = createStore([]);
    await store.putTabCleanup({
      recordType: "TAB_CLEANUP",
      operationId: operation.operationId,
      tempTabId: 30,
      issueUrl: operation.issue.url,
      createdAt: operation.createdAt,
      updatedAt: 5_000,
      claimId: "claim:leftover",
      // 復元対象は tempTabId を落とした形。
      operation: withoutTemporaryTab(operation),
    });
    const removed: number[] = [];

    await cleanupStoredRetryOperations({
      store,
      now: 5_000_000,
      staleAfterMs: 60_000,
      tabAccess: {
        getTab: () => Promise.resolve({ id: 30, url: operation.issue.url } as chrome.tabs.Tab),
        removeTab: (tabId) => {
          removed.push(tabId);
          return Promise.resolve();
        },
      },
    });

    expect(removed).toEqual([30]);
    expect(cleanups.has(operation.operationId)).toBe(false);
    // 元 operation が復元され、失われていない（最小レコードに縮退していない）。
    const restored = records.get(operation.operationId);
    expect(restored?.phase).toBe("ATTACHING_IMAGE");
    expect(restored?.tempTabId).toBeUndefined();
    expect(restored?.screenshots[0]).toBeInstanceOf(Blob);
  });

  it("serializes concurrent cleanups so one does not delete what another restored", async () => {
    // 未期限切れの stale operation。並行に2回 cleanup を起動しても single-flight
    // で直列化され、復元済み operation が誤って削除されないこと。
    const operation = createOperation({ updatedAt: 1_000, expiresAt: 10_000_000 });
    const { store, records } = createStore([operation]);
    const tabAccess = {
      getTab: () => Promise.resolve({ id: 30, url: operation.issue.url } as chrome.tabs.Tab),
      removeTab: () => Promise.resolve(),
    };

    await Promise.all([
      cleanupStoredRetryOperations({ store, now: 5_000_000, staleAfterMs: 60_000, tabAccess }),
      cleanupStoredRetryOperations({ store, now: 5_000_000, staleAfterMs: 60_000, tabAccess }),
    ]);

    // 復元された operation が残っており、tempTabId は落ちている。
    const restored = records.get(operation.operationId);
    expect(restored).toBeDefined();
    expect(restored?.tempTabId).toBeUndefined();
    expect(restored?.phase).toBe("ATTACHING_IMAGE");
  });

  it("retries and deletes a pending minimal tab cleanup record", async () => {
    const operation = createOperation({ expiresAt: 5_000 });
    const { store, cleanups } = createStore([]);
    await store.putTabCleanup({
      recordType: "TAB_CLEANUP",
      operationId: operation.operationId,
      tempTabId: 30,
      issueUrl: operation.issue.url,
      createdAt: operation.createdAt,
      updatedAt: 5_000,
    });
    const removed: number[] = [];

    await cleanupStoredRetryOperations({
      store,
      now: 6_000,
      tabAccess: {
        getTab: () => Promise.resolve({ id: 30, url: operation.issue.url } as chrome.tabs.Tab),
        removeTab: (tabId) => {
          removed.push(tabId);
          return Promise.resolve();
        },
      },
    });

    expect(removed).toEqual([30]);
    expect(cleanups.has(operation.operationId)).toBe(false);
  });
});

describe("retry operation discard", () => {
  it("deletes the record and closes only its owned temporary tab", async () => {
    const operation = createOperation();
    const { store, records } = createStore([operation]);
    const removed: number[] = [];

    await discardRetryOperation({
      operation,
      sourceTabId: operation.source.tabId,
      sourceOrigin: operation.page.origin,
      store,
      tabAccess: {
        getTab: () => Promise.resolve({ id: 30, url: operation.issue.url } as chrome.tabs.Tab),
        removeTab: (tabId) => {
          removed.push(tabId);
          return Promise.resolve();
        },
      },
    });

    expect(removed).toEqual([30]);
    expect(records.has(operation.operationId)).toBe(false);
  });

  it("rejects discard attempts from another source tab", async () => {
    const operation = createOperation();
    const { store, records } = createStore([operation]);

    await expect(
      discardRetryOperation({
        operation,
        sourceTabId: 999,
        sourceOrigin: operation.page.origin,
        store,
      }),
    ).rejects.toMatchObject({ code: "RETRY_RECORD_NOT_FOUND" });
    expect(records.has(operation.operationId)).toBe(true);
  });

  it("keeps the retry record when its owned temporary tab cannot be closed", async () => {
    const operation = createOperation();
    const { store, records } = createStore([operation]);

    await expect(
      discardRetryOperation({
        operation,
        sourceTabId: operation.source.tabId,
        sourceOrigin: operation.page.origin,
        store,
        tabAccess: {
          getTab: () => Promise.resolve({ id: 30, url: operation.issue.url } as chrome.tabs.Tab),
          removeTab: () => Promise.reject(new Error("tab close failed")),
        },
      }),
    ).rejects.toMatchObject({
      code: "GITHUB_ATTACHMENT_FAILED",
      retryable: true,
      issueUrl: operation.issue.url,
    });
    expect(records.has(operation.operationId)).toBe(true);
  });
});
