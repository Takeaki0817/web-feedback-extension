import {
  ATTACHMENT_ERROR_CODES,
  GITHUB_ATTACHMENT_UPLOAD_RESULT,
  type AttachmentErrorCode,
} from "./constants";
import {
  AttachmentError,
  dataUrlToImageFile,
  isGithubAttachmentUploadMessage,
  isGithubIssueUrl,
  parseGithubAttachmentUploadRequest,
  readOperationId,
  type GithubAttachmentUploadRequest,
} from "./core";
import { waitForCommentComposer } from "./dom";
import { uploadFileAndWaitForAttachment } from "./upload";

type GithubAttachmentUploadResult =
  | {
      type: typeof GITHUB_ATTACHMENT_UPLOAD_RESULT;
      operationId: string;
      ok: true;
      attachmentUrl: string;
    }
  | {
      type: typeof GITHUB_ATTACHMENT_UPLOAD_RESULT;
      operationId: string;
      ok: false;
      error: { code: AttachmentErrorCode; message: string };
    };

type AdapterGlobal = typeof globalThis & {
  __webFeedbackGithubAttachmentListenerInstalled?: boolean;
};

const adapterGlobal = globalThis as AdapterGlobal;
let activeOperationId: string | null = null;

function errorResult(
  operationId: string,
  error: AttachmentError,
): GithubAttachmentUploadResult {
  return {
    type: GITHUB_ATTACHMENT_UPLOAD_RESULT,
    operationId,
    ok: false,
    error: { code: error.code, message: error.message },
  };
}

async function handleUpload(
  request: GithubAttachmentUploadRequest,
): Promise<GithubAttachmentUploadResult> {
  if (activeOperationId !== null) {
    return errorResult(
      request.operationId,
      new AttachmentError(
        ATTACHMENT_ERROR_CODES.busy,
        "Another GitHub attachment operation is already running.",
      ),
    );
  }

  activeOperationId = request.operationId;
  try {
    if (!isGithubIssueUrl(window.location.href)) {
      throw new AttachmentError(
        ATTACHMENT_ERROR_CODES.invalidPage,
        "The current page is not a GitHub Issue page.",
      );
    }

    const pageLogin = document
      .querySelector<HTMLMetaElement>('meta[name="user-login"]')
      ?.content.trim();
    if (!pageLogin) {
      throw new AttachmentError(
        ATTACHMENT_ERROR_CODES.uiNotFound,
        "The GitHub login identity could not be verified.",
      );
    }
    if (pageLogin.toLowerCase() !== request.expectedLogin.toLowerCase()) {
      throw new AttachmentError(
        ATTACHMENT_ERROR_CODES.accountMismatch,
        "The GitHub browser session does not match the API account.",
      );
    }

    // `tabs.onUpdated(status=complete)` can fire before GitHub's client-side
    // Issue composer is mounted. This is common for the inactive tab used by
    // the attachment flow, so wait briefly instead of failing immediately.
    const composer = await waitForCommentComposer(
      document,
      window.location.href,
      Math.min(5_000, Math.max(0, request.timeoutMs)),
    );
    if (composer === null) {
      throw new AttachmentError(
        ATTACHMENT_ERROR_CODES.uiNotFound,
        "The GitHub comment attachment UI was not found.",
      );
    }

    const file = dataUrlToImageFile(request.dataUrl, request.fileName);
    const attachmentUrl = await uploadFileAndWaitForAttachment({
      documentRoot: document,
      pageUrl: window.location.href,
      composer,
      file,
      timeoutMs: request.timeoutMs,
    });
    return {
      type: GITHUB_ATTACHMENT_UPLOAD_RESULT,
      operationId: request.operationId,
      ok: true,
      attachmentUrl,
    };
  } catch (error) {
    return errorResult(
      request.operationId,
      error instanceof AttachmentError
        ? error
        : new AttachmentError(
            ATTACHMENT_ERROR_CODES.internal,
            "The GitHub attachment adapter failed unexpectedly.",
          ),
    );
  } finally {
    activeOperationId = null;
  }
}

function isServiceWorkerSender(sender: chrome.runtime.MessageSender): boolean {
  return sender.id === chrome.runtime.id && sender.tab === undefined;
}

if (
  window.top === window &&
  !adapterGlobal.__webFeedbackGithubAttachmentListenerInstalled
) {
  adapterGlobal.__webFeedbackGithubAttachmentListenerInstalled = true;
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (
      !isGithubAttachmentUploadMessage(message) ||
      !isServiceWorkerSender(sender)
    ) {
      return false;
    }

    const request = parseGithubAttachmentUploadRequest(message);
    if (request === null) {
      sendResponse(
        errorResult(
          readOperationId(message),
          new AttachmentError(
            ATTACHMENT_ERROR_CODES.invalidRequest,
            "The GitHub attachment request is invalid.",
          ),
        ),
      );
      return false;
    }

    void handleUpload(request).then(sendResponse);
    return true;
  });
}
