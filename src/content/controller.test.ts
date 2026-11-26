import type { ExtensionResponse } from "../shared/contracts";
import {
  FeedbackController,
  type FeedbackControllerDependencies,
} from "./controller";

type ExtensionMessage = Readonly<{
  type: string;
  [key: string]: unknown;
}>;

const SCREENSHOT_DATA_URL = "data:image/png;base64,cG5n";

function createDeferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function standardResponse(message: ExtensionMessage): unknown {
  switch (message.type) {
    case "CAPTURE_REQUEST":
      return { ok: true, dataUrl: SCREENSHOT_DATA_URL };
    case "GET_PAGE_SETTINGS":
      return {
        ok: true,
        repository: "octo-org/feedback",
        labelMapping: {
          Bug: "bug",
          UI: "ui",
          Content: "content",
          Improvement: "enhancement",
        },
      };
    case "DISCARD_REPORT":
    case "OPEN_OPTIONS":
      return { ok: true };
    default:
      throw new Error(`Unexpected message: ${message.type}`);
  }
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (condition()) return;
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  }
  throw new Error("Timed out waiting for content UI state");
}

function dispatchPointer(
  element: Element,
  type: "pointermove" | "pointerdown" | "pointerup",
  x: number,
  y: number,
): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: x,
    clientY: y,
  });
  Object.defineProperty(event, "pointerId", { value: 1 });
  element.dispatchEvent(event);
}

async function createHarness(
  handleMessage: (message: ExtensionMessage) => Promise<unknown> | unknown = standardResponse,
  depsOverride: Partial<FeedbackControllerDependencies> = {},
): Promise<{
  controller: FeedbackController;
  host: HTMLElement;
  shadow: ShadowRoot;
  messages: ExtensionMessage[];
  startCapture: () => void;
  selectArea: () => void;
}> {
  document.body.replaceChildren();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1_280 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 720 });

  const target = document.createElement("section");
  target.getBoundingClientRect = () =>
    ({
      x: 40,
      y: 50,
      left: 40,
      top: 50,
      right: 240,
      bottom: 150,
      width: 200,
      height: 100,
      toJSON: () => ({}),
    }) as DOMRect;
  document.body.append(target);

  const host = document.createElement("div");
  host.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 1_280,
      bottom: 720,
      width: 1_280,
      height: 720,
      toJSON: () => ({}),
    }) as DOMRect;
  document.body.append(host);
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: () => {
      const overlay = host.shadowRoot?.querySelector<HTMLElement>(".selection-layer");
      return overlay?.style.pointerEvents === "none" ? target : host;
    },
  });
  const messages: ExtensionMessage[] = [];
  async function sendMessage<T>(message: unknown): Promise<ExtensionResponse<T>> {
    const typedMessage = message as ExtensionMessage;
    messages.push(typedMessage);
    return (await handleMessage(typedMessage)) as ExtensionResponse<T>;
  }
  const dependencies: FeedbackControllerDependencies = {
    sendMessage,
    nextFrame: () => Promise.resolve(),
    dataUrlToBlob: () => Promise.resolve(new Blob(["png"], { type: "image/png" })),
    randomUUID: () => "operation-1",
    createObjectURL: () => "blob:web-feedback-preview",
    revokeObjectURL: () => undefined,
    ...depsOverride,
  };
  const controller = new FeedbackController(host, dependencies);
  const shadow = host.shadowRoot;
  if (!shadow) throw new Error("Expected content shadow root");
  const selectionLayer = shadow.querySelector<HTMLDivElement>(".selection-layer");
  if (!selectionLayer) throw new Error("Expected selection layer");
  const capturedPointers = new Set<number>();
  Object.defineProperties(selectionLayer, {
    setPointerCapture: {
      configurable: true,
      value: (pointerId: number) => capturedPointers.add(pointerId),
    },
    hasPointerCapture: {
      configurable: true,
      value: (pointerId: number) => capturedPointers.has(pointerId),
    },
    releasePointerCapture: {
      configurable: true,
      value: (pointerId: number) => capturedPointers.delete(pointerId),
    },
  });

  await controller.begin();
  const startCapture = () => {
    shadow.querySelector<HTMLButtonElement>(".capture-start-button")!.click();
  };
  return {
    controller,
    host,
    shadow,
    messages,
    startCapture,
    selectArea: () => {
      startCapture();
      dispatchPointer(selectionLayer, "pointermove", 80, 80);
      dispatchPointer(selectionLayer, "pointerdown", 80, 80);
      dispatchPointer(selectionLayer, "pointerup", 80, 80);
    },
  };
}

