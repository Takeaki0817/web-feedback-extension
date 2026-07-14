import {
  assertPendingTabCleanup,
  assertRetryOperation,
  type CreatingIssueRetryOperation,
  isPendingTabCleanup,
  isRetryOperation,
  selectExpiredRetryOperations,
} from "./retry-store";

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

function createUncheckedOperation(
  overrides: Record<string, unknown> = {},
): unknown {
  return { ...createOperation(), ...overrides };
}

describe("retry operation schema", () => {
  it("accepts each valid phase and its required recovery data", () => {
    const creating = createOperation();
    const attaching = {
      ...createOperation(),
      phase: "ATTACHING_IMAGE",
      submittedForm: undefined,
      issue: { number: 42, url: "https://github.com/octo-org/feedback/issues/42" },
      attachments: [],
      tempTabId: 30,
    } as const;
    const updating = {
      ...createOperation(),
      phase: "UPDATING_ISSUE",
      submittedForm: undefined,
      issue: { number: 42, url: "https://github.com/octo-org/feedback/issues/42" },
      attachments: [
        {
          url: "https://github.com/user-attachments/assets/12345678-1234-1234-1234-123456789abc",
        },
      ],
    } as const;

    expect(isRetryOperation(creating)).toBe(true);
    expect(isRetryOperation(attaching)).toBe(true);
    expect(isRetryOperation(updating)).toBe(true);
    expect(
      isRetryOperation({
        ...attaching,
        issue: { number: 42, url: "https://github.com/OCTO-ORG/Feedback/issues/42" },
      }),
    ).toBe(true);
  });

  it("accepts multiple screenshots with partial and complete attachment progress", () => {
    const base = createOperation();
    const twoShots = [
      new Blob(["a"], { type: "image/png" }),
      new Blob(["b"], { type: "image/png" }),
    ];
    const url = "https://github.com/user-attachments/assets/12345678-1234-1234-1234-123456789abc";
    // 2 枚中 1 枚まで添付済み（進捗 1 < 2）は ATTACHING_IMAGE として妥当。
    const partial = {
      ...base,
      screenshots: twoShots,
      phase: "ATTACHING_IMAGE",
      submittedForm: undefined,
      issue: { number: 42, url: "https://github.com/octo-org/feedback/issues/42" },
      attachments: [{ url }],
    } as const;
    // 2 枚全て添付済み（進捗 2 === 2）は UPDATING_ISSUE として妥当。
    const complete = {
      ...base,
      screenshots: twoShots,
      phase: "UPDATING_ISSUE",
      submittedForm: undefined,
      issue: { number: 42, url: "https://github.com/octo-org/feedback/issues/42" },
      attachments: [{ url }, { url }],
    } as const;

    expect(isRetryOperation(partial)).toBe(true);
    expect(isRetryOperation(complete)).toBe(true);
    // 進捗が全枚数に達した ATTACHING_IMAGE は不正（UPDATING_ISSUE で表すべき）。
    expect(isRetryOperation({ ...partial, attachments: [{ url }, { url }] })).toBe(false);
    // UPDATING_ISSUE なのに枚数不足は不正。
    expect(isRetryOperation({ ...complete, attachments: [{ url }] })).toBe(false);
    // 4 枚は上限超過で不正。
    expect(
      isRetryOperation({
        ...base,
        screenshots: [...twoShots, twoShots[0], twoShots[1]],
      }),
    ).toBe(false);
  });

  it("rejects phase records missing data needed for the next retry", () => {
    expect(
      isRetryOperation(createUncheckedOperation({ phase: "ATTACHING_IMAGE" })),
    ).toBe(false);
    expect(
      isRetryOperation(
        createUncheckedOperation({
          phase: "UPDATING_ISSUE",
          issue: { number: 42, url: "https://github.com/octo-org/feedback/issues/42" },
        }),
      ),
    ).toBe(false);
  });

  it("rejects malformed metadata and timestamp ordering", () => {
    expect(isRetryOperation(createUncheckedOperation({ operationId: "" }))).toBe(false);
    expect(isRetryOperation(createUncheckedOperation({ updatedAt: 900 }))).toBe(false);
    expect(isRetryOperation(createUncheckedOperation({ expiresAt: Number.NaN }))).toBe(
      false,
    );
    expect(
      isRetryOperation(
        createUncheckedOperation({
          repo: { owner: "octo-org/child", repo: "feedback" },
        }),
      ),
    ).toBe(false);
  });

  it("rejects forged issue and attachment URLs", () => {
    expect(
      isRetryOperation({
        ...createOperation(),
        phase: "ATTACHING_IMAGE",
        submittedForm: undefined,
        issue: { number: 42, url: "https://example.com/issues/42" },
      }),
    ).toBe(false);
    expect(
      isRetryOperation({
        ...createOperation(),
        phase: "UPDATING_ISSUE",
        submittedForm: undefined,
        issue: { number: 42, url: "https://github.com/octo-org/feedback/issues/42" },
        attachments: [{ url: "https://example.com/user-attachments/assets/1234567890123456" }],
      }),
    ).toBe(false);
  });

  it("throws at persistence boundaries for invalid values", () => {
    expect(() => assertRetryOperation({ operationId: "invalid" })).toThrow(
      "Invalid retry operation",
    );
  });
});

describe("pending tab cleanup schema", () => {
  const cleanup = {
    recordType: "TAB_CLEANUP",
    operationId: "operation-1",
    tempTabId: 30,
    issueUrl: "https://github.com/octo-org/feedback/issues/42",
    createdAt: 1_000,
    updatedAt: 2_000,
  } as const;

  it("accepts only minimal cleanup ownership records for GitHub Issues", () => {
    expect(isPendingTabCleanup(cleanup)).toBe(true);
    expect(isPendingTabCleanup({ ...cleanup, issueUrl: "https://example.com/issues/42" })).toBe(
      false,
    );
    expect(isPendingTabCleanup({ ...cleanup, updatedAt: 999 })).toBe(false);
    expect(isPendingTabCleanup({ ...cleanup, screenshot: new Blob(["png"]) })).toBe(false);
  });

  it("throws before persisting an invalid cleanup record", () => {
    expect(() => assertPendingTabCleanup({ ...cleanup, tempTabId: -1 })).toThrow(
      "Invalid pending tab cleanup",
    );
  });
});

describe("expired retry operation selection", () => {
  it("includes records expiring exactly at now and preserves future records", () => {
    const expired = createOperation({ operationId: "expired", expiresAt: 1_500 });
    const boundary = createOperation({ operationId: "boundary", expiresAt: 2_000 });
    const future = createOperation({ operationId: "future", expiresAt: 2_001 });

    expect(selectExpiredRetryOperations([future, boundary, expired], 2_000)).toEqual([
      boundary,
      expired,
    ]);
  });

  it("rejects invalid cleanup timestamps", () => {
    expect(() => selectExpiredRetryOperations([], Number.NaN)).toThrow("now must be");
  });
});
