import { describe, expect, it } from "vitest";

import { ATTACHMENT_ERROR_CODES, GITHUB_ATTACHMENT_UPLOAD } from "./constants";
import {
  AttachmentError,
  countUploadingMarkers,
  dataUrlToImageFile,
  evaluateUploadSnapshot,
  extractGithubAttachmentUrls,
  findNewAttachmentUrl,
  isGithubIssueUrl,
  parseGithubAttachmentUploadRequest,
} from "./core";

const ATTACHMENT_URL =
  "https://github.com/user-attachments/assets/12345678-1234-1234-1234-123456789abc";

describe("isGithubIssueUrl", () => {
  it.each([
    "https://github.com/octo/repo/issues/1",
    "https://github.com/octo/repo.js/issues/42?notification_referrer_id=1#issuecomment-1",
  ])("accepts a concrete GitHub Issue URL: %s", (url) => {
    expect(isGithubIssueUrl(url)).toBe(true);
  });

  it.each([
    "http://github.com/octo/repo/issues/1",
    "https://github.example/octo/repo/issues/1",
    "https://github.com/octo/repo/issues",
    "https://github.com/octo/repo/issues/0",
    "https://github.com/octo/repo/pull/1",
    "not-a-url",
  ])("rejects a non-Issue URL: %s", (url) => {
    expect(isGithubIssueUrl(url)).toBe(false);
  });
});

describe("parseGithubAttachmentUploadRequest", () => {
  const request = {
    type: GITHUB_ATTACHMENT_UPLOAD,
    operationId: "operation-1",
    expectedLogin: "octocat",
    dataUrl: "data:image/png;base64,AQID",
    fileName: "screenshot.png",
    timeoutMs: 5_000,
  };

  it("accepts the complete upload message contract", () => {
    expect(parseGithubAttachmentUploadRequest(request)).toEqual(request);
  });

  it.each([
    { ...request, operationId: "" },
    { ...request, expectedLogin: "" },
    { ...request, dataUrl: "https://example.com/screenshot.png" },
    { ...request, fileName: "../screenshot.png" },
    { ...request, timeoutMs: 0 },
  ])("rejects invalid upload message fields", (invalidRequest) => {
    expect(parseGithubAttachmentUploadRequest(invalidRequest)).toBeNull();
  });
});

describe("attachment URL extraction", () => {
  it("extracts and deduplicates only GitHub user attachment URLs", () => {
    const text = [
      `![screenshot](${ATTACHMENT_URL})`,
      `<img src="${ATTACHMENT_URL}">`,
      "https://github.example/user-attachments/assets/12345678-1234-1234-1234-123456789abc",
      "https://github.com/user-attachments/assets/short",
    ].join("\n");

    expect(extractGithubAttachmentUrls(text)).toEqual([ATTACHMENT_URL]);
  });

  it("returns only a URL that was not present before injection", () => {
    const previousUrl =
      "https://github.com/user-attachments/assets/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    expect(
      findNewAttachmentUrl(
        new Set([previousUrl]),
        [previousUrl, ATTACHMENT_URL],
      ),
    ).toBe(ATTACHMENT_URL);
  });
});

describe("upload state evaluation", () => {
  const initialUrls = new Set<string>();

  it("does not succeed while GitHub still shows Uploading", () => {
    expect(
      evaluateUploadSnapshot({
        initialUrls,
        currentUrls: [ATTACHMENT_URL],
        initialUploadingCount: 0,
        currentUploadingCount: 1,
        initialFailureCount: 0,
        currentFailureCount: 0,
        uploadSeen: false,
      }),
    ).toEqual({ status: "pending", uploadSeen: true });
  });

  it("succeeds once a new URL exists and Uploading has disappeared", () => {
    expect(
      evaluateUploadSnapshot({
        initialUrls,
        currentUrls: [ATTACHMENT_URL],
        initialUploadingCount: 0,
        currentUploadingCount: 0,
        initialFailureCount: 0,
        currentFailureCount: 0,
        uploadSeen: true,
      }),
    ).toEqual({
      status: "success",
      attachmentUrl: ATTACHMENT_URL,
      uploadSeen: true,
    });
  });

  it("does not treat pre-existing draft text as an active upload", () => {
    expect(
      evaluateUploadSnapshot({
        initialUrls,
        currentUrls: [ATTACHMENT_URL],
        initialUploadingCount: 1,
        currentUploadingCount: 1,
        initialFailureCount: 0,
        currentFailureCount: 0,
        uploadSeen: false,
      }),
    ).toEqual({
      status: "success",
      attachmentUrl: ATTACHMENT_URL,
      uploadSeen: false,
    });
  });

  it("reports a missing URL after an observed upload disappears", () => {
    expect(
      evaluateUploadSnapshot({
        initialUrls,
        currentUrls: [],
        initialUploadingCount: 0,
        currentUploadingCount: 0,
        initialFailureCount: 0,
        currentFailureCount: 0,
        uploadSeen: true,
      }),
    ).toEqual({ status: "url-not-found", uploadSeen: true });
  });

  it("counts Uploading markers without changing the input", () => {
    const value = "draft\n![Uploading one.png…]()\nUploading two.png";
    expect(countUploadingMarkers(value)).toBe(2);
    expect(value).toContain("draft");
  });
});

describe("dataUrlToImageFile", () => {
  it("creates a File from a base64 image Data URL", () => {
    const file = dataUrlToImageFile(
      "data:image/png;base64,AQID",
      "screenshot.png",
    );

    expect(file.name).toBe("screenshot.png");
    expect(file.type).toBe("image/png");
    expect(file.size).toBe(3);
  });

  it("rejects unsupported image types with a fixed code", () => {
    let thrown: unknown;
    try {
      dataUrlToImageFile(
        "data:image/svg+xml;base64,PHN2Zy8+",
        "screenshot.svg",
      );
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(AttachmentError);
    expect((thrown as AttachmentError).code).toBe(
      ATTACHMENT_ERROR_CODES.invalidRequest,
    );
  });
});
