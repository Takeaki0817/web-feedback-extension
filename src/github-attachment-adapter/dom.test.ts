import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  findCommentComposer,
  scoreComposerCandidate,
  waitForCommentComposer,
} from "./dom";

const ISSUE_URL = "https://github.com/octo/repo/issues/42";

describe("scoreComposerCandidate", () => {
  it("gives the exact Issue comments action the strongest weight", () => {
    expect(
      scoreComposerCandidate({
        actionMatchesIssueComments: true,
        hasNewCommentHook: false,
        hasCommentTextareaName: false,
        hasImageAccept: false,
        isInsideFileAttachment: false,
      }),
    ).toBeGreaterThan(
      scoreComposerCandidate({
        actionMatchesIssueComments: false,
        hasNewCommentHook: true,
        hasCommentTextareaName: false,
        hasImageAccept: true,
        isInsideFileAttachment: true,
      }),
    );
  });
});

describe("findCommentComposer", () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  it("selects the new Issue comment form instead of an edit form", () => {
    document.body.innerHTML = `
      <form action="/octo/repo/issues/comments/7">
        <textarea name="body"></textarea>
        <input type="file" accept="image/*">
      </form>
      <form class="js-new-comment-form" action="/octo/repo/issues/42/comments">
        <textarea id="new_comment_field" name="comment[body]">draft</textarea>
        <file-attachment><input type="file" accept="image/png,image/jpeg"></file-attachment>
        <button type="submit">Comment</button>
      </form>
    `;

    const composer = findCommentComposer(document, ISSUE_URL);

    expect(composer?.root).toBe(
      document.querySelector<HTMLFormElement>(".js-new-comment-form"),
    );
    expect(composer?.textarea.value).toBe("draft");
    expect(composer?.fileInput?.type).toBe("file");
  });

  it("rejects a generic upload form that is not a comment composer", () => {
    document.body.innerHTML = `
      <form action="/octo/repo/releases">
        <textarea name="description"></textarea>
        <input type="file" accept="image/*">
      </form>
    `;

    expect(findCommentComposer(document, ISSUE_URL)).toBeNull();
  });

  it("detects the current React composer before its file input is mounted", () => {
    document.body.innerHTML = `
      <div id="react-issue-comment-composer" data-testid="comment-composer">
        <textarea placeholder="Use Markdown to format your comment"></textarea>
        <button type="button">Paste, drop, or click to add files</button>
      </div>
    `;

    const composer = findCommentComposer(document, ISSUE_URL);

    expect(composer?.root.id).toBe("react-issue-comment-composer");
    expect(composer?.fileInput).toBeNull();
    expect(composer?.attachmentButton?.textContent).toContain("add files");
  });

  it("fails safely when equally strong comment composers are ambiguous", () => {
    document.body.innerHTML = `
      <form class="js-new-comment-form">
        <textarea name="comment[body]"></textarea>
        <input type="file" accept="image/*">
      </form>
      <form class="js-new-comment-form">
        <textarea name="comment[body]"></textarea>
        <input type="file" accept="image/*">
      </form>
    `;

    expect(findCommentComposer(document, ISSUE_URL)).toBeNull();
  });
});

describe("waitForCommentComposer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.replaceChildren();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it("waits for a composer mounted after the tab reports complete", async () => {
    const promise = waitForCommentComposer(document, ISSUE_URL, 1_000);

    window.setTimeout(() => {
      document.body.innerHTML = `
        <form class="js-new-comment-form" action="/octo/repo/issues/42/comments">
          <textarea name="comment[body]"></textarea>
          <input type="file" accept="image/png">
        </form>
      `;
    }, 150);

    await vi.advanceTimersByTimeAsync(200);
    await expect(promise).resolves.not.toBeNull();
  });

  it("returns null after the bounded wait when no composer is mounted", async () => {
    const promise = waitForCommentComposer(document, ISSUE_URL, 300);

    await vi.advanceTimersByTimeAsync(300);
    await expect(promise).resolves.toBeNull();
  });
});
