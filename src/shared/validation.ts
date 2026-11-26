import {
  ISSUE_KINDS,
  type CaptureArea,
  type ExtensionRequest,
  type IssueKind,
  type PageContext,
  type ReportFormInput,
} from "./contracts";
import { OWNER_REPO_PATTERN } from "./github-repository";
import { MAX_SCREENSHOTS } from "./data-url";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function hasSupportedPageIdentity(value: Record<string, unknown>): boolean {
  if (typeof value.url !== "string" || typeof value.origin !== "string") {
    return false;
  }
  try {
    const url = new URL(value.url);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.origin === value.origin
    );
  } catch {
    return false;
  }
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function isIssueKind(value: unknown): value is IssueKind {
  return typeof value === "string" && ISSUE_KINDS.includes(value as IssueKind);
}

export function isCaptureArea(value: unknown): value is CaptureArea {
  if (!isRecord(value) || !isRecord(value.viewport)) {
    return false;
  }

  return (
    (value.mode === "element" || value.mode === "freeform") &&
    isFiniteNumber(value.x) &&
    isFiniteNumber(value.y) &&
    isFiniteNumber(value.width) &&
    isFiniteNumber(value.height) &&
    value.width > 0 &&
    value.height > 0 &&
    isFiniteNumber(value.viewport.width) &&
    isFiniteNumber(value.viewport.height) &&
    value.viewport.width > 0 &&
    value.viewport.height > 0 &&
    value.viewport.width <= 100_000 &&
    value.viewport.height <= 100_000
  );
}

export function isPageContext(value: unknown): value is PageContext {
  if (!isRecord(value) || !isRecord(value.viewport)) {
    return false;
  }

  return (
    hasSupportedPageIdentity(value) &&
    typeof value.url === "string" &&
    value.url.length <= 8_192 &&
    typeof value.title === "string" &&
    value.title.length > 0 &&
    value.title.length <= 300 &&
    typeof value.browser === "string" &&
    value.browser.length > 0 &&
    value.browser.length <= 100 &&
    isFiniteNumber(value.viewport.width) &&
    isFiniteNumber(value.viewport.height) &&
    value.viewport.width > 0 &&
    value.viewport.height > 0 &&
    isFiniteNumber(value.devicePixelRatio) &&
    value.devicePixelRatio > 0 &&
    value.devicePixelRatio <= 100
  );
}

export function isReportFormInput(value: unknown): value is ReportFormInput {
  return (
    isRecord(value) &&
    isIssueKind(value.kind) &&
    typeof value.description === "string" &&
    value.description.trim().length > 0 &&
    value.description.length <= 2_000 &&
    typeof value.notes === "string" &&
    value.notes.length <= 2_000 &&
    typeof value.repository === "string" &&
    OWNER_REPO_PATTERN.test(value.repository) &&
    typeof value.title === "string" &&
    value.title.trim().length > 0 &&
    value.title.length <= 120
  );
}

export function isExtensionRequest(value: unknown): value is ExtensionRequest {
  if (!isRecord(value) || typeof value.type !== "string") {
    return false;
  }

  switch (value.type) {
    case "CAPTURE_REQUEST":
      return (
        typeof value.operationId === "string" &&
        /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value.operationId) &&
        isCaptureArea(value.area) &&
        isPageContext(value.page)
      );
    case "SUBMIT_REPORT":
      return (
        typeof value.operationId === "string" &&
        /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value.operationId) &&
        isReportFormInput(value.form) &&
        isPageContext(value.page) &&
        isCaptureArea(value.area) &&
        Array.isArray(value.screenshotDataUrls) &&
        value.screenshotDataUrls.length >= 1 &&
        value.screenshotDataUrls.length <= MAX_SCREENSHOTS &&
        value.screenshotDataUrls.every((entry) => typeof entry === "string")
      );
    case "RETRY_REPORT":
      return (
        typeof value.operationId === "string" &&
        /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value.operationId) &&
        isReportFormInput(value.form)
      );
    case "DISCARD_REPORT":
      return (
        typeof value.operationId === "string" &&
        /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value.operationId)
      );
    case "GET_PAGE_SETTINGS":
      return isHttpUrl(value.url);
    case "OPEN_OPTIONS":
    case "GITHUB_AUTH_START":
    case "GITHUB_AUTH_STATUS":
    case "GITHUB_LOGOUT":
      return true;
    case "GITHUB_AUTH_POLL":
      return typeof value.deviceCode === "string" && isFiniteNumber(value.interval);
    case "VALIDATE_REPOSITORY":
      return typeof value.repository === "string";
    default:
      return false;
  }
}
