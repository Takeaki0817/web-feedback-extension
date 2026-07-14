import {
  ISSUE_TYPES,
  SCREENSHOT_MARKER_END,
  SCREENSHOT_MARKER_START,
  createOperationIdMarker,
  createScreenshotBlock,
  generateIssueBody,
  generateIssueTitle,
  replaceScreenshotUrl,
  replaceScreenshotUrls,
  resolveIssueLabels,
} from "./issue";

describe("issue types and title generation", () => {
  it("defines the four fixed issue types", () => {
    expect(ISSUE_TYPES).toEqual(["Bug", "UI", "Content", "Improvement"]);
  });

  it("uses the first sentence of the description", () => {
    expect(generateIssueTitle("Bug", "保存できません。再現率は100%です。")).toBe(
      "[Bug] 保存できません。",
    );
    expect(generateIssueTitle("UI", "Button overlaps. More details follow.")).toBe(
      "[UI] Button overlaps.",
    );
  });

  it("uses only the first line and normalizes whitespace", () => {
    expect(generateIssueTitle("Content", "  誤字が  あります\n詳しい説明  ")).toBe(
      "[Content] 誤字が あります",
    );
  });

  it("truncates long titles including the prefix and ellipsis", () => {
    expect(generateIssueTitle("Improvement", "0123456789", 12)).toBe("[Improvemen…");
    expect(generateIssueTitle("Bug", "long", 1)).toBe("…");
  });

  it("rejects empty content and invalid maximum lengths", () => {
    expect(() => generateIssueTitle("Bug", "  ")).toThrow("description must not be empty");
    expect(() => generateIssueTitle("Bug", "text", 0)).toThrow(RangeError);
    expect(() => generateIssueTitle("Bug", "text", 1.5)).toThrow(RangeError);
  });
});

describe("issue markers and body generation", () => {
  it("creates the fixed screenshot marker block", () => {
    expect(createScreenshotBlock()).toBe(
      [
        SCREENSHOT_MARKER_START,
        "![Screenshot](SCREENSHOT_URL)",
        SCREENSHOT_MARKER_END,
      ].join("\n"),
    );
  });

  it("creates a hidden operation id marker", () => {
    expect(createOperationIdMarker("operation-123:retry_1")).toBe(
      "<!-- web-feedback-extension:operation-id operation-123:retry_1 -->",
    );
  });

  it("rejects values that could break marker formatting", () => {
    expect(() => createScreenshotBlock("https://example.test/a\nmalicious")).toThrow(
      "imageUrl must be a single line",
    );
    expect(() => createOperationIdMarker("operation --> injected")).toThrow(
      "operationId contains unsupported characters",
    );
  });

  it("generates the fixed body sections in order", () => {
    const body = generateIssueBody({
      description: "送信ボタンが反応しません。",
      note: "ログイン後に再現します。",
      pageUrl: "https://example.test/form",
      pageTitle: "入力フォーム",
      browser: "Chrome 140",
      viewport: { width: 1440, height: 900 },
      captureMode: "element",
      operationId: "op-123",
    });
    const expectedParts = [
      "送信ボタンが反応しません。",
      "## 補足",
      "ログイン後に再現します。",
      "## 対象ページ",
      "- URL: https://example.test/form",
      "- Title: 入力フォーム",
      "## 環境",
      "- Browser: Chrome 140",
      "- Viewport: 1440 × 900 CSS px",
      "- Capture: element",
      SCREENSHOT_MARKER_START,
      "<!-- web-feedback-extension:operation-id op-123 -->",
    ];

    expectedParts.reduce((previousIndex, part) => {
      const index = body.indexOf(part);
      expect(index).toBeGreaterThan(previousIndex);
      return index;
    }, -1);
  });

  it("omits the optional note section when it is blank", () => {
    const body = generateIssueBody({
      description: "表示が崩れます",
      note: "  ",
      pageUrl: "https://example.test",
      pageTitle: "Example",
      browser: "Chrome",
      viewport: { width: 800, height: 600 },
      captureMode: "freeform",
      operationId: "op-1",
    });

    expect(body).not.toContain("## 補足");
  });

  it("rejects missing required body values and invalid viewports", () => {
    const validInput = {
      description: "説明",
      pageUrl: "https://example.test",
      pageTitle: "Example",
      browser: "Chrome",
      viewport: { width: 800, height: 600 },
      captureMode: "element" as const,
      operationId: "op-1",
    };

    expect(() => generateIssueBody({ ...validInput, pageUrl: " " })).toThrow(
      "pageUrl must not be empty",
    );
    expect(() => generateIssueBody({ ...validInput, pageTitle: " " })).toThrow(
      "pageTitle must not be empty",
    );
    expect(() => generateIssueBody({ ...validInput, browser: " " })).toThrow(
      "browser must not be empty",
    );
    expect(() =>
      generateIssueBody({ ...validInput, viewport: { width: 0, height: 600 } }),
    ).toThrow(RangeError);
  });
});

