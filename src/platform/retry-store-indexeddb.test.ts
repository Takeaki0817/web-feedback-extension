import {
  createRetryOperationStore,
  RETRY_EXPIRES_AT_INDEX,
  RETRY_STORE_NAME,
  type CreatingIssueRetryOperation,
} from "./retry-store";

type TestEventHandler = (() => void) | null;

type TestRequest<T> = {
  result: T;
  error: DOMException | null;
  onsuccess: TestEventHandler;
  onerror: TestEventHandler;
};

type TestTransaction = {
  api: IDBTransaction;
  stage(effect: () => void): void;
  complete(): void;
};

type TestSchema = {
  hasStore: boolean;
  storeKeyPath: string;
  hasExpiryIndex: boolean;
  expiryIndexKeyPath: string;
  expiryIndexUnique: boolean;
};

function createOperation(
  overrides: Partial<CreatingIssueRetryOperation> = {},
): CreatingIssueRetryOperation {
  return {
    operationId: "operation-1",
    phase: "CREATING_ISSUE",
    screenshots: [new Blob(["png"], { type: "image/png" })],
    source: {
      tabId: 10,
      windowId: 20,
      documentId: "document-1",
      frameId: 0,
    },
    repo: { owner: "octo-org", repo: "feedback" },
    form: {
      kind: "Bug",
      description: "The save button does not work",
      notes: "Observed twice",
      repository: "octo-org/feedback",
      title: "[Bug] Save button does not work",
    },
    submittedForm: {
      kind: "Bug",
      description: "The save button does not work",
      notes: "Observed twice",
      repository: "octo-org/feedback",
      title: "[Bug] Save button does not work",
    },
    page: {
      url: "https://app.example.com/settings",
      title: "Settings",
      origin: "https://app.example.com",
      browser: "Chrome 120",
      viewport: { width: 1280, height: 720 },
      devicePixelRatio: 2,
    },
    captureMode: "element",
    configuredLabel: "bug",
    createdAt: 1_000,
    updatedAt: 1_100,
    expiresAt: 2_000,
    ...overrides,
  };
}

