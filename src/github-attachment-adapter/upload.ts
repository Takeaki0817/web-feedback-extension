import { ATTACHMENT_ERROR_CODES } from "./constants";
import {
  AttachmentError,
  evaluateUploadSnapshot,
  type UploadSnapshotEvaluation,
} from "./core";
import {
  findCommentComposer,
  readComposerSnapshot,
  type CommentComposer,
} from "./dom";

const POLL_INTERVAL_MS = 100;
const URL_SETTLE_MAX_MS = 750;
const FILE_INPUT_WAIT_MAX_MS = 2_000;

export function setFileInputFile(
  fileInput: HTMLInputElement,
  file: File,
): void {
  try {
    const transfer = new DataTransfer();
    transfer.items.add(file);
    fileInput.files = transfer.files;

    if (
      fileInput.files?.length !== 1 ||
      fileInput.files[0]?.name !== file.name ||
      fileInput.files[0]?.size !== file.size
    ) {
      throw new Error("File assignment was rejected.");
    }

    fileInput.dispatchEvent(
      new Event("input", { bubbles: true, composed: true }),
    );
    fileInput.dispatchEvent(
      new Event("change", { bubbles: true, composed: true }),
    );
  } catch {
    throw new AttachmentError(
      ATTACHMENT_ERROR_CODES.injectionFailed,
      "GitHub rejected the image file assignment.",
    );
  }
}

export function setComposerFileViaClipboard(
  textarea: HTMLTextAreaElement,
  file: File,
): void {
  try {
    const transfer =
      typeof DataTransfer === "function"
        ? new DataTransfer()
        : ({
            files: { 0: file, item: (index: number) => (index === 0 ? file : null), length: 1 },
            items: [{ kind: "file", type: file.type, getAsFile: () => file }],
            types: ["Files"],
          } as unknown as DataTransfer);
    if (typeof DataTransfer === "function") {
      transfer.items.add(file);
    }
    let event: ClipboardEvent;
    try {
      event = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: transfer,
      });
    } catch {
      event = new Event("paste", {
        bubbles: true,
        cancelable: true,
      }) as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", { value: transfer });
    }
    textarea.dispatchEvent(event);
  } catch {
    throw new AttachmentError(
      ATTACHMENT_ERROR_CODES.injectionFailed,
      "GitHub rejected the image paste.",
    );
  }
}

function resolveCurrentComposer(
  initialComposer: CommentComposer,
  documentRoot: Document,
  pageUrl: string,
): CommentComposer | null {
  if (
    initialComposer.root.isConnected &&
    initialComposer.textarea.isConnected &&
    initialComposer.fileInput?.isConnected === true
  ) {
    return initialComposer;
  }
  return findCommentComposer(documentRoot, pageUrl);
}

async function resolveFileInput(
  composer: CommentComposer,
  documentRoot: Document,
  pageUrl: string,
  timeoutMs: number,
): Promise<{ composer: CommentComposer; fileInput: HTMLInputElement | null } | null> {
  if (composer.fileInput?.isConnected) {
    return { composer, fileInput: composer.fileInput };
  }

  composer.attachmentButton?.click();
  const deadline = Date.now() + Math.min(FILE_INPUT_WAIT_MAX_MS, Math.max(0, timeoutMs));
  let latestComposer: CommentComposer | null = composer;
  while (Date.now() <= deadline) {
    const currentComposer = resolveCurrentComposer(composer, documentRoot, pageUrl);
    latestComposer = currentComposer ?? latestComposer;
    const fileInput = currentComposer?.fileInput;
    if (currentComposer !== null && fileInput?.isConnected) {
      return { composer: currentComposer, fileInput };
    }
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, POLL_INTERVAL_MS);
    });
  }
  return latestComposer === null ? null : { composer: latestComposer, fileInput: null };
}

