import { normalizeViewport, type CaptureMode, type Viewport } from "./capture";
import { MAX_SCREENSHOTS } from "../shared/data-url";

export { MAX_SCREENSHOTS };
export const ISSUE_TYPES = ["Bug", "UI", "Content", "Improvement"] as const;
export const MAX_ISSUE_TITLE_LENGTH = 120;
export const SCREENSHOT_MARKER_START = "<!-- web-feedback-extension:screenshot -->";
export const SCREENSHOT_MARKER_END = "<!-- /web-feedback-extension:screenshot -->";
export const SCREENSHOT_PLACEHOLDER = "SCREENSHOT_URL";

function indexedScreenshotMarkers(index: number): { start: string; end: string } {
  // index 0 の 1 枚目は従来の非インデックスマーカーを使い、既存の Issue 本文・
  // 単数フローとの後方互換を保つ。2 枚目以降のみインデックス付きにする。
  if (index === 0) {
    return { start: SCREENSHOT_MARKER_START, end: SCREENSHOT_MARKER_END };
  }
  return {
    start: `<!-- web-feedback-extension:screenshot:${index} -->`,
    end: `<!-- /web-feedback-extension:screenshot:${index} -->`,
  };
}

export type IssueType = (typeof ISSUE_TYPES)[number];
export type IssueLabelMappings = Readonly<Partial<Record<IssueType, string>>>;

export type LabelResolutionWarning = Readonly<
  | {
      code: "LABEL_MAPPING_NOT_CONFIGURED";
      issueType: IssueType;
    }
  | {
      code: "LABEL_NOT_FOUND";
      issueType: IssueType;
      configuredLabel: string;
    }
>;

export type LabelResolution = Readonly<{
  labels: readonly string[];
  warning: LabelResolutionWarning | null;
}>;

export type IssueBodyInput = Readonly<{
  description: string;
  note?: string;
  pageUrl: string;
  pageTitle: string;
  browser: string;
  viewport: Viewport;
  captureMode: CaptureMode;
  operationId: string;
  /** 埋め込むキャプチャ枚数（1〜MAX_SCREENSHOTS）。既定は 1。 */
  screenshotCount?: number;
}>;

function requireText(value: string, name: string): string {
  const normalized = value.trim();

  if (!normalized) {
    throw new Error(`${name} must not be empty`);
  }

  return normalized;
}

function firstSentence(value: string): string {
  const firstLine = value.split(/\r?\n/u)[0] ?? "";
  const sentenceEnd = /[。！？]|[.!?](?=\s|$)/u.exec(firstLine);
  const sentence = sentenceEnd
    ? firstLine.slice(0, sentenceEnd.index + sentenceEnd[0].length)
    : firstLine;

  return sentence.replace(/\s+/gu, " ").trim();
}

function truncate(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }

  if (maxLength === 1) {
    return "…";
  }

  return `${value.slice(0, maxLength - 1).trimEnd()}…`;
}

export function generateIssueTitle(
  issueType: IssueType,
  description: string,
  maxLength = MAX_ISSUE_TITLE_LENGTH,
): string {
  if (!Number.isInteger(maxLength) || maxLength <= 0) {
    throw new RangeError("maxLength must be a positive integer");
  }

  const summary = firstSentence(requireText(description, "description"));
  return truncate(`[${issueType}] ${summary}`, maxLength);
}

export function createScreenshotBlock(
  imageUrl = SCREENSHOT_PLACEHOLDER,
  index = 0,
): string {
  const normalizedUrl = requireText(imageUrl, "imageUrl");

  if (/\r|\n/u.test(normalizedUrl)) {
    throw new Error("imageUrl must be a single line");
  }
  assertScreenshotIndex(index);

  const { start, end } = indexedScreenshotMarkers(index);
  const alt = index === 0 ? "Screenshot" : `Screenshot ${index + 1}`;
  return [start, `![${alt}](${normalizedUrl})`, end].join("\n");
}

function assertScreenshotIndex(index: number): void {
  if (!Number.isInteger(index) || index < 0 || index >= MAX_SCREENSHOTS) {
    throw new RangeError(`screenshot index must be an integer in [0, ${MAX_SCREENSHOTS})`);
  }
}

