import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { ATTACHMENT_ERROR_CODES } from "./constants";
import { AttachmentError } from "./core";
import { findCommentComposer, type CommentComposer } from "./dom";
import { setFileInputFile, uploadFileAndWaitForAttachment } from "./upload";

const ISSUE_URL = "https://github.com/octo/repo/issues/42";
const ATTACHMENT_URL =
  "https://github.com/user-attachments/assets/12345678-1234-1234-1234-123456789abc";

function createComposer(): CommentComposer {
  document.body.innerHTML = `
    <form class="js-new-comment-form" action="/octo/repo/issues/42/comments">
      <textarea name="comment[body]">existing draft</textarea>
      <input type="file" accept="image/png">
    </form>
  `;
  const composer = findCommentComposer(document, ISSUE_URL);
  if (composer === null) {
    throw new Error("Test comment composer was not found.");
  }
  return composer;
}

describe("uploadFileAndWaitForAttachment", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it("keeps the original draft and resolves after input polling sees a URL", async () => {
    const composer = createComposer();
    const promise = uploadFileAndWaitForAttachment({
      documentRoot: document,
      pageUrl: ISSUE_URL,
      composer,
      file: new File([new Uint8Array([1])], "screenshot.png", {
        type: "image/png",
      }),
      timeoutMs: 1_000,
      injectFile: () => {
        composer.textarea.value =
          "existing draft\n![Uploading screenshot.png…]()";
        composer.textarea.dispatchEvent(new Event("input", { bubbles: true }));
        window.setTimeout(() => {
          composer.textarea.value = `existing draft\n![screenshot](${ATTACHMENT_URL})`;
          composer.textarea.dispatchEvent(
            new Event("change", { bubbles: true }),
          );
        }, 50);
      },
    });

    await vi.advanceTimersByTimeAsync(50);

    await expect(promise).resolves.toBe(ATTACHMENT_URL);
    expect(composer.textarea.value).toContain("existing draft");
  });

  it("opens the current React attachment control and waits for its file input", async () => {
    document.body.innerHTML = `
      <div id="react-issue-comment-composer" data-testid="comment-composer">
        <textarea placeholder="Use Markdown to format your comment">existing draft</textarea>
        <button type="button">Paste, drop, or click to add files</button>
      </div>
    `;
    const composer = findCommentComposer(document, ISSUE_URL);
    if (composer === null || composer.attachmentButton === null) {
      throw new Error("Test React comment composer was not found.");
    }
    composer.attachmentButton.addEventListener("click", () => {
      window.setTimeout(() => {
        const fileInput = document.createElement("input");
        fileInput.type = "file";
        composer.root.append(fileInput);
      }, 150);
    });

    const promise = uploadFileAndWaitForAttachment({
      documentRoot: document,
      pageUrl: ISSUE_URL,
      composer,
      file: new File([new Uint8Array([1])], "screenshot.png", {
        type: "image/png",
      }),
      timeoutMs: 1_000,
      injectFile: (fileInput) => {
        expect(fileInput.type).toBe("file");
        composer.textarea.value = `existing draft\n![screenshot](${ATTACHMENT_URL})`;
      },
    });

    await vi.advanceTimersByTimeAsync(200);
    await expect(promise).resolves.toBe(ATTACHMENT_URL);
  });

  it("falls back to the GitHub-supported image paste path when no file input appears", async () => {
    document.body.innerHTML = `
      <div id="react-issue-comment-composer" data-testid="comment-composer">
        <textarea placeholder="Use Markdown to format your comment">existing draft</textarea>
        <button type="button">Paste, drop, or click to add files</button>
      </div>
    `;
    const composer = findCommentComposer(document, ISSUE_URL);
    if (composer === null || composer.attachmentButton === null) {
      throw new Error("Test React comment composer was not found.");
    }
    composer.textarea.addEventListener("paste", (event) => {
      expect(event.clipboardData?.files[0]?.name).toBe("screenshot.png");
      composer.textarea.value = `existing draft\n![screenshot](${ATTACHMENT_URL})`;
    });

    const promise = uploadFileAndWaitForAttachment({
      documentRoot: document,
      pageUrl: ISSUE_URL,
      composer,
      file: new File([new Uint8Array([1])], "screenshot.png", {
        type: "image/png",
      }),
      timeoutMs: 3_000,
    });

    await vi.advanceTimersByTimeAsync(2_100);
    await expect(promise).resolves.toBe(ATTACHMENT_URL);
  });

  it("resolves from a MutationObserver-detected attachment link", async () => {
    const composer = createComposer();
    const promise = uploadFileAndWaitForAttachment({
      documentRoot: document,
      pageUrl: ISSUE_URL,
      composer,
      file: new File([new Uint8Array([1])], "screenshot.png", {
        type: "image/png",
      }),
      timeoutMs: 1_000,
      injectFile: () => {
        const link = document.createElement("a");
        link.href = ATTACHMENT_URL;
        composer.root.append(link);
      },
    });

    await vi.advanceTimersByTimeAsync(0);

    await expect(promise).resolves.toBe(ATTACHMENT_URL);
  });

  it("returns the fixed URL-not-found error after Uploading disappears", async () => {
    const composer = createComposer();
    const promise = uploadFileAndWaitForAttachment({
      documentRoot: document,
      pageUrl: ISSUE_URL,
      composer,
      file: new File([new Uint8Array([1])], "screenshot.png", {
        type: "image/png",
      }),
      timeoutMs: 1_000,
      injectFile: () => {
        composer.textarea.value =
          "existing draft\n![Uploading screenshot.png…]()";
        composer.textarea.dispatchEvent(new Event("input", { bubbles: true }));
        window.setTimeout(() => {
          composer.textarea.value = "existing draft";
          composer.textarea.dispatchEvent(
            new Event("change", { bubbles: true }),
          );
        }, 50);
      },
    });
    const errorPromise = promise.catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(200);

    const error = await errorPromise;
    expect(error).toBeInstanceOf(AttachmentError);
    expect((error as AttachmentError).code).toBe(
      ATTACHMENT_ERROR_CODES.urlNotFound,
    );
  });

  it("returns the fixed timeout error when GitHub never changes state", async () => {
    const composer = createComposer();
    const promise = uploadFileAndWaitForAttachment({
      documentRoot: document,
      pageUrl: ISSUE_URL,
      composer,
      file: new File([new Uint8Array([1])], "screenshot.png", {
        type: "image/png",
      }),
      timeoutMs: 300,
      injectFile: () => undefined,
    });
    const errorPromise = promise.catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(300);

    const error = await errorPromise;
    expect(error).toBeInstanceOf(AttachmentError);
    expect((error as AttachmentError).code).toBe(
      ATTACHMENT_ERROR_CODES.timeout,
    );
  });
});