export function uploadFileAndWaitForAttachment(input: {
  documentRoot: Document;
  pageUrl: string;
  composer: CommentComposer;
  file: File;
  timeoutMs: number;
  injectFile?: (fileInput: HTMLInputElement, file: File) => void;
}): Promise<string> {
  const injectFile = input.injectFile ?? setFileInputFile;
  const initialSnapshot = readComposerSnapshot(input.composer);
  const initialUrls = new Set(initialSnapshot.urls);
  const urlSettleMs = Math.min(
    URL_SETTLE_MAX_MS,
    Math.max(POLL_INTERVAL_MS, Math.floor(input.timeoutMs / 10)),
  );

  return new Promise<string>((resolve, reject) => {
    let isSettled = false;
    let uploadSeen = false;
    let settleTimer: number | null = null;

    const cleanup = (): void => {
      observer.disconnect();
      window.clearInterval(pollTimer);
      window.clearTimeout(timeoutTimer);
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
      }
      input.composer.textarea.removeEventListener("input", evaluate);
      input.composer.textarea.removeEventListener("change", evaluate);
    };

    const finishWithError = (error: AttachmentError): void => {
      if (isSettled) {
        return;
      }
      isSettled = true;
      cleanup();
      reject(error);
    };

    const finishWithUrl = (attachmentUrl: string): void => {
      if (isSettled) {
        return;
      }
      isSettled = true;
      cleanup();
      resolve(attachmentUrl);
    };

    const applyEvaluation = (evaluation: UploadSnapshotEvaluation): void => {
      uploadSeen = evaluation.uploadSeen;
      if (evaluation.status === "success") {
        finishWithUrl(evaluation.attachmentUrl);
        return;
      }

      if (evaluation.status === "url-not-found" && settleTimer === null) {
        settleTimer = window.setTimeout(() => {
          settleTimer = null;
          const currentComposer = resolveCurrentComposer(
            input.composer,
            input.documentRoot,
            input.pageUrl,
          );
          if (currentComposer === null) {
            finishWithError(
              new AttachmentError(
                ATTACHMENT_ERROR_CODES.uiNotFound,
                "The GitHub comment attachment UI disappeared.",
              ),
            );
            return;
          }

          const currentSnapshot = readComposerSnapshot(currentComposer);
          const finalEvaluation = evaluateUploadSnapshot({
            initialUrls,
            currentUrls: currentSnapshot.urls,
            initialUploadingCount: initialSnapshot.uploadingCount,
            currentUploadingCount: currentSnapshot.uploadingCount,
            initialFailureCount: initialSnapshot.failureCount,
            currentFailureCount: currentSnapshot.failureCount,
            uploadSeen,
          });
          if (finalEvaluation.status === "success") {
            finishWithUrl(finalEvaluation.attachmentUrl);
          } else if (finalEvaluation.status === "pending") {
            uploadSeen = finalEvaluation.uploadSeen;
          } else {
            finishWithError(
              new AttachmentError(
                ATTACHMENT_ERROR_CODES.urlNotFound,
                "GitHub finished the upload without an attachment URL.",
              ),
            );
          }
        }, urlSettleMs);
      }
    };

    function evaluate(): void {
      if (isSettled) {
        return;
      }
      const currentComposer = resolveCurrentComposer(
        input.composer,
        input.documentRoot,
        input.pageUrl,
      );
      if (currentComposer === null) {
        return;
      }

      const currentSnapshot = readComposerSnapshot(currentComposer);
      applyEvaluation(
        evaluateUploadSnapshot({
          initialUrls,
          currentUrls: currentSnapshot.urls,
          initialUploadingCount: initialSnapshot.uploadingCount,
          currentUploadingCount: currentSnapshot.uploadingCount,
          initialFailureCount: initialSnapshot.failureCount,
          currentFailureCount: currentSnapshot.failureCount,
          uploadSeen,
        }),
      );
    }

    const observer = new MutationObserver(evaluate);
    observer.observe(input.composer.root, {
      attributes: true,
      childList: true,
      characterData: true,
      subtree: true,
    });
    input.composer.textarea.addEventListener("input", evaluate);
    input.composer.textarea.addEventListener("change", evaluate);
    const pollTimer = window.setInterval(evaluate, POLL_INTERVAL_MS);
    const timeoutTimer = window.setTimeout(() => {
      finishWithError(
        new AttachmentError(
          ATTACHMENT_ERROR_CODES.timeout,
          "Timed out while waiting for GitHub to finish the image upload.",
        ),
      );
    }, input.timeoutMs);

    void resolveFileInput(
      input.composer,
      input.documentRoot,
      input.pageUrl,
      input.timeoutMs,
    )
      .then((resolved) => {
        if (isSettled) return;
        if (resolved === null) {
          finishWithError(
            new AttachmentError(
              ATTACHMENT_ERROR_CODES.uiNotFound,
              "The GitHub file attachment control was not found.",
            ),
          );
          return;
        }
        if (resolved.fileInput === null) {
          setComposerFileViaClipboard(resolved.composer.textarea, input.file);
        } else {
          injectFile(resolved.fileInput, input.file);
        }
        evaluate();
      })
      .catch((error: unknown) => {
        finishWithError(
          error instanceof AttachmentError
            ? error
            : new AttachmentError(
                ATTACHMENT_ERROR_CODES.injectionFailed,
                "GitHub rejected the image file assignment.",
              ),
        );
      });
  });
}
