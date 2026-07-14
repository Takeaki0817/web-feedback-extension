import {
  countUploadFailureMarkers,
  countUploadingMarkers,
  extractGithubAttachmentUrls,
} from "./core";

const COMMENT_TEXTAREA_SELECTOR = [
  'textarea[name="comment[body]"]',
  'textarea[id*="new_comment"]',
  'textarea[name="body"]',
  "textarea",
].join(",");

const COMPOSER_POLL_INTERVAL_MS = 100;
const ATTACHMENT_BUTTON_TEXT_PATTERN = /(?:paste|drop|click to add files|attach files|ファイルを添付)/iu;

export type CommentComposer = {
  root: HTMLElement;
  fileInput: HTMLInputElement | null;
  textarea: HTMLTextAreaElement;
  attachmentButton: HTMLButtonElement | null;
};

export type ComposerSnapshot = {
  urls: string[];
  uploadingCount: number;
  failureCount: number;
};

export type ComposerCandidateSignals = {
  actionMatchesIssueComments: boolean;
  hasNewCommentHook: boolean;
  hasCommentTextareaName: boolean;
  hasImageAccept: boolean;
  isInsideFileAttachment: boolean;
};

export function scoreComposerCandidate(
  signals: ComposerCandidateSignals,
): number {
  return (
    (signals.actionMatchesIssueComments ? 12 : 0) +
    (signals.hasNewCommentHook ? 5 : 0) +
    (signals.hasCommentTextareaName ? 4 : 0) +
    (signals.isInsideFileAttachment ? 2 : 0) +
    (signals.hasImageAccept ? 1 : 0)
  );
}

function hasImageAccept(input: HTMLInputElement): boolean {
  return input.accept
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .some(
      (value) =>
        value === "image/*" ||
        value.startsWith("image/") ||
        /^\.(?:avif|gif|jpe?g|png|webp)$/u.test(value),
    );
}

function hasNewCommentHook(root: HTMLElement): boolean {
  const testId = root.getAttribute("data-testid")?.toLowerCase() ?? "";
  return (
    root.matches(".js-new-comment-form") ||
    root.id.toLowerCase().includes("new_comment") ||
    root.id === "react-issue-comment-composer" ||
    testId.includes("comment-composer") ||
    testId.includes("new-comment")
  );
}

function actionMatchesIssueComments(
  root: HTMLElement,
  issueUrl: URL,
): boolean {
  const rawAction = root.getAttribute("action");
  if (rawAction === null) {
    return false;
  }

  try {
    const actionUrl = new URL(rawAction, issueUrl.origin);
    const issuePath = issueUrl.pathname.replace(/\/$/u, "");
    return (
      actionUrl.origin === issueUrl.origin &&
      actionUrl.pathname.replace(/\/$/u, "") === `${issuePath}/comments`
    );
  } catch {
    return false;
  }
}

function scoreTextarea(textarea: HTMLTextAreaElement): number {
  const name = textarea.name.toLowerCase();
  const id = textarea.id.toLowerCase();
  return (
    (name === "comment[body]" ? 4 : 0) +
    (name === "body" ? 2 : 0) +
    (id.includes("new_comment") ? 3 : 0)
  );
}

function pickTextarea(root: HTMLElement): HTMLTextAreaElement | null {
  const textareas = [...root.querySelectorAll<HTMLTextAreaElement>(COMMENT_TEXTAREA_SELECTOR)]
    .filter((textarea) => !textarea.disabled && !textarea.readOnly)
    .map((textarea, index) => ({ textarea, index, score: scoreTextarea(textarea) }))
    .sort((left, right) => right.score - left.score || left.index - right.index);

  return textareas[0]?.textarea ?? null;
}

function hasCommentTextareaName(textarea: HTMLTextAreaElement): boolean {
  return (
    textarea.name === "comment[body]" ||
    textarea.id.toLowerCase().includes("new_comment")
  );
}

function pickAttachmentButton(root: HTMLElement): HTMLButtonElement | null {
  return [...root.querySelectorAll<HTMLButtonElement>("button")].find((button) => {
    if (button.disabled) return false;
    const label = [button.textContent ?? "", button.getAttribute("aria-label") ?? ""]
      .join(" ")
      .replace(/\s+/gu, " ")
      .trim();
    return ATTACHMENT_BUTTON_TEXT_PATTERN.test(label);
  }) ?? null;
}