describe("setFileInputFile (default injector)", () => {
  // jsdom does not implement DataTransfer or accept file assignment; provide a
  // minimal DataTransfer stub and a controllable input so the production default
  // injection path — which the other tests always replace — actually runs.
  const FILE = new File([new Uint8Array([1, 2, 3])], "screenshot.png", {
    type: "image/png",
  });

  function stubDataTransfer(): void {
    class DataTransferStub {
      private readonly stored: File[] = [];
      readonly items = {
        add: (file: File) => {
          this.stored.push(file);
        },
      };
      get files(): FileList {
        const stored = this.stored;
        return {
          ...stored,
          length: stored.length,
          item: (index: number) => stored[index] ?? null,
        } as unknown as FileList;
      }
    }
    vi.stubGlobal("DataTransfer", DataTransferStub);
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function createControllableInput(assignable: boolean): {
    input: HTMLInputElement;
    events: string[];
  } {
    const events: string[] = [];
    let assigned: FileList | null = null;
    const input = {
      get files(): FileList | null {
        return assigned;
      },
      set files(value: FileList | null) {
        if (!assignable) {
          throw new TypeError("The provided value is not of type 'FileList'.");
        }
        assigned = value;
      },
      dispatchEvent: (event: Event) => {
        events.push(event.type);
        return true;
      },
    } as unknown as HTMLInputElement;
    return { input, events };
  }

  it("assigns the file and dispatches input and change events", () => {
    stubDataTransfer();
    const { input, events } = createControllableInput(true);

    setFileInputFile(input, FILE);

    expect(input.files?.length).toBe(1);
    expect(input.files?.[0]?.name).toBe("screenshot.png");
    expect(events).toEqual(["input", "change"]);
  });

  it("throws injectionFailed when the assignment is rejected", () => {
    stubDataTransfer();
    const { input } = createControllableInput(false);

    try {
      setFileInputFile(input, FILE);
      throw new Error("Expected setFileInputFile to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(AttachmentError);
      expect((error as AttachmentError).code).toBe(
        ATTACHMENT_ERROR_CODES.injectionFailed,
      );
    }
  });
});