describe("replaceScreenshotUrl", () => {
  const body = [
    "Outside placeholder: SCREENSHOT_URL",
    createScreenshotBlock(),
    "Footer",
  ].join("\n\n");

  it("replaces only the content inside the screenshot markers", () => {
    const replaced = replaceScreenshotUrl(body, "https://github.test/user-attachments/asset.png");

    expect(replaced).toContain("Outside placeholder: SCREENSHOT_URL");
    expect(replaced).toContain(
      "![Screenshot](https://github.test/user-attachments/asset.png)",
    );
    expect(replaced).not.toContain("![Screenshot](SCREENSHOT_URL)");
  });

  it("can replace an already populated screenshot on retry", () => {
    const first = replaceScreenshotUrl(body, "https://github.test/first.png");
    const second = replaceScreenshotUrl(first, "https://github.test/second.png");

    expect(second).not.toContain("first.png");
    expect(second).toContain("second.png");
  });

  it("fails safely when markers are missing or duplicated", () => {
    expect(() => replaceScreenshotUrl("no marker", "https://github.test/a.png")).toThrow(
      "screenshot marker block was not found",
    );
    expect(() =>
      replaceScreenshotUrl(
        `${createScreenshotBlock()}\n${createScreenshotBlock()}`,
        "https://github.test/a.png",
      ),
    ).toThrow("multiple screenshot marker blocks were found");
  });
});

describe("multiple screenshot blocks", () => {
  it("emits indexed marker blocks for a multi-screenshot body", () => {
    const body = generateIssueBody({
      description: "複数枚の指摘",
      pageUrl: "https://example.test",
      pageTitle: "Example",
      browser: "Chrome",
      viewport: { width: 800, height: 600 },
      captureMode: "element",
      operationId: "op-1",
      screenshotCount: 3,
    });
    // 1 枚目は従来の非インデックスマーカー（後方互換）。
    expect(body).toContain(SCREENSHOT_MARKER_START);
    // 2・3 枚目はインデックス付きマーカー。
    expect(body).toContain("<!-- web-feedback-extension:screenshot:1 -->");
    expect(body).toContain("<!-- web-feedback-extension:screenshot:2 -->");
    expect(body).toContain("![Screenshot 2](SCREENSHOT_URL)");
    expect(body).toContain("![Screenshot 3](SCREENSHOT_URL)");
  });

  it("rejects an out-of-range screenshot count", () => {
    const input = {
      description: "d",
      pageUrl: "https://example.test",
      pageTitle: "Example",
      browser: "Chrome",
      viewport: { width: 800, height: 600 },
      captureMode: "element" as const,
      operationId: "op-1",
    };
    expect(() => generateIssueBody({ ...input, screenshotCount: 0 })).toThrow(RangeError);
    expect(() => generateIssueBody({ ...input, screenshotCount: 4 })).toThrow(RangeError);
  });

  it("replaces each indexed block independently and tolerates partial progress", () => {
    const body = generateIssueBody({
      description: "d",
      pageUrl: "https://example.test",
      pageTitle: "Example",
      browser: "Chrome",
      viewport: { width: 800, height: 600 },
      captureMode: "element",
      operationId: "op-1",
      screenshotCount: 3,
    });
    // 2 枚目だけ先に埋める（途中まで）。他はプレースホルダのまま。
    const partial = replaceScreenshotUrl(body, "https://github.test/second.png", 1);
    expect(partial).toContain("![Screenshot 2](https://github.test/second.png)");
    expect(partial).toContain("![Screenshot](SCREENSHOT_URL)");

    // 全枚数を一括で埋める。
    const filled = replaceScreenshotUrls(partial, [
      "https://github.test/a.png",
      "https://github.test/b.png",
      "https://github.test/c.png",
    ]);
    expect(filled).toContain("![Screenshot](https://github.test/a.png)");
    expect(filled).toContain("![Screenshot 2](https://github.test/b.png)");
    expect(filled).toContain("![Screenshot 3](https://github.test/c.png)");
    expect(filled).not.toContain("SCREENSHOT_URL");
  });

  it("rejects an out-of-range index and an over-limit url list", () => {
    expect(() => createScreenshotBlock("https://github.test/a.png", 3)).toThrow(RangeError);
    expect(() => replaceScreenshotUrl("body", "https://github.test/a.png", -1)).toThrow(
      RangeError,
    );
    expect(() =>
      replaceScreenshotUrls("body", [
        "https://github.test/a.png",
        "https://github.test/b.png",
        "https://github.test/c.png",
        "https://github.test/d.png",
      ]),
    ).toThrow(RangeError);
  });
});

describe("resolveIssueLabels", () => {
  const mappings = {
    Bug: "type: bug",
    UI: "UI",
  };

  it("returns the canonical name of an existing label", () => {
    expect(resolveIssueLabels("Bug", mappings, ["Type: Bug", "UI"])).toEqual({
      labels: ["Type: Bug"],
      warning: null,
    });
  });

  it("does not invent a label when no mapping is configured", () => {
    expect(resolveIssueLabels("Content", mappings, ["Content"])).toEqual({
      labels: [],
      warning: {
        code: "LABEL_MAPPING_NOT_CONFIGURED",
        issueType: "Content",
      },
    });
  });

  it("warns without blocking when the configured label does not exist", () => {
    expect(resolveIssueLabels("UI", mappings, ["bug"])).toEqual({
      labels: [],
      warning: {
        code: "LABEL_NOT_FOUND",
        issueType: "UI",
        configuredLabel: "UI",
      },
    });
  });
});