function assertScreenshotCount(count: number): void {
  if (!Number.isInteger(count) || count < 1 || count > MAX_SCREENSHOTS) {
    throw new RangeError(`screenshot count must be an integer in [1, ${MAX_SCREENSHOTS}]`);
  }
}

export function createOperationIdMarker(operationId: string): string {
  const normalizedOperationId = requireText(operationId, "operationId");

  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(normalizedOperationId)) {
    throw new Error("operationId contains unsupported characters");
  }

  return `<!-- web-feedback-extension:operation-id ${normalizedOperationId} -->`;
}

export function generateIssueBody(input: IssueBodyInput): string {
  const description = requireText(input.description, "description");
  const pageUrl = requireText(input.pageUrl, "pageUrl");
  const pageTitle = requireText(input.pageTitle, "pageTitle");
  const browser = requireText(input.browser, "browser");
  const viewport = normalizeViewport(input.viewport);
  const screenshotCount = input.screenshotCount ?? 1;
  assertScreenshotCount(screenshotCount);
  const screenshotBlocks = Array.from({ length: screenshotCount }, (_unused, index) =>
    createScreenshotBlock(SCREENSHOT_PLACEHOLDER, index),
  );
  const sections = [
    description,
    ...(input.note?.trim()
      ? [`## 補足\n\n${input.note.trim()}`]
      : []),
    ["## 対象ページ", `- URL: ${pageUrl}`, `- Title: ${pageTitle}`].join("\n\n"),
    [
      "## 環境",
      `- Browser: ${browser}`,
      `- Viewport: ${viewport.width} × ${viewport.height} CSS px`,
      `- Capture: ${input.captureMode}`,
    ].join("\n\n"),
    ...screenshotBlocks,
    createOperationIdMarker(input.operationId),
  ];

  return sections.join("\n\n");
}

export function replaceScreenshotUrl(body: string, imageUrl: string, index = 0): string {
  assertScreenshotIndex(index);
  const { start: markerStartToken, end: markerEndToken } = indexedScreenshotMarkers(index);
  const replacement = createScreenshotBlock(imageUrl, index);
  const markerStart = body.indexOf(markerStartToken);
  const markerEnd = body.indexOf(
    markerEndToken,
    markerStart + markerStartToken.length,
  );

  if (markerStart < 0 || markerEnd < 0) {
    throw new Error("screenshot marker block was not found");
  }

  const duplicateStart = body.indexOf(
    markerStartToken,
    markerStart + markerStartToken.length,
  );

  if (duplicateStart >= 0) {
    throw new Error("multiple screenshot marker blocks were found");
  }

  return `${body.slice(0, markerStart)}${replacement}${body.slice(
    markerEnd + markerEndToken.length,
  )}`;
}

/**
 * 複数キャプチャの URL を、それぞれの index 付きマーカーブロックへ順に埋め込む。
 * urls[0] は 1 枚目（非インデックスマーカー）、以降 index 付きへ。各ブロックは
 * 単一置換なので、途中まで（未添付分は SCREENSHOT_URL のまま）でも安全。
 */
export function replaceScreenshotUrls(body: string, imageUrls: readonly string[]): string {
  assertScreenshotCount(imageUrls.length);
  return imageUrls.reduce(
    (currentBody, url, index) => replaceScreenshotUrl(currentBody, url, index),
    body,
  );
}

export function resolveIssueLabels(
  issueType: IssueType,
  mappings: IssueLabelMappings,
  existingLabels: readonly string[],
): LabelResolution {
  const configuredLabel = mappings[issueType]?.trim();

  if (!configuredLabel) {
    return {
      labels: [],
      warning: {
        code: "LABEL_MAPPING_NOT_CONFIGURED",
        issueType,
      },
    };
  }

  const matchedLabel = existingLabels.find(
    (label) => label.trim().toLowerCase() === configuredLabel.toLowerCase(),
  );

  if (!matchedLabel) {
    return {
      labels: [],
      warning: {
        code: "LABEL_NOT_FOUND",
        issueType,
        configuredLabel,
      },
    };
  }

  return {
    labels: [matchedLabel],
    warning: null,
  };
}