function createCandidate(
  root: HTMLElement,
  fileInput: HTMLInputElement | null,
  index: number,
  issueUrl: URL,
): { composer: CommentComposer; index: number; score: number } | null {
  const textarea = pickTextarea(root);
  if (textarea === null) return null;

  const attachmentButton = pickAttachmentButton(root);
  const signals: ComposerCandidateSignals = {
    actionMatchesIssueComments:
      root instanceof HTMLFormElement && actionMatchesIssueComments(root, issueUrl),
    hasNewCommentHook: hasNewCommentHook(root),
    hasCommentTextareaName: hasCommentTextareaName(textarea),
    hasImageAccept: fileInput !== null && hasImageAccept(fileInput),
    isInsideFileAttachment:
      fileInput !== null && fileInput.closest("file-attachment") !== null,
  };
  const hasReactComposerSignal =
    root.id === "react-issue-comment-composer" ||
    root.getAttribute("data-testid")?.toLowerCase() === "comment-composer";
  const hasStrongCommentSignal =
    signals.actionMatchesIssueComments ||
    signals.hasNewCommentHook ||
    signals.hasCommentTextareaName ||
    hasReactComposerSignal;
  if (!hasStrongCommentSignal || (fileInput === null && attachmentButton === null)) {
    return null;
  }

  return {
    composer: { root, fileInput, textarea, attachmentButton },
    index,
    score:
      scoreComposerCandidate(signals) +
      (hasReactComposerSignal ? 8 : 0) +
      (attachmentButton !== null ? 2 : 0),
  };
}

export function findCommentComposer(
  documentRoot: Document,
  pageUrl: string,
): CommentComposer | null {
  let issueUrl: URL;
  try {
    issueUrl = new URL(pageUrl);
  } catch {
    return null;
  }

  const candidates = [
    ...documentRoot.querySelectorAll<HTMLInputElement>('input[type="file"]'),
  ]
    .filter((fileInput) => !fileInput.disabled)
    .flatMap((fileInput, index) => {
      const root = fileInput.form ?? fileInput.closest<HTMLElement>("[data-testid*='comment-composer'], #react-issue-comment-composer, form");
      return root === null ? [] : [createCandidate(root, fileInput, index, issueUrl)].filter(
        (candidate): candidate is NonNullable<typeof candidate> => candidate !== null,
      );
    });

  const reactRoots = [
    ...documentRoot.querySelectorAll<HTMLElement>(
      "#react-issue-comment-composer, [data-testid='comment-composer']",
    ),
  ];
  for (const [index, root] of reactRoots.entries()) {
    if (candidates.some((candidate) => candidate.composer.root === root)) continue;
    const fileInput = root.querySelector<HTMLInputElement>('input[type="file"]');
    const candidate = createCandidate(root, fileInput, candidates.length + index, issueUrl);
    if (candidate !== null) candidates.push(candidate);
  }

  candidates.sort((left, right) => right.score - left.score || left.index - right.index);

  const best = candidates[0];
  if (best === undefined) {
    return null;
  }

  const equallyRankedDifferentComposer = candidates.some(
    (candidate, index) =>
      index > 0 &&
      candidate.score === best.score &&
      candidate.composer.root !== best.composer.root,
  );
  return equallyRankedDifferentComposer ? null : best.composer;
}

/**
 * GitHub renders the Issue composer asynchronously after the document reaches
 * `complete` (especially in an inactive tab). Keep the DOM adapter isolated
 * from that lifecycle detail by waiting briefly for the composer to appear.
 */
export function waitForCommentComposer(
  documentRoot: Document,
  pageUrl: string,
  timeoutMs: number,
): Promise<CommentComposer | null> {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  const initial = findCommentComposer(documentRoot, pageUrl);
  if (initial !== null || timeoutMs <= 0) {
    return Promise.resolve(initial);
  }

  return new Promise((resolve) => {
    let settled = false;
    let timer: number | null = null;

    const finish = (composer: CommentComposer | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      resolve(composer);
    };

    const poll = (): void => {
      const composer = findCommentComposer(documentRoot, pageUrl);
      if (composer !== null) {
        finish(composer);
        return;
      }

      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        finish(null);
        return;
      }
      timer = window.setTimeout(poll, Math.min(COMPOSER_POLL_INTERVAL_MS, remaining));
    };

    timer = window.setTimeout(poll, COMPOSER_POLL_INTERVAL_MS);
  });
}

export function readComposerSnapshot(composer: CommentComposer): ComposerSnapshot {
  const textParts = [composer.textarea.value, composer.root.textContent ?? ""];

  for (const element of composer.root.querySelectorAll<HTMLElement>(
    "a[href], img[src]",
  )) {
    const value =
      element instanceof HTMLAnchorElement
        ? element.href
        : element instanceof HTMLImageElement
          ? element.src
          : null;
    if (value !== null && value.length > 0) {
      textParts.push(value);
    }
  }

  const searchableText = textParts.join("\n");
  return {
    urls: extractGithubAttachmentUrls(searchableText),
    uploadingCount: countUploadingMarkers(searchableText),
    failureCount: countUploadFailureMarkers(searchableText),
  };
}
