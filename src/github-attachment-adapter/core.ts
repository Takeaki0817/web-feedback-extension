import {
  ATTACHMENT_ERROR_CODES,
  GITHUB_ATTACHMENT_UPLOAD,
  type AttachmentErrorCode,
} from "./constants";
import type { GithubAttachmentUploadMessage } from "../shared/contracts";
import { MAX_SCREENSHOT_BLOB_BYTES } from "../shared/data-url";

const ATTACHMENT_URL_PATTERN =
  /https:\/\/github\.com\/user-attachments\/assets\/[A-Za-z0-9_-]+/g;
const MAX_FILE_NAME_LENGTH = 255;
const MAX_OPERATION_ID_LENGTH = 128;
const MAX_TIMEOUT_MS = 120_000;
const MIN_ATTACHMENT_ID_LENGTH = 16;
const MIN_TIMEOUT_MS = 250;
const SUPPORTED_IMAGE_TYPES = new Set([
  "image/avif",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

export type GithubAttachmentUploadRequest = GithubAttachmentUploadMessage;

export type UploadSnapshotEvaluation =
  | { status: "pending"; uploadSeen: boolean }
  | { status: "success"; attachmentUrl: string; uploadSeen: boolean }
  | { status: "url-not-found"; uploadSeen: true };

export class AttachmentError extends Error {
  readonly code: AttachmentErrorCode;

  constructor(code: AttachmentErrorCode, message: string) {
    super(message);
    this.name = "AttachmentError";
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function isGithubAttachmentUploadMessage(value: unknown): boolean {
  return isRecord(value) && value.type === GITHUB_ATTACHMENT_UPLOAD;
}

export function parseGithubAttachmentUploadRequest(
  value: unknown,
): GithubAttachmentUploadRequest | null {
  if (!isGithubAttachmentUploadMessage(value) || !isRecord(value)) {
    return null;
  }

  const { dataUrl, expectedLogin, fileName, operationId, timeoutMs } = value;
  if (
    typeof operationId !== "string" ||
    operationId.length === 0 ||
    operationId.length > MAX_OPERATION_ID_LENGTH ||
    typeof expectedLogin !== "string" ||
    !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/u.test(expectedLogin) ||
    typeof dataUrl !== "string" ||
    !dataUrl.startsWith("data:image/") ||
    typeof fileName !== "string" ||
    fileName.length === 0 ||
    fileName.length > MAX_FILE_NAME_LENGTH ||
    fileName.includes("/") ||
    fileName.includes("\\") ||
    fileName.includes("\0") ||
    typeof timeoutMs !== "number" ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < MIN_TIMEOUT_MS ||
    timeoutMs > MAX_TIMEOUT_MS
  ) {
    return null;
  }

  return {
    type: GITHUB_ATTACHMENT_UPLOAD,
    operationId,
    expectedLogin,
    dataUrl,
    fileName,
    timeoutMs,
  };
}

export function readOperationId(value: unknown): string {
  if (!isRecord(value) || typeof value.operationId !== "string") {
    return "unknown";
  }

  const operationId = value.operationId.slice(0, MAX_OPERATION_ID_LENGTH);
  return operationId.length > 0 ? operationId : "unknown";
}

export function isGithubIssueUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.hostname === "github.com" &&
      /^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/issues\/[1-9]\d*\/?$/u.test(
        url.pathname,
      )
    );
  } catch {
    return false;
  }
}

export function extractGithubAttachmentUrls(text: string): string[] {
  const urls = new Set<string>();

  for (const match of text.matchAll(ATTACHMENT_URL_PATTERN)) {
    const candidate = match[0];
    try {
      const url = new URL(candidate);
      const pathParts = url.pathname.split("/").filter(Boolean);
      const attachmentId = pathParts[2];
      if (
        url.protocol === "https:" &&
        url.hostname === "github.com" &&
        pathParts[0] === "user-attachments" &&
        pathParts[1] === "assets" &&
        attachmentId !== undefined &&
        attachmentId.length >= MIN_ATTACHMENT_ID_LENGTH
      ) {
        urls.add(url.href);
      }
    } catch {
      // Regex matches are validated before use and malformed values are ignored.
    }
  }

  return [...urls];
}

export function findNewAttachmentUrl(
  initialUrls: ReadonlySet<string>,
  currentUrls: readonly string[],
): string | null {
  return currentUrls.find((url) => !initialUrls.has(url)) ?? null;
}

export function countUploadingMarkers(text: string): number {
  return text.match(/\buploading\b/giu)?.length ?? 0;
}

export function countUploadFailureMarkers(text: string): number {
  return text.match(/\b(?:upload failed|failed to upload)\b/giu)?.length ?? 0;
}

export function evaluateUploadSnapshot(input: {
  initialUrls: ReadonlySet<string>;
  currentUrls: readonly string[];
  initialUploadingCount: number;
  currentUploadingCount: number;
  initialFailureCount: number;
  currentFailureCount: number;
  uploadSeen: boolean;
}): UploadSnapshotEvaluation {
  const hasActiveUpload =
    input.currentUploadingCount > input.initialUploadingCount;
  const uploadSeen = input.uploadSeen || hasActiveUpload;
  const attachmentUrl = findNewAttachmentUrl(
    input.initialUrls,
    input.currentUrls,
  );

  if (attachmentUrl !== null && !hasActiveUpload) {
    return { status: "success", attachmentUrl, uploadSeen };
  }

  if (input.currentFailureCount > input.initialFailureCount) {
    return { status: "url-not-found", uploadSeen: true };
  }

  if (uploadSeen && !hasActiveUpload && attachmentUrl === null) {
    return { status: "url-not-found", uploadSeen: true };
  }

  return { status: "pending", uploadSeen };
}

function decodeBase64(payload: string): Uint8Array {
  let binary: string;
  try {
    binary = atob(payload.replace(/\s/gu, ""));
  } catch {
    throw new AttachmentError(
      ATTACHMENT_ERROR_CODES.invalidRequest,
      "The screenshot Data URL is not valid base64.",
    );
  }

  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function decodePercentEncoded(payload: string): Uint8Array {
  const bytes: number[] = [];

  for (let index = 0; index < payload.length; index += 1) {
    const character = payload[index];
    if (character === "%") {
      const encodedByte = payload.slice(index + 1, index + 3);
      if (!/^[\dA-Fa-f]{2}$/u.test(encodedByte)) {
        throw new AttachmentError(
          ATTACHMENT_ERROR_CODES.invalidRequest,
          "The screenshot Data URL contains invalid percent encoding.",
        );
      }
      bytes.push(Number.parseInt(encodedByte, 16));
      index += 2;
      continue;
    }

    const codePoint = character?.codePointAt(0);
    if (codePoint === undefined || codePoint > 0x7f) {
      throw new AttachmentError(
        ATTACHMENT_ERROR_CODES.invalidRequest,
        "The screenshot Data URL contains invalid binary data.",
      );
    }
    bytes.push(codePoint);
  }

  return Uint8Array.from(bytes);
}

export function dataUrlToImageFile(dataUrl: string, fileName: string): File {
  const commaIndex = dataUrl.indexOf(",");
  if (!dataUrl.startsWith("data:") || commaIndex < 0) {
    throw new AttachmentError(
      ATTACHMENT_ERROR_CODES.invalidRequest,
      "The screenshot Data URL is malformed.",
    );
  }

  const metadata = dataUrl.slice(5, commaIndex).split(";");
  const mediaType = metadata[0]?.toLowerCase();
  if (mediaType === undefined || !SUPPORTED_IMAGE_TYPES.has(mediaType)) {
    throw new AttachmentError(
      ATTACHMENT_ERROR_CODES.invalidRequest,
      "The screenshot image type is not supported.",
    );
  }

  const payload = dataUrl.slice(commaIndex + 1);
  const isBase64 = metadata.slice(1).some((part) => part === "base64");
  const bytes = isBase64
    ? decodeBase64(payload)
    : decodePercentEncoded(payload);

  if (bytes.byteLength === 0 || bytes.byteLength > MAX_SCREENSHOT_BLOB_BYTES) {
    throw new AttachmentError(
      ATTACHMENT_ERROR_CODES.invalidRequest,
      "The screenshot image size is invalid.",
    );
  }

  const arrayBuffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(arrayBuffer).set(bytes);
  const blob = new Blob([arrayBuffer], { type: mediaType });
  return new File([blob], fileName, { type: mediaType });
}
