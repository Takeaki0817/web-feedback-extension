import {
  isCaptureArea,
  isExtensionRequest,
  isIssueKind,
  isPageContext,
  isReportFormInput,
} from "./validation";

describe("contract validation", () => {
  it("accepts only supported issue kinds", () => {
    expect(isIssueKind("Bug")).toBe(true);
    expect(isIssueKind("chore")).toBe(false);
  });

  it("rejects an invalid capture rectangle", () => {
    expect(
      isCaptureArea({
        mode: "element",
        x: 0,
        y: 0,
        width: 0,
        height: 20,
        viewport: { width: 100, height: 100 },
      }),
    ).toBe(false);
  });

  it("accepts a valid capture request", () => {
    expect(
      isExtensionRequest({
        type: "CAPTURE_REQUEST",
        operationId: "operation-1",
        area: {
          mode: "freeform",
          x: 1,
          y: 2,
          width: 3,
          height: 4,
          viewport: { width: 100, height: 100 },
        },
        page: {
          url: "https://example.com/path",
          title: "Example",
          origin: "https://example.com",
          browser: "Chrome",
          viewport: { width: 100, height: 100 },
          devicePixelRatio: 2,
        },
      }),
    ).toBe(true);
  });

  it("rejects a page identity whose URL and origin differ", () => {
    expect(
      isExtensionRequest({
        type: "CAPTURE_REQUEST",
        operationId: "operation-1",
        area: {
          mode: "element",
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          viewport: { width: 1280, height: 720 },
        },
        page: {
          url: "https://evil.example/path",
          title: "Page",
          origin: "https://app.example.com",
          browser: "Chrome 120",
          viewport: { width: 1280, height: 720 },
          devicePixelRatio: 2,
        },
      }),
    ).toBe(false);
  });

  it("rejects oversized report input at the message boundary", () => {
    expect(
      isExtensionRequest({
        type: "SUBMIT_REPORT",
        operationId: "operation-1",
        form: {
          kind: "Bug",
          description: "x".repeat(2_001),
          notes: "",
          repository: "octo-org/feedback",
          title: "[Bug] Report",
        },
        page: {
          url: "https://app.example.com/path",
          title: "Page",
          origin: "https://app.example.com",
          browser: "Chrome 120",
          viewport: { width: 1280, height: 720 },
          devicePixelRatio: 2,
        },
        area: {
          mode: "element",
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          viewport: { width: 1280, height: 720 },
        },
        screenshotDataUrls: ["data:image/png;base64,AA=="],
      }),
    ).toBe(false);
  });

  it("accepts 1..3 screenshots and rejects 0 or 4 at the SUBMIT boundary", () => {
    const png = "data:image/png;base64,AA==";
    const submitWith = (screenshotDataUrls: unknown) =>
      isExtensionRequest({
        type: "SUBMIT_REPORT",
        operationId: "operation-1",
        form: {
          kind: "Bug",
          description: "説明",
          notes: "",
          repository: "octo-org/feedback",
          title: "[Bug] Report",
        },
        page: {
          url: "https://app.example.com/path",
          title: "Page",
          origin: "https://app.example.com",
          browser: "Chrome 120",
          viewport: { width: 1280, height: 720 },
          devicePixelRatio: 2,
        },
        area: {
          mode: "element",
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          viewport: { width: 1280, height: 720 },
        },
        screenshotDataUrls,
      });

    // 枚数境界（1〜3 受理・0/4 拒否・非配列拒否）。
    expect(submitWith([png])).toBe(true);
    expect(submitWith([png, png])).toBe(true);
    expect(submitWith([png, png, png])).toBe(true);
    expect(submitWith([])).toBe(false);
    expect(submitWith([png, png, png, png])).toBe(false);
    expect(submitWith(png)).toBe(false);
    expect(submitWith([png, 123])).toBe(false);
  });

  it("validates page and form boundaries independently", () => {
    expect(isPageContext(null)).toBe(false);
    expect(
      isPageContext({
        url: "not-a-url",
        origin: "https://app.example.com",
        title: "Page",
        browser: "Chrome",
        viewport: { width: 1, height: 1 },
        devicePixelRatio: 1,
      }),
    ).toBe(false);
    expect(
      isReportFormInput({
        kind: "UI",
        description: "Misaligned",
        notes: "",
        repository: "octo-org/feedback",
        title: "[UI] Misaligned",
      }),
    ).toBe(true);
    // Owners must start with an alphanumeric; a leading hyphen is rejected,
    // matching the shared owner/repo pattern used across the extension.
    expect(
      isReportFormInput({
        kind: "UI",
        description: "Misaligned",
        notes: "",
        repository: "-octo/feedback",
        title: "[UI] Misaligned",
      }),
    ).toBe(false);
  });

  it("accepts every non-report message contract and rejects unknown messages", () => {
    const form = {
      kind: "Bug",
      description: "Save does not work",
      notes: "",
      repository: "octo-org/feedback",
      title: "[Bug] Save does not work",
    };
    const messages = [
      { type: "RETRY_REPORT", operationId: "operation-1", form },
      { type: "DISCARD_REPORT", operationId: "operation-1" },
      { type: "GET_PAGE_SETTINGS", url: "https://app.example.com/docs/a" },
      { type: "OPEN_OPTIONS" },
      { type: "GITHUB_AUTH_START" },
      { type: "GITHUB_AUTH_STATUS" },
      { type: "GITHUB_LOGOUT" },
      { type: "GITHUB_AUTH_POLL", deviceCode: "device-code", interval: 5 },
      { type: "VALIDATE_REPOSITORY", repository: "octo-org/feedback" },
    ];
    expect(messages.every((message) => isExtensionRequest(message))).toBe(true);
    expect(isExtensionRequest({ type: "UNKNOWN" })).toBe(false);
    expect(isExtensionRequest(null)).toBe(false);
    expect(isExtensionRequest({ type: "RETRY_REPORT", operationId: "operation-1" })).toBe(false);
  });
});