function createMemoryIndexedDb(): {
  factory: IDBFactory;
  keyRange: Pick<typeof IDBKeyRange, "upperBound">;
  records: Map<string, unknown>;
  schema: TestSchema;
  getOpenCount(): number;
  failNextTransaction(): void;
  triggerUnexpectedClose(): void;
} {
  const records = new Map<string, unknown>();
  const schema: TestSchema = {
    hasStore: false,
    storeKeyPath: "operationId",
    hasExpiryIndex: false,
    expiryIndexKeyPath: "expiresAt",
    expiryIndexUnique: false,
  };
  let isInitialized = false;
  let openCount = 0;
  let shouldFailNextTransaction = false;
  let unexpectedClose: (() => void) | null = null;

  function createStringList(values: () => string[]): DOMStringList {
    return {
      contains(value: string) {
        return values().includes(value);
      },
    } as unknown as DOMStringList;
  }

  function createRequest<T>(initialResult: T): {
    api: IDBRequest<T>;
    state: TestRequest<T>;
  } {
    const state: TestRequest<T> = {
      result: initialResult,
      error: null,
      onsuccess: null,
      onerror: null,
    };
    return { api: state as unknown as IDBRequest<T>, state };
  }

  function completeRequest<T>(
    request: TestRequest<T>,
    result: T,
    transaction: TestTransaction,
  ): void {
    queueMicrotask(() => {
      request.result = result;
      request.onsuccess?.();
      transaction.complete();
    });
  }

  function createIndex(transaction: TestTransaction | null): IDBIndex {
    return {
      keyPath: schema.expiryIndexKeyPath,
      unique: schema.expiryIndexUnique,
      getAll(query?: IDBValidKey | IDBKeyRange | null) {
        const { api, state } = createRequest<unknown[]>([]);
        if (!transaction) {
          throw new Error("A transaction is required");
        }
        const upper = (query as unknown as { upper: number }).upper;
        const expired = [...records.values()]
          .filter((value) => {
            if (typeof value !== "object" || value === null) {
              return false;
            }
            const expiresAt = (value as Record<string, unknown>).expiresAt;
            return typeof expiresAt === "number" && expiresAt <= upper;
          })
          .sort((left, right) => {
            const leftExpiry = (left as { expiresAt: number }).expiresAt;
            const rightExpiry = (right as { expiresAt: number }).expiresAt;
            return leftExpiry - rightExpiry;
          });
        completeRequest(state, expired, transaction);
        return api;
      },
    } as unknown as IDBIndex;
  }

  function createObjectStore(transaction: TestTransaction | null): IDBObjectStore {
    return {
      keyPath: schema.storeKeyPath,
      indexNames: createStringList(() =>
        schema.hasExpiryIndex ? [RETRY_EXPIRES_AT_INDEX] : []
      ),
      put(value: unknown) {
        if (!transaction) {
          throw new Error("A transaction is required");
        }
        const operationId = (value as { operationId: string }).operationId;
        const { api, state } = createRequest<IDBValidKey>(operationId);
        transaction.stage(() => records.set(operationId, value));
        completeRequest(state, operationId, transaction);
        return api;
      },
      get(key: IDBValidKey) {
        if (!transaction) {
          throw new Error("A transaction is required");
        }
        const { api, state } = createRequest<unknown>(undefined);
        completeRequest(state, records.get(String(key)), transaction);
        return api;
      },
      getAll() {
        if (!transaction) {
          throw new Error("A transaction is required");
        }
        const { api, state } = createRequest<unknown[]>([]);
        completeRequest(state, [...records.values()], transaction);
        return api;
      },
      delete(key: IDBValidKey) {
        if (!transaction) {
          throw new Error("A transaction is required");
        }
        const { api, state } = createRequest<undefined>(undefined);
        transaction.stage(() => records.delete(String(key)));
        completeRequest(state, undefined, transaction);
        return api;
      },
      openCursor() {
        if (!transaction) {
          throw new Error("A transaction is required");
        }
        const entries = [...records.entries()];
        const { api, state } = createRequest<IDBCursorWithValue | null>(null);

        const emit = (index: number): void => {
          const entry = entries[index];
          if (!entry) {
            state.result = null;
            state.onsuccess?.();
            transaction.complete();
            return;
          }

          const [key, value] = entry;
          state.result = {
            value,
            delete() {
              transaction.stage(() => records.delete(key));
              return createRequest<undefined>(undefined).api;
            },
            continue() {
              queueMicrotask(() => emit(index + 1));
            },
          } as unknown as IDBCursorWithValue;
          state.onsuccess?.();
        };

        queueMicrotask(() => emit(0));
        return api;
      },
      index() {
        return createIndex(transaction);
      },
      createIndex(
        _name: string,
        keyPath: string | string[],
        options?: IDBIndexParameters,
      ) {
        schema.hasExpiryIndex = true;
        schema.expiryIndexKeyPath = String(keyPath);
        schema.expiryIndexUnique = options?.unique ?? false;
        return createIndex(transaction);
      },
      deleteIndex() {
        schema.hasExpiryIndex = false;
      },
    } as unknown as IDBObjectStore;
  }

  function createTransaction(): TestTransaction {
    const stagedEffects: Array<() => void> = [];
    let isComplete = false;
    const transactionState: {
      oncomplete: TestEventHandler;
      onabort: TestEventHandler;
      onerror: TestEventHandler;
      error: DOMException | null;
      objectStore(name: string): IDBObjectStore;
    } = {
      oncomplete: null,
      onabort: null,
      onerror: null,
      error: null,
      objectStore(name) {
        if (name !== RETRY_STORE_NAME || !schema.hasStore) {
          throw new Error("Object store was not created");
        }
        return createObjectStore(transaction);
      },
    };
    const transaction: TestTransaction = {
      api: transactionState as unknown as IDBTransaction,
      stage(effect) {
        stagedEffects.push(effect);
      },
      complete() {
        if (isComplete) {
          return;
        }
        isComplete = true;
        queueMicrotask(() => {
          if (shouldFailNextTransaction) {
            shouldFailNextTransaction = false;
            transactionState.error = new DOMException(
              "Injected transaction failure",
              "AbortError",
            );
            transactionState.onabort?.();
            return;
          }

          for (const effect of stagedEffects) {
            effect();
          }
          transactionState.oncomplete?.();
        });
      },
    };
    return transaction;
  }

  function createDatabase(): IDBDatabase {
    let closeListener: (() => void) | null = null;
    let isClosed = false;
    const database = {
      objectStoreNames: createStringList(() => schema.hasStore ? [RETRY_STORE_NAME] : []),
      onversionchange: null,
      createObjectStore(_name: string, options?: IDBObjectStoreParameters) {
        schema.hasStore = true;
        schema.storeKeyPath = String(options?.keyPath ?? "");
        return createObjectStore(null);
      },
      deleteObjectStore() {
        schema.hasStore = false;
        schema.hasExpiryIndex = false;
        records.clear();
      },
      transaction() {
        if (isClosed) {
          throw new DOMException("Database is closed", "InvalidStateError");
        }
        return createTransaction().api;
      },
      close() {
        isClosed = true;
      },
      addEventListener(type: string, listener: EventListenerOrEventListenerObject | null) {
        if (type !== "close" || !listener) {
          return;
        }
        closeListener = () => {
          if (typeof listener === "function") {
            listener(new Event("close"));
          } else {
            listener.handleEvent(new Event("close"));
          }
        };
      },
    } as unknown as IDBDatabase;

    unexpectedClose = () => {
      isClosed = true;
      closeListener?.();
    };
    return database;
  }

  const factory = {
    open() {
      openCount += 1;
      const database = createDatabase();
      const transaction = createTransaction();
      const request = {
        result: database,
        error: null,
        transaction: transaction.api,
        onsuccess: null,
        onerror: null,
        onblocked: null,
        onupgradeneeded: null,
      } as {
        result: IDBDatabase;
        error: DOMException | null;
        transaction: IDBTransaction;
        onsuccess: TestEventHandler;
        onerror: TestEventHandler;
        onblocked: TestEventHandler;
        onupgradeneeded: TestEventHandler;
      };

      queueMicrotask(() => {
        if (!isInitialized) {
          request.onupgradeneeded?.();
          isInitialized = true;
        }
        request.onsuccess?.();
      });
      return request as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  return {
    factory,
    keyRange: {
      upperBound(upper: IDBValidKey) {
        return { upper: Number(upper) } as unknown as IDBKeyRange;
      },
    },
    records,
    schema,
    getOpenCount: () => openCount,
    failNextTransaction() {
      shouldFailNextTransaction = true;
    },
    triggerUnexpectedClose() {
      unexpectedClose?.();
    },
  };
}

describe("IndexedDB retry operation store", () => {
  it("creates the schema and supports CRUD plus inclusive expiry queries", async () => {
    const memory = createMemoryIndexedDb();
    const store = createRetryOperationStore({
      indexedDB: memory.factory,
      keyRange: memory.keyRange,
      databaseName: "retry-store-test",
    });
    const expired = createOperation({ operationId: "expired", expiresAt: 2_000 });
    const future = createOperation({ operationId: "future", expiresAt: 2_001 });

    await store.put(expired);
    await store.put(future);

    expect(memory.schema).toEqual({
      hasStore: true,
      storeKeyPath: "operationId",
      hasExpiryIndex: true,
      expiryIndexKeyPath: "expiresAt",
      expiryIndexUnique: false,
    });
    // get / listAll は解決済み版数（未設定は 0）を付与して返す。
    await expect(store.get("expired")).resolves.toEqual({ ...expired, revision: 0 });
    await expect(store.get("missing")).resolves.toBeNull();
    await expect(store.listAll()).resolves.toEqual([
      { ...expired, revision: 0 },
      { ...future, revision: 0 },
    ]);
    await expect(store.listExpired(2_000)).resolves.toEqual([expired]);

    const pendingCleanup = {
      recordType: "TAB_CLEANUP" as const,
      operationId: "cleanup",
      tempTabId: 30,
      issueUrl: "https://github.com/octo-org/feedback/issues/42",
      createdAt: 1_000,
      updatedAt: 2_000,
    };
    await store.putTabCleanup(pendingCleanup);
    await expect(store.get("cleanup")).resolves.toBeNull();
    await expect(store.listTabCleanups()).resolves.toEqual([pendingCleanup]);
    await expect(store.cleanupExpired(2_000)).resolves.toBe(1);
    await expect(store.listTabCleanups()).resolves.toEqual([pendingCleanup]);

    await store.delete("expired");
    await store.delete("cleanup");
    await expect(store.get("expired")).resolves.toBeNull();
    await expect(store.get("future")).resolves.toEqual({ ...future, revision: 0 });
  });

  it("cleans expired and malformed records without deleting future records", async () => {
    const memory = createMemoryIndexedDb();
    const store = createRetryOperationStore({
      indexedDB: memory.factory,
      keyRange: memory.keyRange,
      databaseName: "retry-cleanup-test",
    });
    const expired = createOperation({ operationId: "expired", expiresAt: 2_000 });
    const future = createOperation({ operationId: "future", expiresAt: 2_001 });
    await store.put(expired);
    await store.put(future);
    memory.records.set("malformed", {
      operationId: "malformed",
      screenshot: new Blob(["private-image"]),
    });

    await expect(store.cleanupExpired(2_000)).resolves.toBe(2);

    expect(memory.records.has("expired")).toBe(false);
    expect(memory.records.has("malformed")).toBe(false);
    await expect(store.get("future")).resolves.toEqual({ ...future, revision: 0 });
  });

  it("reopens after an unexpected close and after an explicit close", async () => {
    const memory = createMemoryIndexedDb();
    const store = createRetryOperationStore({
      indexedDB: memory.factory,
      keyRange: memory.keyRange,
      databaseName: "retry-reopen-test",
    });
    const operation = createOperation();
    await store.put(operation);

    memory.triggerUnexpectedClose();
    await expect(store.get(operation.operationId)).resolves.toEqual({
      ...operation,
      revision: 0,
    });
    expect(memory.getOpenCount()).toBe(2);

    await store.close();
    await expect(store.get(operation.operationId)).resolves.toEqual({
      ...operation,
      revision: 0,
    });
    expect(memory.getOpenCount()).toBe(3);
  });

  it("waits for commit and leaves no staged write when a transaction aborts", async () => {
    const memory = createMemoryIndexedDb();
    const store = createRetryOperationStore({
      indexedDB: memory.factory,
      keyRange: memory.keyRange,
      databaseName: "retry-abort-test",
    });
    const operation = createOperation({ operationId: "aborted" });

    memory.failNextTransaction();
    await expect(store.put(operation)).rejects.toThrow("Injected transaction failure");

    expect(memory.records.has(operation.operationId)).toBe(false);
    await expect(store.get(operation.operationId)).resolves.toBeNull();
  });

  it("commits putIfRevision only when the expected revision matches", async () => {
    const memory = createMemoryIndexedDb();
    const store = createRetryOperationStore({
      indexedDB: memory.factory,
      keyRange: memory.keyRange,
      databaseName: "retry-put-if-revision-test",
    });
    const operation = createOperation({ operationId: "cas" });
    await store.put(operation);

    // 期待版数 0 で書き込むと版数が 1 に進む。
    await expect(store.putIfRevision(operation, 0)).resolves.toEqual({
      committed: true,
      revision: 1,
    });
    await expect(store.get("cas")).resolves.toMatchObject({ revision: 1 });

    // 古い版数（0）での再書き込みは拒否され、レコードは変わらない。
    await expect(store.putIfRevision(operation, 0)).resolves.toEqual({
      committed: false,
      revision: 0,
    });
    await expect(store.get("cas")).resolves.toMatchObject({ revision: 1 });
  });

  it("deletes with deleteIfRevision only on a revision match", async () => {
    const memory = createMemoryIndexedDb();
    const store = createRetryOperationStore({
      indexedDB: memory.factory,
      keyRange: memory.keyRange,
      databaseName: "retry-delete-if-revision-test",
    });
    const operation = createOperation({ operationId: "cas-delete" });
    await store.put(operation);

    // 版数不一致では削除されない。
    await expect(store.deleteIfRevision("cas-delete", 7)).resolves.toBe(false);
    expect(memory.records.has("cas-delete")).toBe(true);

    // 一致すれば削除される。
    await expect(store.deleteIfRevision("cas-delete", 0)).resolves.toBe(true);
    expect(memory.records.has("cas-delete")).toBe(false);
  });

  it("atomically swaps a record for a TAB_CLEANUP claim on a revision match", async () => {
    const memory = createMemoryIndexedDb();
    const store = createRetryOperationStore({
      indexedDB: memory.factory,
      keyRange: memory.keyRange,
      databaseName: "retry-claim-test",
    });
    const operation = createOperation({ operationId: "claimable" });
    await store.put(operation);
    const cleanup = {
      recordType: "TAB_CLEANUP" as const,
      operationId: "claimable",
      tempTabId: 30,
      issueUrl: "https://github.com/octo-org/feedback/issues/42",
      createdAt: 1_000,
      updatedAt: 2_000,
    };

    // 版数不一致では claim できず、レコードはそのまま。
    await expect(
      store.claimTabCleanup({ operationId: "claimable", expectedRevision: 9, cleanup }),
    ).resolves.toBe(false);
    await expect(store.get("claimable")).resolves.toMatchObject({ revision: 0 });

    // 一致すれば同一トランザクションで operation を消して cleanup を書く。
    await expect(
      store.claimTabCleanup({ operationId: "claimable", expectedRevision: 0, cleanup }),
    ).resolves.toBe(true);
    await expect(store.get("claimable")).resolves.toBeNull();
    await expect(store.listTabCleanups()).resolves.toEqual([cleanup]);
  });

  it("creates only when absent and never overwrites an existing record", async () => {
    const memory = createMemoryIndexedDb();
    const store = createRetryOperationStore({
      indexedDB: memory.factory,
      keyRange: memory.keyRange,
      databaseName: "retry-create-if-absent-test",
    });
    const operation = createOperation({ operationId: "fresh" });

    await expect(store.createIfAbsent(operation)).resolves.toEqual({
      committed: true,
      revision: 1,
    });
    // 既存キーへの再作成は拒否され、既存レコード（revision 1）は不変。
    await expect(
      store.createIfAbsent(createOperation({ operationId: "fresh", captureMode: "freeform" })),
    ).resolves.toEqual({ committed: false, revision: 0 });
    await expect(store.get("fresh")).resolves.toMatchObject({
      revision: 1,
      captureMode: "element",
    });
  });

  it("rejects putIfRevision after deletion to prevent ABA resurrection", async () => {
    const memory = createMemoryIndexedDb();
    const store = createRetryOperationStore({
      indexedDB: memory.factory,
      keyRange: memory.keyRange,
      databaseName: "retry-aba-test",
    });
    const operation = createOperation({ operationId: "aba" });
    // revision 0 のレコードを作り、その後削除する。
    await store.put(operation);
    await store.delete("aba");

    // 欠損レコードへの putIfRevision(…, 0) は「存在＋版数一致」を満たさないので
    // 復活させない（ABA 防止）。deleteIfRevision / claimTabCleanup も同様。
    await expect(store.putIfRevision(operation, 0)).resolves.toEqual({
      committed: false,
      revision: 0,
    });
    await expect(store.get("aba")).resolves.toBeNull();
    await expect(store.deleteIfRevision("aba", 0)).resolves.toBe(false);
    await expect(
      store.claimTabCleanup({
        operationId: "aba",
        expectedRevision: 0,
        cleanup: {
          recordType: "TAB_CLEANUP",
          operationId: "aba",
          tempTabId: 30,
          issueUrl: "https://github.com/octo-org/feedback/issues/42",
          createdAt: 1_000,
          updatedAt: 2_000,
          claimId: "claim:x",
        },
      }),
    ).resolves.toBe(false);
  });

  it("finalizes a claim by claimId: restore rebuilds the operation, complete deletes", async () => {
    const memory = createMemoryIndexedDb();
    const store = createRetryOperationStore({
      indexedDB: memory.factory,
      keyRange: memory.keyRange,
      databaseName: "retry-finalize-test",
    });
    const operation = createOperation({ operationId: "claimed" });
    const cleanup = {
      recordType: "TAB_CLEANUP" as const,
      operationId: "claimed",
      tempTabId: 30,
      issueUrl: "https://github.com/octo-org/feedback/issues/42",
      createdAt: 1_000,
      updatedAt: 2_000,
      claimId: "claim:abc",
      operation,
    };
    await store.put(operation);
    await store.claimTabCleanup({ operationId: "claimed", expectedRevision: 0, cleanup });

    // claimId 不一致では何もしない。
    await expect(
      store.finalizeClaim({ operationId: "claimed", claimId: "wrong", action: "restore" }),
    ).resolves.toBe(false);
    await expect(store.listTabCleanups()).resolves.toHaveLength(1);

    // restore は保持していた元 operation を無傷で復元する。
    await expect(
      store.finalizeClaim({ operationId: "claimed", claimId: "claim:abc", action: "restore" }),
    ).resolves.toBe(true);
    await expect(store.listTabCleanups()).resolves.toEqual([]);
    await expect(store.get("claimed")).resolves.toMatchObject({
      operationId: "claimed",
      phase: "CREATING_ISSUE",
    });

    // 同じ claimId での二度目は、既に cleanup が無いので no-op。
    await expect(
      store.finalizeClaim({ operationId: "claimed", claimId: "claim:abc", action: "complete" }),
    ).resolves.toBe(false);

    // complete は cleanup を削除して復元しない。
    await store.claimTabCleanup({
      operationId: "claimed",
      expectedRevision: revisionOfStored(await store.get("claimed")),
      cleanup: { ...cleanup, claimId: "claim:def" },
    });
    await expect(
      store.finalizeClaim({ operationId: "claimed", claimId: "claim:def", action: "complete" }),
    ).resolves.toBe(true);
    await expect(store.get("claimed")).resolves.toBeNull();
    await expect(store.listTabCleanups()).resolves.toEqual([]);
  });

  it("normalizes a legacy single-screenshot record on read (backward compat)", async () => {
    const memory = createMemoryIndexedDb();
    const store = createRetryOperationStore({
      indexedDB: memory.factory,
      keyRange: memory.keyRange,
      databaseName: "retry-legacy-test",
    });
    // 旧スキーマ（単数 screenshot / attachment）のレコードを直接埋め込む。
    const legacyBlob = new Blob(["png"], { type: "image/png" });
    const attachmentUrl =
      "https://github.com/user-attachments/assets/12345678-1234-1234-1234-123456789abc";
    const base = createOperation({ operationId: "legacy" });
    const { screenshots: _s, ...rest } = base;
    void _s;
    memory.records.set("legacy", {
      ...rest,
      screenshot: legacyBlob,
      phase: "UPDATING_ISSUE",
      submittedForm: undefined,
      issue: { number: 42, url: "https://github.com/octo-org/feedback/issues/42" },
      attachment: { url: attachmentUrl },
    });

    // 読み取りで screenshots[] / attachments[] に正規化される。
    const loaded = await store.get("legacy");
    expect(loaded?.screenshots).toHaveLength(1);
    expect(loaded?.screenshots[0]).toBe(legacyBlob);
    expect(loaded?.phase).toBe("UPDATING_ISSUE");
    expect(loaded?.attachments).toEqual([{ url: attachmentUrl }]);
    // listAll でも同様に正規化される。
    await expect(store.listAll()).resolves.toHaveLength(1);
  });

  it("normalizes a legacy operation nested inside a TAB_CLEANUP claim on restore", async () => {
    const memory = createMemoryIndexedDb();
    const store = createRetryOperationStore({
      indexedDB: memory.factory,
      keyRange: memory.keyRange,
      databaseName: "retry-legacy-claim-test",
    });
    const legacyBlob = new Blob(["png"], { type: "image/png" });
    const base = createOperation({ operationId: "legacy-claim" });
    const { screenshots: _s, ...rest } = base;
    void _s;
    // claim レコード内部に旧スキーマの operation を保持する状態を直接埋め込む。
    memory.records.set("legacy-claim", {
      recordType: "TAB_CLEANUP",
      operationId: "legacy-claim",
      tempTabId: 30,
      issueUrl: "https://github.com/octo-org/feedback/issues/42",
      createdAt: base.createdAt,
      updatedAt: 2_000,
      claimId: "claim:legacy",
      operation: {
        ...rest,
        screenshot: legacyBlob,
        phase: "ATTACHING_IMAGE",
        submittedForm: undefined,
        issue: { number: 42, url: "https://github.com/octo-org/feedback/issues/42" },
      },
    });

    // restore すると、内部 operation が新スキーマへ正規化されて復元される。
    await expect(
      store.finalizeClaim({
        operationId: "legacy-claim",
        claimId: "claim:legacy",
        action: "restore",
      }),
    ).resolves.toBe(true);
    const restored = await store.get("legacy-claim");
    expect(restored?.screenshots?.[0]).toBe(legacyBlob);
    expect(restored?.phase).toBe("ATTACHING_IMAGE");
  });

  it("lets a legacy record flow through get -> putIfRevision -> claim -> finalize without spurious conflicts", async () => {
    const memory = createMemoryIndexedDb();
    const store = createRetryOperationStore({
      indexedDB: memory.factory,
      keyRange: memory.keyRange,
      databaseName: "retry-legacy-cas-test",
    });
    // 旧スキーマ（単数 screenshot・revision 無し）の ATTACHING_IMAGE レコード。
    const legacyBlob = new Blob(["png"], { type: "image/png" });
    const issue = { number: 42, url: "https://github.com/octo-org/feedback/issues/42" };
    const base = createOperation({ operationId: "legacy-cas" });
    const { screenshots: _s, ...rest } = base;
    void _s;
    memory.records.set("legacy-cas", {
      ...rest,
      screenshot: legacyBlob,
      phase: "ATTACHING_IMAGE",
      submittedForm: undefined,
      issue,
      // 旧 ATTACHING_IMAGE は attachment 無し（進捗 0 相当）。
    });

    // get は revision 0 の新スキーマとして読める。
    const loaded = await store.get("legacy-cas");
    expect(loaded?.revision).toBe(0);
    expect(loaded?.phase).toBe("ATTACHING_IMAGE");

    // 旧レコードでも版数 0 で putIfRevision が成功し、新スキーマへ in-place 昇格。
    const attached = {
      ...rest,
      screenshots: [legacyBlob],
      phase: "UPDATING_ISSUE" as const,
      submittedForm: undefined,
      issue,
      attachments: [
        {
          url: "https://github.com/user-attachments/assets/12345678-1234-1234-1234-123456789abc",
        },
      ],
    };
    const put = await store.putIfRevision(attached, 0);
    expect(put).toEqual({ committed: true, revision: 1 });
    const stored = memory.records.get("legacy-cas") as Record<string, unknown>;
    expect(Array.isArray(stored.screenshots)).toBe(true);
    expect("screenshot" in stored).toBe(false);

    // claim も版数一致（1）で成功する。
    const claimed = await store.claimTabCleanup({
      operationId: "legacy-cas",
      expectedRevision: 1,
      cleanup: {
        recordType: "TAB_CLEANUP",
        operationId: "legacy-cas",
        tempTabId: 30,
        issueUrl: issue.url,
        createdAt: base.createdAt,
        updatedAt: 2_000,
        claimId: "claim:legacy",
      },
    });
    expect(claimed).toBe(true);
    // finalize(complete) で cleanup を削除できる。
    await expect(
      store.finalizeClaim({
        operationId: "legacy-cas",
        claimId: "claim:legacy",
        action: "complete",
      }),
    ).resolves.toBe(true);
    await expect(store.get("legacy-cas")).resolves.toBeNull();
  });
});

function revisionOfStored(operation: { revision: number } | null): number {
  return operation?.revision ?? 0;
}
