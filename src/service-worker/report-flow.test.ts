import { createOperationIdMarker, createScreenshotBlock } from "../domain";
import type { GithubIssue } from "../github/github-api";
import type {
  CreatingIssueRetryOperation,
  PendingTabCleanup,
  RetryOperation,
  RetryOperationStore,
} from "../platform/retry-store";
import {
  uploadScreenshotInInactiveTab,
  type UploadScreenshotDependencies,
} from "../platform/tabs";
import { ExtensionError } from "../shared/errors";
import {
  createIssueBody,
  createIssueTitle,
  orphanTabCleanupId,
  processRetryOperation,
} from "./report-flow";

function createOperation(): CreatingIssueRetryOperation {
  return {
    operationId: "operation-1",
    phase: "CREATING_ISSUE",
    screenshots: [new Blob(["png"], { type: "image/png" })],
    source: { tabId: 10, windowId: 20, documentId: "document-1", frameId: 0 },
    repo: { owner: "octo-org", repo: "feedback" },
    form: {
      kind: "Bug",
      description: "Save does not work",
      notes: "Observed twice",
      repository: "octo-org/feedback",
      title: "[Bug] Save does not work",
    },
    submittedForm: {
      kind: "Bug",
      description: "Save does not work",
      notes: "Observed twice",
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
    createdAt: 1_000,
    updatedAt: 1_000,
    expiresAt: 2_000,
  };
}

function createStore() {
  const puts: RetryOperation[] = [];
  const deletes: string[] = [];
  const tabCleanups: PendingTabCleanup[] = [];
  // report-flow は各境界を putIfRevision で永続化する。単一 operation を逐次
  // 処理する経路なので、期待版数の一致を素直に追跡し、書き込みごとに +1 する。
  let revision = 0;
  // processRetryOperation は「既に作成済みの operation」を処理する前提なので、
  // レコードは存在するものとして扱う（createIfAbsent は SW 入口の話）。
  const store: RetryOperationStore = {
    put(operation) {
      puts.push(operation);
      return Promise.resolve();
    },
    putTabCleanup(cleanup) {
      tabCleanups.push(cleanup);
      return Promise.resolve();
    },
    createIfAbsent(operation) {
      puts.push(operation);
      revision += 1;
      return Promise.resolve({ committed: true, revision });
    },
    finalizeClaim() {
      return Promise.resolve(true);
    },
    putIfRevision(operation, expectedRevision) {
      if (expectedRevision !== revision) {
        return Promise.resolve({ committed: false, revision });
      }
      puts.push(operation);
      revision += 1;
      return Promise.resolve({ committed: true, revision });
    },
    deleteIfRevision(operationId, expectedRevision) {
      if (expectedRevision !== revision) return Promise.resolve(false);
      deletes.push(operationId);
      return Promise.resolve(true);
    },
    claimTabCleanup(input) {
      if (input.expectedRevision !== revision) return Promise.resolve(false);
      tabCleanups.push(input.cleanup);
      return Promise.resolve(true);
    },
    get() {
      return Promise.resolve(null);
    },
    delete(operationId) {
      deletes.push(operationId);
      return Promise.resolve();
    },
    listAll() {
      return Promise.resolve([]);
    },
    listTabCleanups() {
      return Promise.resolve([]);
    },
    listExpired() {
      return Promise.resolve([]);
    },
    cleanupExpired() {
      return Promise.resolve(0);
    },
    close() {
      return Promise.resolve();
    },
  };
  return { store, puts, deletes, tabCleanups };
}

function createIssue(
  body = `${createScreenshotBlock()}\n\n${createOperationIdMarker("operation-1")}`,
  labels: string[] = ["bug"],
  title = "[Bug] Save does not work",
): GithubIssue {
  return {
    number: 42,
    title,
    htmlUrl: "https://github.com/octo-org/feedback/issues/42",
    apiUrl: "https://api.github.com/repos/octo-org/feedback/issues/42",
    body,
    labels,
  };
}

describe("orphanTabCleanupId", () => {
  it("produces a unique, validation-conforming key each call", () => {
    const first = orphanTabCleanupId();
    const second = orphanTabCleanupId();
    expect(first).not.toBe(second);
    expect(first).toMatch(/^orphan-tab:/u);
    // Must satisfy the operationId validation pattern used across the store.
    expect(first).toMatch(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u);
  });
});

function attachmentUrl(index: number): string {
  const hex = String(index).repeat(4);
  return `https://github.com/user-attachments/assets/${hex}5678-1234-1234-1234-123456789abc`;
}

function baseApi() {
  return {
    getViewer: () => Promise.resolve({ login: "octocat" }),
    findIssueByOperationMarker: () => Promise.resolve(null),
    getIssue: () => Promise.resolve(createIssue()),
    listLabels: () => Promise.resolve(["bug"]),
    createIssue: (_repository: unknown, input: { body: string }) =>
      Promise.resolve(createIssue(input.body)),
    updateIssue: (_repository: unknown, _number: unknown, input: { body: string }) =>
      Promise.resolve(createIssue(input.body)),
    updateIssueBody: (_repository: unknown, _number: unknown, body: string) =>
      Promise.resolve(createIssue(body)),
  };
}

describe("processRetryOperation multi-screenshot", () => {
  it("uploads every screenshot in order and embeds all URLs into the body", async () => {
    const { store, puts, deletes } = createStore();
    // 各 blob を固有の dataURL に対応づけ、撮影順が保たれることを厳密に検証する。
    const shotA = new Blob(["a"], { type: "image/png" });
    const shotB = new Blob(["b"], { type: "image/png" });
    const shotC = new Blob(["c"], { type: "image/png" });
    const dataUrlByBlob = new Map<Blob, string>([
      [shotA, "data:image/png;base64,QQ=="],
      [shotB, "data:image/png;base64,Qg=="],
      [shotC, "data:image/png;base64,Qw=="],
    ]);
    const operation: CreatingIssueRetryOperation = {
      ...createOperation(),
      screenshots: [shotA, shotB, shotC],
    };
    const uploadedDataUrls: string[] = [];
    let uploadCount = 0;
    let finalBody = "";

    const result = await processRetryOperation({
      operation,
      store,
      token: "token",
      dependencies: {
        now: () => 5_000,
        api: {
          ...baseApi(),
          // 本文には枚数ぶんのプレースホルダが入る。getIssue はそれを返す。
          getIssue: () => Promise.resolve(createIssue(createIssueBody(operation))),
          updateIssueBody: (_repository, _number, body) => {
            finalBody = body;
            return Promise.resolve(createIssue(body));
          },
        },
        // blob ごとに固有の dataURL を返す（撮影順どおり別画像が渡ることを示す）。
        blobToDataUrl: (blob) => Promise.resolve(dataUrlByBlob.get(blob) ?? "unknown"),
        uploadScreenshot: async (input) => {
          uploadedDataUrls.push(input.dataUrl);
          const url = attachmentUrl(uploadCount + 1);
          uploadCount += 1;
          await input.onTabCreated?.(30 + uploadCount);
          await input.onAttachmentUrl?.(url, 30 + uploadCount);
          return { attachmentUrl: url };
        },
      },
    });

    expect(result).toMatchObject({ ok: true });
    // 撮影順どおり a→b→c の dataURL がアップロードされる（順序を厳密検証）。
    expect(uploadedDataUrls).toEqual([
      "data:image/png;base64,QQ==",
      "data:image/png;base64,Qg==",
      "data:image/png;base64,Qw==",
    ]);
    // 本文に 3 枚分の URL が、それぞれのインデックス付きブロックへ順に入る。
    const first = finalBody.indexOf(attachmentUrl(1));
    const second = finalBody.indexOf(attachmentUrl(2));
    const third = finalBody.indexOf(attachmentUrl(3));
    expect(first).toBeGreaterThanOrEqual(0);
    expect(second).toBeGreaterThan(first);
    expect(third).toBeGreaterThan(second);
    // 進捗が 3 に達したら UPDATING_ISSUE、最後に元キーを delete。
    expect(puts.some((op) => op.phase === "UPDATING_ISSUE")).toBe(true);
    expect(deletes).toEqual(["operation-1"]);
  });

  it("resumes from partial progress and only uploads the remaining screenshots", async () => {
    const { store } = createStore();
    // 2 枚中 1 枚まで添付済みの ATTACHING_IMAGE から再開する。
    const operation: RetryOperation = {
      ...createOperation(),
      screenshots: [
        new Blob(["a"], { type: "image/png" }),
        new Blob(["b"], { type: "image/png" }),
      ],
      phase: "ATTACHING_IMAGE",
      submittedForm: undefined,
      issue: { number: 42, url: createIssue().htmlUrl },
      attachments: [{ url: attachmentUrl(1) }],
    };
    let uploadCount = 0;
    let finalBody = "";

    const result = await processRetryOperation({
      operation,
      store,
      token: "token",
      dependencies: {
        now: () => 5_000,
        api: {
          ...baseApi(),
          getIssue: () =>
            Promise.resolve(createIssue(createIssueBody(operation))),
          updateIssueBody: (_repository, _number, body) => {
            finalBody = body;
            return Promise.resolve(createIssue(body));
          },
        },
        blobToDataUrl: () => Promise.resolve("data:image/png;base64,Yg=="),
        uploadScreenshot: async (input) => {
          uploadCount += 1;
          const url = attachmentUrl(2);
          await input.onTabCreated?.(31);
          await input.onAttachmentUrl?.(url, 31);
          return { attachmentUrl: url };
        },
      },
    });

    expect(result).toMatchObject({ ok: true });
    // 残り 1 枚だけアップロードした（既添付の 1 枚は再アップロードしない）。
    expect(uploadCount).toBe(1);
    // 本文には両方の URL が入る。
    expect(finalBody).toContain(attachmentUrl(1));
    expect(finalBody).toContain(attachmentUrl(2));
  });
});

describe("processRetryOperation", () => {
  it("persists each boundary and deletes the retry record only after body update", async () => {
    const { store, puts, deletes } = createStore();
    const updatedBodies: string[] = [];

    const result = await processRetryOperation({
      operation: createOperation(),
      store,
      token: "token",
      dependencies: {
        now: () => 5_000,
        api: {
          getViewer: () => Promise.resolve({ login: "octocat" }),
          findIssueByOperationMarker: () => Promise.resolve(null),
          getIssue: () => Promise.resolve(createIssue()),
          listLabels: () => Promise.resolve(["bug"]),
          createIssue: (_repository, input) => Promise.resolve(createIssue(input.body)),
          updateIssue: (_repository, _number, input) =>
            Promise.resolve(createIssue(input.body)),
          updateIssueBody: (_repository, _number, body) => {
            updatedBodies.push(body);
            return Promise.resolve(createIssue(body));
          },
        },
        blobToDataUrl: () => Promise.resolve("data:image/png;base64,cG5n"),
        uploadScreenshot: async (input) => {
          await input.onTabCreated?.(30);
          const attachmentUrl =
            "https://github.com/user-attachments/assets/12345678-1234-1234-1234-123456789abc";
          // 実挙動どおり、close 前にチェックポイントを発火する。
          await input.onAttachmentUrl?.(attachmentUrl, 30);
          return { attachmentUrl };
        },
      },
    });

    expect(result).toMatchObject({ ok: true, issueUrl: createIssue().htmlUrl });
    // 先頭は lease 取得の CREATING_ISSUE 書き込み。以降 create → ATTACHING（初回
    // と onTabCreated）→ onAttachmentUrl チェックポイント（UPDATING_ISSUE+tab）→
    // tempTabId を落とした UPDATING_ISSUE。
    expect(puts.map((operation) => operation.phase)).toEqual([
      "CREATING_ISSUE",
      "CREATING_ISSUE",
      "ATTACHING_IMAGE",
      "ATTACHING_IMAGE",
      "UPDATING_ISSUE",
      "UPDATING_ISSUE",
    ]);
    // チェックポイントは tempTabId 付き、最終は tempTabId 無し。
    const updatingPuts = puts.filter((operation) => operation.phase === "UPDATING_ISSUE");
    expect(updatingPuts[0]?.tempTabId).toBe(30);
    expect(updatingPuts[1]?.tempTabId).toBeUndefined();
    expect(updatedBodies[0]).toContain("user-attachments/assets/");
    expect(deletes).toEqual(["operation-1"]);
  });

  it("persists an orphan tab cleanup under an independent key when the tab cannot be closed", async () => {
    const { store, deletes, tabCleanups } = createStore();

    const result = await processRetryOperation({
      operation: createOperation(),
      store,
      token: "token",
      dependencies: {
        now: () => 5_000,
        api: {
          getViewer: () => Promise.resolve({ login: "octocat" }),
          findIssueByOperationMarker: () => Promise.resolve(null),
          getIssue: () => Promise.resolve(createIssue()),
          listLabels: () => Promise.resolve(["bug"]),
          createIssue: (_repository, input) => Promise.resolve(createIssue(input.body)),
          updateIssue: (_repository, _number, input) => Promise.resolve(createIssue(input.body)),
          updateIssueBody: (_repository, _number, body) => Promise.resolve(createIssue(body)),
        },
        blobToDataUrl: () => Promise.resolve("data:image/png;base64,cG5n"),
        uploadScreenshot: async (input) => {
          await input.onTabCreated?.(30);
          // The tab could not be closed after a successful attachment: the
          // orphan tab id is reported back for the caller to persist.
          return {
            attachmentUrl:
              "https://github.com/user-attachments/assets/12345678-1234-1234-1234-123456789abc",
            orphanTabId: 30,
          };
        },
      },
    });

    expect(result).toMatchObject({ ok: true });
    const cleanup = tabCleanups[0] as PendingTabCleanup;
    expect(cleanup).toMatchObject({
      recordType: "TAB_CLEANUP",
      tempTabId: 30,
      issueUrl: createIssue().htmlUrl,
    });
    // The orphan cleanup key is a fresh unique id, never the original operation
    // id, so the success-path delete of the original key leaves it intact for
    // periodic recovery.
    expect(cleanup.operationId).toMatch(/^orphan-tab:/u);
    expect(cleanup.operationId).not.toBe("operation-1");
    expect(deletes).toEqual(["operation-1"]);
  });

  it("recovers an already-created issue without creating a duplicate", async () => {
    const { store } = createStore();
    let createCount = 0;
    let searchedCreator = "";

    await processRetryOperation({
      operation: createOperation(),
      store,
      token: "token",
      dependencies: {
        api: {
          getViewer: () => Promise.resolve({ login: "octocat" }),
          findIssueByOperationMarker: (_repository, _marker, creator) => {
            searchedCreator = creator;
            return Promise.resolve(createIssue());
          },
          getIssue: () => Promise.resolve(createIssue()),
          listLabels: () => Promise.resolve([]),
          createIssue: () => {
            createCount += 1;
            return Promise.resolve(createIssue());
          },
          updateIssue: (_repository, _number, input) =>
            Promise.resolve(createIssue(input.body)),
          updateIssueBody: (_repository, _number, body) => Promise.resolve(createIssue(body)),
        },
        blobToDataUrl: () => Promise.resolve("data:image/png;base64,cG5n"),
        uploadScreenshot: () =>
          Promise.resolve({
            attachmentUrl:
              "https://github.com/user-attachments/assets/12345678-1234-1234-1234-123456789abc",
          }),
      },
    });

    expect(createCount).toBe(0);
    expect(searchedCreator).toBe("octocat");
  });

  it("stops safely instead of patching an edited form into a recovered Issue", async () => {
    const { store } = createStore();
    const original = createOperation();
    const operation: CreatingIssueRetryOperation = {
      ...original,
      form: {
        ...original.form,
        description: "Updated after the Worker stopped",
        title: "[Bug] Updated after the Worker stopped",
      },
    };
    const submittedOperation = { ...operation, form: operation.submittedForm };
    const remoteIssue = createIssue(
      createIssueBody(submittedOperation),
      ["bug"],
      createIssueTitle(submittedOperation),
    );
    let updateCount = 0;

    await expect(
      processRetryOperation({
        operation,
        store,
        token: "token",
        dependencies: {
          api: {
            getViewer: () => Promise.resolve({ login: "octocat" }),
            findIssueByOperationMarker: () => Promise.resolve(remoteIssue),
            getIssue: () => Promise.resolve(remoteIssue),
            listLabels: () => Promise.resolve(["bug"]),
            createIssue: () => Promise.reject(new Error("must not create a duplicate")),
            updateIssue: () => {
              updateCount += 1;
              return Promise.resolve(remoteIssue);
            },
            updateIssueBody: () => {
              updateCount += 1;
              return Promise.resolve(remoteIssue);
            },
          },
        },
      }),
    ).rejects.toMatchObject({ code: "CONFIGURATION_ERROR", issueUrl: remoteIssue.htmlUrl });

    expect(updateCount).toBe(0);
  });

  it("does not overwrite a manually edited recovered Issue", async () => {
    const { store } = createStore();
    const original = createOperation();
    const operation: CreatingIssueRetryOperation = {
      ...original,
      form: { ...original.form, description: "Locally changed" },
    };
    let updateCount = 0;

    await expect(
      processRetryOperation({
        operation,
        store,
        token: "token",
        dependencies: {
          api: {
            getViewer: () => Promise.resolve({ login: "octocat" }),
            findIssueByOperationMarker: () =>
              Promise.resolve(createIssue("Manual GitHub edit", ["bug"], "Manual title")),
            getIssue: () => Promise.resolve(createIssue()),
            listLabels: () => Promise.resolve(["bug"]),
            createIssue: () => Promise.resolve(createIssue()),
            updateIssue: () => {
              updateCount += 1;
              return Promise.resolve(createIssue());
            },
            updateIssueBody: (_repository, _number, body) => Promise.resolve(createIssue(body)),
          },
        },
      }),
    ).rejects.toMatchObject({ code: "CONFIGURATION_ERROR", issueUrl: createIssue().htmlUrl });
    expect(updateCount).toBe(0);
  });

  it("keeps the created issue and returns its URL after attachment failure", async () => {
    const { store, puts, deletes } = createStore();

    await expect(
      processRetryOperation({
        operation: createOperation(),
        store,
        token: "token",
        dependencies: {
          api: {
            getViewer: () => Promise.resolve({ login: "octocat" }),
            findIssueByOperationMarker: () => Promise.resolve(null),
            getIssue: () => Promise.resolve(createIssue()),
            listLabels: () => Promise.resolve(["bug"]),
            createIssue: () => Promise.resolve(createIssue()),
            updateIssue: (_repository, _number, input) =>
              Promise.resolve(createIssue(input.body)),
            updateIssueBody: (_repository, _number, body) => Promise.resolve(createIssue(body)),
          },
          blobToDataUrl: () => Promise.resolve("data:image/png;base64,cG5n"),
          uploadScreenshot: async (input) => {
            await input.onTabCreated?.(30);
            throw new ExtensionError("GITHUB_ATTACHMENT_TIMEOUT", "timeout", {
              retryable: true,
            });
          },
        },
      }),
    ).rejects.toMatchObject({
      code: "GITHUB_ATTACHMENT_TIMEOUT",
      retryable: true,
      issueUrl: createIssue().htmlUrl,
    });

    expect(puts.at(-1)?.phase).toBe("ATTACHING_IMAGE");
    expect(puts.at(-1)?.tempTabId).toBe(30);
    expect(deletes).toEqual([]);
  });

  it("preserves GitHub-side body edits while replacing only the screenshot block", async () => {
    const { store } = createStore();
    const operation: RetryOperation = {
      ...createOperation(),
      phase: "UPDATING_ISSUE",
      submittedForm: undefined,
      issue: { number: 42, url: createIssue().htmlUrl },
      attachments: [
        {
          url: "https://github.com/user-attachments/assets/12345678-1234-1234-1234-123456789abc",
        },
      ],
    };
    const currentBody = `Manual edit\n\n${createScreenshotBlock()}\n\n${createOperationIdMarker("operation-1")}`;
    let updatedBody = "";

    await processRetryOperation({
      operation,
      store,
      token: "token",
      dependencies: {
        api: {
          getViewer: () => Promise.resolve({ login: "octocat" }),
          findIssueByOperationMarker: () => Promise.resolve(null),
          getIssue: () => Promise.resolve(createIssue(currentBody)),
          listLabels: () => Promise.resolve(["bug"]),
          createIssue: () => Promise.resolve(createIssue()),
          updateIssue: (_repository, _number, input) =>
            Promise.resolve(createIssue(input.body)),
          updateIssueBody: (_repository, _number, body) => {
            updatedBody = body;
            return Promise.resolve(createIssue(body));
          },
        },
      },
    });

    expect(updatedBody).toContain("Manual edit");
    expect(updatedBody).toContain("user-attachments/assets/");
  });

  it("does not overwrite a current Issue body whose operation marker was removed", async () => {
    const { store } = createStore();
    const operation: RetryOperation = {
      ...createOperation(),
      phase: "UPDATING_ISSUE",
      submittedForm: undefined,
      issue: { number: 42, url: createIssue().htmlUrl },
      attachments: [
        {
          url: "https://github.com/user-attachments/assets/12345678-1234-1234-1234-123456789abc",
        },
      ],
    };
    const issueUrl = operation.issue.url;
    let updateCount = 0;

    await expect(
      processRetryOperation({
        operation,
        store,
        token: "token",
        dependencies: {
          api: {
            getViewer: () => Promise.resolve({ login: "octocat" }),
            findIssueByOperationMarker: () => Promise.resolve(null),
            getIssue: () => Promise.resolve(createIssue(`${createScreenshotBlock()}\n\nManual body`)),
            listLabels: () => Promise.resolve(["bug"]),
            createIssue: () => Promise.resolve(createIssue()),
            updateIssue: (_repository, _number, input) =>
              Promise.resolve(createIssue(input.body)),
            updateIssueBody: () => {
              updateCount += 1;
              return Promise.resolve(createIssue());
            },
          },
        },
      }),
    ).rejects.toMatchObject({ code: "ISSUE_UPDATE_FAILED", issueUrl });
    expect(updateCount).toBe(0);
  });

  it("warns when GitHub silently drops a requested label", async () => {
    const { store } = createStore();
    const result = await processRetryOperation({
      operation: createOperation(),
      store,
      token: "token",
      dependencies: {
        api: {
          getViewer: () => Promise.resolve({ login: "octocat" }),
          findIssueByOperationMarker: () => Promise.resolve(null),
          getIssue: () => Promise.resolve(createIssue()),
          listLabels: () => Promise.resolve(["bug"]),
          createIssue: (_repository, input) => Promise.resolve(createIssue(input.body, [])),
          updateIssue: (_repository, _number, input) =>
            Promise.resolve(createIssue(input.body, [])),
          updateIssueBody: (_repository, _number, body) => Promise.resolve(createIssue(body, [])),
        },
        blobToDataUrl: () => Promise.resolve("data:image/png;base64,cG5n"),
        uploadScreenshot: () =>
          Promise.resolve({
            attachmentUrl:
              "https://github.com/user-attachments/assets/12345678-1234-1234-1234-123456789abc",
          }),
      },
    });

    expect(result.warnings).toContain(
      "設定したGitHubラベルを付与できませんでした。ラベル名またはpush権限を確認してください。",
    );
  });

  it("does not create an Issue when repository labels cannot be fully determined", async () => {
    const { store } = createStore();
    let createCount = 0;

    await expect(
      processRetryOperation({
        operation: createOperation(),
        store,
        token: "token",
        dependencies: {
          api: {
            getViewer: () => Promise.resolve({ login: "octocat" }),
            findIssueByOperationMarker: () => Promise.resolve(null),
            getIssue: () => Promise.resolve(createIssue()),
            listLabels: () =>
              Promise.reject(
                new ExtensionError("GITHUB_API_ERROR", "label scan bound reached", {
                  retryable: true,
                }),
              ),
            createIssue: () => {
              createCount += 1;
              return Promise.resolve(createIssue());
            },
            updateIssue: (_repository, _number, input) =>
              Promise.resolve(createIssue(input.body)),
            updateIssueBody: (_repository, _number, body) => Promise.resolve(createIssue(body)),
          },
        },
      }),
    ).rejects.toMatchObject({ code: "GITHUB_API_ERROR", retryable: true });

    expect(createCount).toBe(0);
  });

  const ATTACHMENT_URL =
    "https://github.com/user-attachments/assets/12345678-1234-1234-1234-123456789abc";

  it("acquires the processing lease before any GitHub API or tab work", async () => {
    // lease 取得（最初の CAS）が競合で失敗したら、getViewer など GitHub API を
    // 一切呼ばずに retryable 中断すること。
    const base = createStore();
    const store: RetryOperationStore = {
      ...base.store,
      // 版数不一致を常に返して lease 取得を失敗させる。
      putIfRevision: (_operation, expectedRevision) =>
        Promise.resolve({ committed: false, revision: expectedRevision }),
    };
    let viewerCalls = 0;

    await expect(
      processRetryOperation({
        operation: createOperation(),
        store,
        token: "token",
        dependencies: {
          now: () => 5_000,
          api: {
            ...baseApi(),
            getViewer: () => {
              viewerCalls += 1;
              return Promise.resolve({ login: "octocat" });
            },
          },
          uploadScreenshot: () => Promise.reject(new Error("must not upload")),
        },
      }),
    ).rejects.toMatchObject({ code: "RETRY_RECORD_CONFLICT", retryable: true });

    expect(viewerCalls).toBe(0);
  });

  it("keeps the composer tab open and does not rewind when the checkpoint persist fails", async () => {
    // 実 close 経路（uploadScreenshotInInactiveTab）を通す。onAttachmentUrl の
    // チェックポイント保存が失敗しても、タブは実際に閉じられ、report は
    // ATTACHING_IMAGE へ巻き戻さず retryable 中断すること（URL 取得済みの三重苦
    // ＝checkpoint 失敗→close→巻き戻し を避ける）を検証する。
    const issueUrl = createIssue().htmlUrl;
    const base = createStore();
    let failCheckpoint = true;
    const store: RetryOperationStore = {
      ...base.store,
      putIfRevision: (operation, expectedRevision) => {
        if (
          operation.phase === "UPDATING_ISSUE" &&
          operation.tempTabId !== undefined &&
          failCheckpoint
        ) {
          failCheckpoint = false;
          return Promise.resolve({ committed: false, revision: expectedRevision });
        }
        return base.store.putIfRevision(operation, expectedRevision);
      },
    };

    let closeCount = 0;
    const uploadDependencies: UploadScreenshotDependencies = {
      createTab: () =>
        Promise.resolve({ id: 30, url: issueUrl, status: "complete" } as chrome.tabs.Tab),
      waitForComplete: () =>
        Promise.resolve({ id: 30, url: issueUrl, status: "complete" } as chrome.tabs.Tab),
      executeAdapter: () => Promise.resolve(),
      sendToAdapter: (_tabId, message) =>
        Promise.resolve({
          type: "GITHUB_ATTACHMENT_UPLOAD_RESULT",
          operationId: message.operationId,
          ok: true,
          attachmentUrl: ATTACHMENT_URL,
        }),
      closeTab: () => {
        closeCount += 1;
        return Promise.resolve(true);
      },
    };

    await expect(
      processRetryOperation({
        operation: createOperation(),
        store,
        token: "token",
        dependencies: {
          now: () => 5_000,
          api: baseApi(),
          blobToDataUrl: () => Promise.resolve("data:image/png;base64,cG5n"),
          // 実装本体を通し、チェックポイント発火・実 close 経路を再現する。
          uploadScreenshot: (input) => uploadScreenshotInInactiveTab(input, uploadDependencies),
        },
      }),
    ).rejects.toMatchObject({ retryable: true });

    // checkpoint 失敗時はタブを閉じない（close→次回再アップロードの連鎖を断つ）。
    // composer を開いたまま残し、回収の余地を確保する。
    expect(closeCount).toBe(0);
    // 巻き戻していない: checkpoint 失敗後に ATTACHING_IMAGE を書き戻していない。
    // 最後に永続化されたのは onTabCreated 時点の ATTACHING_IMAGE(tempTabId=30)。
    const attachingWrites = base.puts.filter((op) => op.phase === "ATTACHING_IMAGE");
    // 期待: CREATING→ATTACHING(初回)→ATTACHING(onTabCreated) の2回のみ。checkpoint
    // 失敗後に「URL を捨てた ATTACHING_IMAGE の巻き戻し put」が増えていないこと。
    expect(attachingWrites).toHaveLength(2);
    // 成功扱いの delete も行われていない（再試行余地を残す）。
    expect(base.deletes).toEqual([]);
  });

  it("surfaces a putTabCleanup failure for an orphan tab instead of swallowing it", async () => {
    // 添付成功後、孤児タブの TAB_CLEANUP 永続化が失敗する境界を注入する。
    const base = createStore();
    const store: RetryOperationStore = {
      ...base.store,
      putTabCleanup: () => Promise.reject(new Error("cleanup persist failed")),
    };

    await expect(
      processRetryOperation({
        operation: createOperation(),
        store,
        token: "token",
        dependencies: {
          now: () => 5_000,
          api: baseApi(),
          blobToDataUrl: () => Promise.resolve("data:image/png;base64,cG5n"),
          uploadScreenshot: async (input) => {
            await input.onTabCreated?.(30);
            await input.onAttachmentUrl?.(ATTACHMENT_URL, 30);
            // タブを閉じられず孤児タブ ID を返す。
            return { attachmentUrl: ATTACHMENT_URL, orphanTabId: 30 };
          },
        },
      }),
    ).rejects.toThrow("cleanup persist failed");
  });
});