describe("feedback content controller", () => {
  it("opens the report panel first and starts capture from inside it", async () => {
    const harness = await createHarness();

    const panel = harness.shadow.querySelector<HTMLElement>(".report-panel")!;
    const selectionLayer = harness.shadow.querySelector<HTMLElement>(".selection-layer")!;
    // Activation opens the report panel in its capture-placeholder state, not
    // the selection overlay.
    expect(panel.hidden).toBe(false);
    expect(panel.classList.contains("is-minimized")).toBe(false);
    expect(selectionLayer.hidden).toBe(true);
    expect(harness.shadow.querySelector<HTMLElement>(".capture-placeholder")!.hidden).toBe(false);
    // No capture yet: the preview list is empty (no rendered preview image).
    expect(harness.shadow.querySelector<HTMLImageElement>(".preview")).toBeNull();

    harness.shadow.querySelector<HTMLButtonElement>(".capture-start-button")!.click();
    // Starting capture minimizes the panel and reveals the selection overlay.
    expect(panel.classList.contains("is-minimized")).toBe(true);
    expect(selectionLayer.hidden).toBe(false);

    // Escape while selecting cancels the capture and restores the panel.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(panel.hidden).toBe(false);
    expect(panel.classList.contains("is-minimized")).toBe(false);
    expect(selectionLayer.hidden).toBe(true);
    expect(harness.messages.some((message) => message.type === "SUBMIT_REPORT")).toBe(false);
  });

  it("does not validate the description before submit when other buttons are pressed", async () => {
    const harness = await createHarness();
    await waitFor(
      () => harness.shadow.querySelector<HTMLElement>(".repository-value")!.textContent ===
        "octo-org/feedback",
    );

    const description = harness.shadow.querySelector<HTMLTextAreaElement>(
      "#feedback-description",
    )!;
    // The empty required field is focused, then a non-submit button is pressed.
    description.focus();
    description.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
    harness.shadow.querySelector<HTMLButtonElement>(".open-options-button")!.click();
    await waitFor(
      () => harness.messages.some((message) => message.type === "OPEN_OPTIONS"),
    );

    // Blurring the empty field must not flag it invalid; only submit validates.
    expect(description.getAttribute("aria-invalid")).toBeNull();
    expect(harness.messages.some((message) => message.type === "OPEN_OPTIONS")).toBe(true);

    // Submitting with the field still empty is where validation finally fires.
    harness.shadow
      .querySelector<HTMLFormElement>(".report-form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await Promise.resolve();
    expect(description.getAttribute("aria-invalid")).toBe("true");
    expect(harness.messages.some((message) => message.type === "SUBMIT_REPORT")).toBe(false);
  });

  it("re-evaluates the repository when settings change while the panel is open", async () => {
    const storageListeners: Array<
      (changes: Record<string, unknown>, areaName: string) => void
    > = [];
    const previousChrome = (globalThis as { chrome?: unknown }).chrome;
    (globalThis as { chrome?: unknown }).chrome = {
      storage: {
        onChanged: {
          addListener: (
            listener: (changes: Record<string, unknown>, areaName: string) => void,
          ) => storageListeners.push(listener),
        },
      },
    };

    try {
      let repository: string | null = null;
      const harness = await createHarness((message) => {
        if (message.type === "GET_PAGE_SETTINGS") {
          return {
            ok: true,
            repository,
            labelMapping: { Bug: "bug", UI: "ui", Content: "content", Improvement: "enhancement" },
          };
        }
        return standardResponse(message);
      });
      await waitFor(
        () => harness.shadow.querySelector<HTMLElement>(".repository-value")!.textContent ===
          "未設定",
      );

      // Options saves the repository elsewhere; the storage change must trigger a
      // re-evaluation without reopening the panel.
      repository = "octo-org/feedback";
      expect(storageListeners.length).toBeGreaterThan(0);
      storageListeners.forEach((listener) => listener({ settings: {} }, "local"));
      await waitFor(
        () => harness.shadow.querySelector<HTMLElement>(".repository-value")!.textContent ===
          "octo-org/feedback",
      );
      expect(harness.shadow.querySelector<HTMLButtonElement>(".submit-button")!.disabled).toBe(
        false,
      );
    } finally {
      (globalThis as { chrome?: unknown }).chrome = previousChrome;
    }
  });

  it("hit-tests through the selection overlay for an element click", async () => {
    const harness = await createHarness();
    harness.startCapture();
    const selectionLayer = harness.shadow.querySelector<HTMLDivElement>(".selection-layer")!;
    dispatchPointer(selectionLayer, "pointermove", 80, 80);

    expect(selectionLayer.style.pointerEvents).toBe("auto");
    // The visible selection box is padded 4px outside the element on each side
    // (200 + 8) and offset by -4px; the capture crop area below stays exact.
    const selectionBox = harness.shadow.querySelector<HTMLElement>(".selection-box")!;
    expect(selectionBox.style.width).toBe("208px");
    expect(selectionBox.style.height).toBe("108px");
    expect(selectionBox.style.transform).toBe("translate(36px, 46px)");

    dispatchPointer(selectionLayer, "pointerdown", 80, 80);
    dispatchPointer(selectionLayer, "pointerup", 80, 80);
    await waitFor(
      () => harness.messages.some((message) => message.type === "CAPTURE_REQUEST"),
    );

    const captureRequest = harness.messages.find(
      (message) => message.type === "CAPTURE_REQUEST",
    );
    expect(captureRequest?.area).toEqual({
      mode: "element",
      x: 40,
      y: 50,
      width: 200,
      height: 100,
      viewport: { width: 1_280, height: 720 },
    });
  });

  it("shows non-engineering labels for the report type choices", async () => {
    const harness = await createHarness();
    harness.selectArea();
    await waitFor(
      () => !harness.shadow.querySelector<HTMLElement>(".report-panel")!.hidden,
    );

    expect(
      [...harness.shadow.querySelectorAll<HTMLLabelElement>(".kind-option")].map(
        (label) => label.textContent,
      ),
    ).toEqual(["不具合・動かない", "見た目・操作", "文章・情報", "改善アイデア"]);
  });

  it("does not report a missing repository while page settings are loading", async () => {
    const settings = createDeferred<unknown>();
    const harness = await createHarness((message) =>
      message.type === "GET_PAGE_SETTINGS" ? settings.promise : standardResponse(message),
    );
    harness.selectArea();
    await waitFor(
      () => harness.messages.some((message) => message.type === "GET_PAGE_SETTINGS"),
    );

    const description = harness.shadow.querySelector<HTMLTextAreaElement>(
      "#feedback-description",
    )!;
    description.value = "設定確認待ち";
    description.dispatchEvent(new Event("input", { bubbles: true }));
    harness.shadow
      .querySelector<HTMLFormElement>(".report-form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await Promise.resolve();

    expect(harness.shadow.querySelector<HTMLElement>(".error-banner")!.textContent).toContain(
      "送信先を確認中です",
    );
    expect(harness.messages.some((message) => message.type === "SUBMIT_REPORT")).toBe(false);

    settings.resolve(standardResponse({ type: "GET_PAGE_SETTINGS" }));
    await waitFor(
      () => harness.shadow.querySelector<HTMLElement>(".repository-value")!.textContent ===
        "octo-org/feedback",
    );
    expect(harness.shadow.querySelector<HTMLButtonElement>(".submit-button")!.disabled).toBe(
      false,
    );
  });

  it("refreshes the repository after returning from the options page", async () => {
    let settingsCall = 0;
    const harness = await createHarness((message) => {
      if (message.type === "GET_PAGE_SETTINGS") {
        settingsCall += 1;
        return settingsCall === 1
          ? { ok: true, repository: null, labelMapping: { Bug: "bug", UI: "ui", Content: "content", Improvement: "enhancement" } }
          : standardResponse(message);
      }
      return standardResponse(message);
    });
    harness.selectArea();
    await waitFor(
      () => harness.messages.some((message) => message.type === "GET_PAGE_SETTINGS"),
    );
    await waitFor(
      () => harness.shadow.querySelector<HTMLElement>(".repository-value")!.textContent ===
        "未設定",
    );

    harness.shadow.querySelector<HTMLButtonElement>(".open-options-button")!.click();
    await waitFor(
      () => harness.messages.some((message) => message.type === "OPEN_OPTIONS"),
    );
    await Promise.resolve();
    window.dispatchEvent(new Event("focus"));
    await waitFor(
      () => harness.shadow.querySelector<HTMLElement>(".repository-value")!.textContent ===
        "octo-org/feedback",
    );
    expect(harness.shadow.querySelector<HTMLButtonElement>(".submit-button")!.disabled).toBe(
      false,
    );
    expect(harness.shadow.querySelector<HTMLElement>(".error-banner")!.hidden).toBe(true);
  });

  it("keeps the newest repository refresh result when responses resolve out of order", async () => {
    const firstSettings = createDeferred<unknown>();
    const secondSettings = createDeferred<unknown>();
    let settingsCall = 0;
    const harness = await createHarness((message) => {
      if (message.type === "GET_PAGE_SETTINGS") {
        settingsCall += 1;
        return settingsCall === 1 ? firstSettings.promise : secondSettings.promise;
      }
      return standardResponse(message);
    });
    harness.selectArea();
    await waitFor(() => settingsCall === 1);

    harness.shadow.querySelector<HTMLButtonElement>(".open-options-button")!.click();
    await waitFor(
      () => harness.messages.some((message) => message.type === "OPEN_OPTIONS"),
    );
    await Promise.resolve();
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => settingsCall === 2);

    secondSettings.resolve(standardResponse({ type: "GET_PAGE_SETTINGS" }));
    await waitFor(
      () => harness.shadow.querySelector<HTMLElement>(".repository-value")!.textContent ===
        "octo-org/feedback",
    );
    firstSettings.resolve({
      ok: true,
      repository: null,
      labelMapping: { Bug: "bug", UI: "ui", Content: "content", Improvement: "enhancement" },
    });
    await new Promise((resolve) => window.setTimeout(resolve, 0));

    expect(harness.shadow.querySelector<HTMLElement>(".repository-value")!.textContent).toBe(
      "octo-org/feedback",
    );
    expect(harness.shadow.querySelector<HTMLElement>(".error-banner")!.hidden).toBe(true);
  });

  it("keeps the form open and marks an empty required description", async () => {
    const harness = await createHarness();
    harness.selectArea();
    await waitFor(
      () => !harness.shadow.querySelector<HTMLElement>(".report-panel")!.hidden,
    );

    const form = harness.shadow.querySelector<HTMLFormElement>(".report-form")!;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await Promise.resolve();

    const description = harness.shadow.querySelector<HTMLTextAreaElement>(
      "#feedback-description",
    )!;
    expect(description.getAttribute("aria-invalid")).toBe("true");
    expect(harness.messages.some((message) => message.type === "SUBMIT_REPORT")).toBe(false);
    expect(harness.shadow.querySelector<HTMLElement>(".report-panel")!.hidden).toBe(false);
  });

  it("opens and focuses an invalid advanced field", async () => {
    const harness = await createHarness();
    harness.selectArea();
    await waitFor(
      () => !harness.shadow.querySelector<HTMLElement>(".report-panel")!.hidden,
    );

    const description = harness.shadow.querySelector<HTMLTextAreaElement>(
      "#feedback-description",
    )!;
    description.value = "説明を入力済み";
    const title = harness.shadow.querySelector<HTMLInputElement>("#feedback-title")!;
    title.value = "";
    harness.shadow
      .querySelector<HTMLFormElement>(".report-form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await Promise.resolve();

    expect(harness.shadow.querySelector<HTMLDetailsElement>(".advanced-options")!.open).toBe(
      true,
    );
    expect(harness.shadow.activeElement).toBe(title);
  });

  it("preserves input and retries the same created Issue after a submit failure", async () => {
    const issueUrl = "https://github.com/octo-org/feedback/issues/42";
    const harness = await createHarness((message) => {
      if (message.type === "SUBMIT_REPORT") {
        return {
          ok: false,
          error: {
            code: "GITHUB_ATTACHMENT_TIMEOUT",
            message: "画像添付がタイムアウトしました。",
            retryable: true,
            issueUrl,
          },
        };
      }
      if (message.type === "RETRY_REPORT") {
        return { ok: true, issueUrl, warnings: [] };
      }
      return standardResponse(message);
    });
    harness.selectArea();
    await waitFor(
      () => harness.shadow.querySelector<HTMLImageElement>(".preview") !== null,
    );

    const description = harness.shadow.querySelector<HTMLTextAreaElement>(
      "#feedback-description",
    )!;
    description.value = "保存ボタンを押しても反応しない";
    description.dispatchEvent(new Event("input", { bubbles: true }));
    harness.shadow
      .querySelector<HTMLFormElement>(".report-form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await waitFor(
      () => !harness.shadow.querySelector<HTMLElement>(".error-banner")!.hidden,
    );

    expect(description.value).toBe("保存ボタンを押しても反応しない");
    expect(harness.shadow.querySelector<HTMLAnchorElement>(".error-banner a")?.href).toBe(
      issueUrl,
    );
    harness.shadow.querySelector<HTMLButtonElement>(".retry-button")!.click();
    await waitFor(() => !harness.shadow.querySelector<HTMLElement>(".result")!.hidden);

    expect(harness.messages.map((message) => message.type)).toContain("SUBMIT_REPORT");
    expect(harness.messages.map((message) => message.type)).toContain("RETRY_REPORT");
    expect(harness.shadow.querySelector<HTMLAnchorElement>(".result a")?.href).toBe(issueUrl);

    // 再試行で作成できた後は、入力欄が空かつ入力可能になり、次の報告を始められる。
    const notes = harness.shadow.querySelector<HTMLTextAreaElement>("#feedback-notes")!;
    const title = harness.shadow.querySelector<HTMLInputElement>("#feedback-title")!;
    expect(description.value).toBe("");
    expect(description.disabled).toBe(false);
    expect(notes.disabled).toBe(false);
    expect(title.disabled).toBe(false);
    expect(harness.shadow.querySelector<HTMLButtonElement>(".submit-button")!.disabled).toBe(
      false,
    );
    expect(harness.shadow.querySelector<HTMLElement>(".status")!.textContent).not.toContain(
      "作成済み",
    );
  });

  it("adds up to three captures, disables the add affordance at the cap, and removes one", async () => {
    const harness = await createHarness();
    const previews = () =>
      harness.shadow.querySelectorAll<HTMLImageElement>(".preview-list .preview");
    const addButton = () =>
      harness.shadow.querySelector<HTMLButtonElement>(".add-capture-button")!;

    // 1 枚目。
    harness.selectArea();
    await waitFor(() => previews().length === 1);
    // 1 枚でも追加導線が出る（上限未満）。
    expect(addButton().hidden).toBe(false);

    // 2 枚目・3 枚目を追加する。
    addButton().click();
    harness.selectArea();
    await waitFor(() => previews().length === 2);
    addButton().click();
    harness.selectArea();
    await waitFor(() => previews().length === 3);

    // 3 枚に達したら追加導線は隠れる（4 枚目を撮れない）。
    expect(addButton().hidden).toBe(true);

    // 2 枚目を削除すると 2 枚になり、追加導線が再び出る。
    harness.shadow
      .querySelectorAll<HTMLButtonElement>(".preview-remove-button")[1]!
      .click();
    await waitFor(() => previews().length === 2);
    expect(addButton().hidden).toBe(false);
  });

  it("keeps existing captures and form input when an added capture is cancelled", async () => {
    const harness = await createHarness();
    harness.selectArea();
    await waitFor(
      () => harness.shadow.querySelectorAll(".preview-list .preview").length === 1,
    );
    const description = harness.shadow.querySelector<HTMLTextAreaElement>(
      "#feedback-description",
    )!;
    description.value = "既存の入力";
    description.dispatchEvent(new Event("input", { bubbles: true }));

    // 追加キャプチャの選択に入り、Esc で取り消す。
    harness.shadow.querySelector<HTMLButtonElement>(".add-capture-button")!.click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    // 既存の 1 枚と入力内容が保持される。
    expect(harness.shadow.querySelectorAll(".preview-list .preview").length).toBe(1);
    expect(description.value).toBe("既存の入力");
  });

  it("revokes only the removed capture's object URL", async () => {
    let counter = 0;
    const revoked: string[] = [];
    const harness = await createHarness(standardResponse, {
      createObjectURL: () => `blob:preview-${counter++}`,
      revokeObjectURL: (url) => revoked.push(url),
    });

    // 3 枚撮る（preview-0, preview-1, preview-2）。
    harness.selectArea();
    await waitFor(() => harness.shadow.querySelectorAll(".preview-list .preview").length === 1);
    harness.shadow.querySelector<HTMLButtonElement>(".add-capture-button")!.click();
    harness.selectArea();
    await waitFor(() => harness.shadow.querySelectorAll(".preview-list .preview").length === 2);
    harness.shadow.querySelector<HTMLButtonElement>(".add-capture-button")!.click();
    harness.selectArea();
    await waitFor(() => harness.shadow.querySelectorAll(".preview-list .preview").length === 3);

    // 2 枚目（index 1 = preview-1）だけ削除する。
    harness.shadow
      .querySelectorAll<HTMLButtonElement>(".preview-remove-button")[1]!
      .click();
    await waitFor(() => harness.shadow.querySelectorAll(".preview-list .preview").length === 2);

    // 削除した 1 枚の URL だけが revoke される。
    expect(revoked).toEqual(["blob:preview-1"]);
  });

  it("clears the form after a successful submit and starts a new report in the same panel", async () => {
    const issueUrl = "https://github.com/octo-org/feedback/issues/42";
    let uuid = 0;
    const harness = await createHarness(
      (message) => {
        if (message.type === "SUBMIT_REPORT") {
          return { ok: true, issueUrl, warnings: [] };
        }
        return standardResponse(message);
      },
      { randomUUID: () => `operation-${++uuid}` },
    );
    await waitFor(
      () => harness.shadow.querySelector<HTMLElement>(".repository-value")!.textContent ===
        "octo-org/feedback",
    );

    const submitOnce = async (text: string, count: number) => {
      harness.selectArea();
      await waitFor(
        () => harness.shadow.querySelector<HTMLImageElement>(".preview") !== null,
      );
      const description = harness.shadow.querySelector<HTMLTextAreaElement>(
        "#feedback-description",
      )!;
      description.value = text;
      description.dispatchEvent(new Event("input", { bubbles: true }));
      harness.shadow.querySelector<HTMLTextAreaElement>("#feedback-notes")!.value = "補足";
      harness.shadow
        .querySelector<HTMLFormElement>(".report-form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await waitFor(
        () =>
          harness.messages.filter((message) => message.type === "SUBMIT_REPORT").length ===
            count && !harness.shadow.querySelector<HTMLElement>(".result")!.hidden,
      );
    };

    harness.shadow.querySelectorAll<HTMLInputElement>('input[name="kind"]')[2]!.checked = true;
    await submitOnce("一件目の指摘", 1);

    const shadow = harness.shadow;
    expect(shadow.querySelector<HTMLTextAreaElement>("#feedback-description")!.value).toBe("");
    expect(shadow.querySelector<HTMLTextAreaElement>("#feedback-notes")!.value).toBe("");
    expect(shadow.querySelector<HTMLInputElement>("#feedback-title")!.value).not.toBe("");
    expect(shadow.querySelector<HTMLInputElement>('input[name="kind"]:checked')?.value).toBe("Bug");
    expect(shadow.querySelector<HTMLElement>(".preview-list")!.hidden).toBe(true);
    expect(shadow.querySelector<HTMLElement>(".capture-placeholder")!.hidden).toBe(false);
    expect(shadow.querySelector<HTMLElement>(".repository-value")!.textContent).toBe(
      "octo-org/feedback",
    );
    const submitButton = shadow.querySelector<HTMLButtonElement>(".submit-button")!;
    expect(submitButton.hidden).toBe(false);
    expect(submitButton.disabled).toBe(false);
    expect(shadow.querySelector<HTMLAnchorElement>(".result a")?.href).toBe(issueUrl);
    expect(shadow.querySelector<HTMLButtonElement>(".capture-start-button")!.disabled).toBe(false);

    await submitOnce("二件目の指摘", 2);

    const submits = harness.messages.filter((message) => message.type === "SUBMIT_REPORT");
    expect(submits.map((message) => message.operationId)).toEqual([
      "operation-1",
      "operation-2",
    ]);
    expect((submits[1]!.form as { description: string }).description).toBe("二件目の指摘");
  });

  it("stops and shows the new repository when the page path changed before submit", async () => {
    const originalPath = window.location.pathname;
    const harness = await createHarness((message) => {
      if (message.type === "SUBMIT_REPORT") {
        return { ok: true, issueUrl: "https://github.com/octo-org/docs/issues/1", warnings: [] };
      }
      if (message.type === "GET_PAGE_SETTINGS") {
        const isDocs = new URL(String(message.url)).pathname.startsWith("/docs");
        return {
          ...(standardResponse(message) as object),
          repository: isDocs ? "octo-org/docs" : "octo-org/feedback",
        };
      }
      return standardResponse(message);
    });
    try {
      await waitFor(
        () => harness.shadow.querySelector<HTMLElement>(".repository-value")!.textContent ===
          "octo-org/feedback",
      );
      harness.selectArea();
      await waitFor(
        () => harness.shadow.querySelector<HTMLImageElement>(".preview") !== null,
      );
      window.history.pushState({}, "", "/docs/lessons/a");
      const description = harness.shadow.querySelector<HTMLTextAreaElement>(
        "#feedback-description",
      )!;
      description.value = "移動後の指摘";
      description.dispatchEvent(new Event("input", { bubbles: true }));
      const form = harness.shadow.querySelector<HTMLFormElement>(".report-form")!;
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

      // 送信先が変わったので、最初の押下では送らずに新しい送信先を見せる。
      await waitFor(
        () => harness.shadow.querySelector<HTMLElement>(".repository-value")!.textContent ===
          "octo-org/docs" &&
          !harness.shadow.querySelector<HTMLElement>(".error-banner")!.hidden,
      );
      expect(harness.messages.some((message) => message.type === "SUBMIT_REPORT")).toBe(false);
      expect(harness.shadow.querySelector<HTMLElement>(".error-banner")!.textContent).toContain(
        "octo-org/docs",
      );
      expect(description.value).toBe("移動後の指摘");

      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await waitFor(
        () => harness.messages.some((message) => message.type === "SUBMIT_REPORT"),
      );

      const submit = harness.messages.find((message) => message.type === "SUBMIT_REPORT")!;
      expect((submit.form as { repository: string }).repository).toBe("octo-org/docs");
    } finally {
      window.history.pushState({}, "", originalPath);
    }
  });

  it("submits every captured screenshot in order", async () => {
    const harness = await createHarness((message) => {
      if (message.type === "SUBMIT_REPORT") {
        return { ok: true, issueUrl: "https://github.com/octo-org/feedback/issues/42", warnings: [] };
      }
      return standardResponse(message);
    });

    harness.selectArea();
    await waitFor(
      () => harness.shadow.querySelector<HTMLImageElement>(".preview") !== null,
    );
    harness.shadow.querySelector<HTMLButtonElement>(".add-capture-button")!.click();
    harness.selectArea();
    await waitFor(
      () => harness.shadow.querySelectorAll(".preview-list .preview").length === 2,
    );

    const description = harness.shadow.querySelector<HTMLTextAreaElement>(
      "#feedback-description",
    )!;
    description.value = "複数箇所の指摘";
    description.dispatchEvent(new Event("input", { bubbles: true }));
    harness.shadow
      .querySelector<HTMLFormElement>(".report-form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await waitFor(
      () => harness.messages.some((message) => message.type === "SUBMIT_REPORT"),
    );

    const submit = harness.messages.find((message) => message.type === "SUBMIT_REPORT")!;
    expect(submit.screenshotDataUrls).toEqual([SCREENSHOT_DATA_URL, SCREENSHOT_DATA_URL]);
  });

  it("freezes capture add and remove controls after a submit (even on failure)", async () => {
    const harness = await createHarness((message) => {
      if (message.type === "SUBMIT_REPORT") {
        return {
          ok: false,
          error: {
            code: "GITHUB_ATTACHMENT_TIMEOUT",
            message: "タイムアウト",
            retryable: true,
            issueUrl: "https://github.com/octo-org/feedback/issues/42",
          },
        };
      }
      return standardResponse(message);
    });
    harness.selectArea();
    await waitFor(
      () => harness.shadow.querySelector<HTMLImageElement>(".preview") !== null,
    );
    const description = harness.shadow.querySelector<HTMLTextAreaElement>(
      "#feedback-description",
    )!;
    description.value = "指摘";
    description.dispatchEvent(new Event("input", { bubbles: true }));

    harness.shadow
      .querySelector<HTMLFormElement>(".report-form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await waitFor(
      () => !harness.shadow.querySelector<HTMLElement>(".error-banner")!.hidden,
    );

    // 送信後: 追加導線は隠れ、削除ボタンは無効化される（retry と本文の乖離防止）。
    expect(harness.shadow.querySelector<HTMLButtonElement>(".add-capture-button")!.hidden).toBe(
      true,
    );
    expect(
      harness.shadow.querySelector<HTMLButtonElement>(".preview-remove-button")!.disabled,
    ).toBe(true);
    // 追加キャプチャ導線を叩いても選択モードに入らない（凍結）。
    harness.shadow.querySelector<HTMLButtonElement>(".capture-start-button")!.click();
    expect(harness.shadow.querySelector<HTMLElement>(".report-panel")!.classList.contains(
      "is-minimized",
    )).toBe(false);
  });

  it("ignores a stale capture response after selection restarts", async () => {
    const capture = createDeferred<unknown>();
    const harness = await createHarness((message) =>
      message.type === "CAPTURE_REQUEST" ? capture.promise : standardResponse(message),
    );
    harness.selectArea();
    await waitFor(
      () => harness.messages.some((message) => message.type === "CAPTURE_REQUEST"),
    );

    await harness.controller.begin();
    capture.resolve({ ok: true, dataUrl: SCREENSHOT_DATA_URL });
    await new Promise((resolve) => window.setTimeout(resolve, 0));

    // Restarting reopens the report panel in its capture-placeholder state; the
    // stale capture result must not populate the preview.
    expect(harness.shadow.querySelector<HTMLElement>(".report-panel")!.hidden).toBe(false);
    expect(harness.shadow.querySelector<HTMLElement>(".selection-layer")!.hidden).toBe(true);
    expect(harness.shadow.querySelector<HTMLElement>(".capture-placeholder")!.hidden).toBe(false);
    expect(harness.shadow.querySelector<HTMLImageElement>(".preview")).toBeNull();
    expect(harness.host.style.visibility).toBe("visible");
  });

  it("ignores stale settings after the report panel is discarded", async () => {
    const settings = createDeferred<unknown>();
    const harness = await createHarness((message) =>
      message.type === "GET_PAGE_SETTINGS" ? settings.promise : standardResponse(message),
    );
    harness.selectArea();
    await waitFor(
      () => harness.messages.some((message) => message.type === "GET_PAGE_SETTINGS"),
    );

    await harness.controller.begin();
    settings.resolve({
      ok: true,
      repository: "octo-org/feedback",
      labelMapping: {
        Bug: "bug",
        UI: "ui",
        Content: "content",
        Improvement: "enhancement",
      },
    });
    await new Promise((resolve) => window.setTimeout(resolve, 0));

    // The reopened panel issues a fresh settings request; only the newest
    // request may fill the repository, keyed by its request id.
    expect(harness.shadow.querySelector<HTMLElement>(".report-panel")!.hidden).toBe(false);
    expect(harness.shadow.querySelector<HTMLElement>(".selection-layer")!.hidden).toBe(true);
    expect(harness.shadow.querySelector<HTMLElement>(".repository-value")!.textContent).toBe(
      "octo-org/feedback",
    );
  });

  it("restores the selection overlay and shows the error when capture fails", async () => {
    const harness = await createHarness((message) => {
      if (message.type === "CAPTURE_REQUEST") {
        return {
          ok: false,
          error: {
            code: "CAPTURE_FAILED",
            message: "表示中のタブを撮影できませんでした。",
            retryable: true,
          },
        };
      }
      return standardResponse(message);
    });

    harness.selectArea();
    await waitFor(() =>
      harness.messages.some((message) => message.type === "CAPTURE_REQUEST"),
    );
    // Let the capture promise settle so the failure branch runs.
    await new Promise((resolve) => window.setTimeout(resolve, 0));

    const panel = harness.shadow.querySelector<HTMLElement>(".report-panel")!;
    const selectionLayer = harness.shadow.querySelector<HTMLElement>(".selection-layer")!;
    const captureHint = harness.shadow.querySelector<HTMLElement>(".capture-hint")!;
    // The selection overlay stays interactive and the host is visible again so
    // the user is never locked behind an invisible page.
    expect(selectionLayer.hidden).toBe(false);
    expect(panel.classList.contains("is-minimized")).toBe(true);
    expect(harness.host.style.visibility).toBe("visible");
    expect(captureHint.textContent).toBe("表示中のタブを撮影できませんでした。");
    // No report was submitted and the preview never appeared.
    expect(harness.messages.some((message) => message.type === "SUBMIT_REPORT")).toBe(false);
    expect(harness.shadow.querySelector<HTMLImageElement>(".preview")).toBeNull();
  });

  it("falls back to a default message when a capture failure carries no message", async () => {
    const harness = await createHarness((message) => {
      if (message.type === "CAPTURE_REQUEST") {
        return { ok: false, error: { code: "CAPTURE_FAILED", retryable: true } };
      }
      return standardResponse(message);
    });

    harness.selectArea();
    await waitFor(() =>
      harness.messages.some((message) => message.type === "CAPTURE_REQUEST"),
    );
    await new Promise((resolve) => window.setTimeout(resolve, 0));

    const captureHint = harness.shadow.querySelector<HTMLElement>(".capture-hint")!;
    expect(captureHint.textContent).toBe("スクリーンショットを取得できませんでした。");
    expect(harness.host.style.visibility).toBe("visible");
  });
});
