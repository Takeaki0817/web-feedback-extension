import {
  closeExpectedIssueTab,
  isExpectedIssuePage,
  uploadScreenshotInInactiveTab,
  type UploadScreenshotDependencies,
} from "./tabs";

describe("GitHub temporary tab ownership", () => {
  const expected = "https://github.com/Octo-Org/Feedback/issues/42";

  it("accepts only the same GitHub Issue path", () => {
    expect(isExpectedIssuePage(`${expected}?notification_referrer_id=1#issue`, expected)).toBe(true);
    expect(
      isExpectedIssuePage("https://github.com/octo-org/feedback/issues/42", expected),
    ).toBe(true);
    expect(isExpectedIssuePage("https://github.com/octo-org/feedback/issues/43", expected)).toBe(
      false,
    );
    expect(isExpectedIssuePage("https://example.com/Octo-Org/Feedback/issues/42", expected)).toBe(
      false,
    );
  });

  it("rejects missing and malformed URLs", () => {
    expect(isExpectedIssuePage(undefined, expected)).toBe(false);
    expect(isExpectedIssuePage("not-a-url", expected)).toBe(false);
  });

  it("closes an owned Issue tab but preserves a user-navigated tab", async () => {
    const removed: number[] = [];
    const removeTab = (tabId: number) => {
      removed.push(tabId);
      return Promise.resolve();
    };

    await closeExpectedIssueTab({
      tabId: 1,
      expectedUrl: expected,
      getTab: () => Promise.resolve({ id: 1, url: expected } as chrome.tabs.Tab),
      removeTab,
    });
    await closeExpectedIssueTab({
      tabId: 2,
      expectedUrl: expected,
      getTab: () =>
        Promise.resolve({ id: 2, url: "https://github.com/octo-org/other" } as chrome.tabs.Tab),
      removeTab,
    });

    expect(removed).toEqual([1]);
  });
});

describe("inactive GitHub attachment tab cleanup", () => {
  const issueUrl = "https://github.com/octo-org/feedback/issues/42";
  const attachmentUrl =
    "https://github.com/user-attachments/assets/12345678-1234-1234-1234-123456789abc";

  function createDependencies(closeResult: boolean): UploadScreenshotDependencies {
    return {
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
          attachmentUrl,
        }),
      closeTab: () => Promise.resolve(closeResult),
    };
  }

  it("returns the attachment URL only after its owned tab closes", async () => {
    await expect(
      uploadScreenshotInInactiveTab(
        {
          issueUrl,
          sourceWindowId: 20,
          operationId: "operation-1",
          expectedLogin: "octocat",
          dataUrl: "data:image/png;base64,cG5n",
          timeoutMs: 1_000,
        },
        createDependencies(true),
      ),
    ).resolves.toEqual({ attachmentUrl });
  });

  it("returns the attachment URL and reports the orphan tab id when it cannot be closed", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      // The orphan tab id must be handed back for the caller to persist.
      await expect(
        uploadScreenshotInInactiveTab(
          {
            issueUrl,
            sourceWindowId: 20,
            operationId: "operation-1",
            expectedLogin: "octocat",
            dataUrl: "data:image/png;base64,cG5n",
            timeoutMs: 1_000,
          },
          createDependencies(false),
        ),
      ).resolves.toEqual({ attachmentUrl, orphanTabId: 30 });
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
    }
  });

  it("fails retryably when upload fails and the owned tab cannot be closed", async () => {
    const dependencies: UploadScreenshotDependencies = {
      ...createDependencies(false),
      sendToAdapter: (_tabId, message) =>
        Promise.resolve({
          type: "GITHUB_ATTACHMENT_UPLOAD_RESULT",
          operationId: message.operationId,
          ok: false,
          error: { code: "GITHUB_ATTACHMENT_TIMEOUT", message: "timed out" },
        }),
    };

    await expect(
      uploadScreenshotInInactiveTab(
        {
          issueUrl,
          sourceWindowId: 20,
          operationId: "operation-1",
          expectedLogin: "octocat",
          dataUrl: "data:image/png;base64,cG5n",
          timeoutMs: 1_000,
        },
        dependencies,
      ),
    ).rejects.toMatchObject({
      code: "GITHUB_ATTACHMENT_FAILED",
      retryable: true,
      issueUrl,
    });
  });

  it("rejects a malformed successful adapter response after closing the tab", async () => {
    let closeCount = 0;
    const dependencies: UploadScreenshotDependencies = {
      ...createDependencies(true),
      sendToAdapter: (_tabId, message) =>
        Promise.resolve({
          type: "GITHUB_ATTACHMENT_UPLOAD_RESULT",
          operationId: message.operationId,
          ok: true,
        }),
      closeTab: () => {
        closeCount += 1;
        return Promise.resolve(true);
      },
    };

    await expect(
      uploadScreenshotInInactiveTab(
        {
          issueUrl,
          sourceWindowId: 20,
          operationId: "operation-1",
          expectedLogin: "octocat",
          dataUrl: "data:image/png;base64,cG5n",
          timeoutMs: 1_000,
        },
        dependencies,
      ),
    ).rejects.toMatchObject({
      code: "GITHUB_ATTACHMENT_FAILED",
      retryable: true,
      issueUrl,
    });
    expect(closeCount).toBe(1);
  });
});
