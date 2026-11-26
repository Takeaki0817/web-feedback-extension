import {
  ISSUE_TYPES,
  classifyPointerGesture,
  generateIssueTitle,
  type Rect,
} from "../domain";
import { dataUrlToBlob, MAX_SCREENSHOTS } from "../shared/data-url";
import type {
  CaptureArea,
  CaptureSuccess,
  DiscardReportSuccess,
  ExtensionRequest,
  ExtensionResponse,
  FailureResponse,
  IssueKind,
  PageContext,
  PageSettingsResponse,
  ReportFormInput,
  ReportSuccess,
} from "../shared/contracts";
import { ISSUE_KIND_LABELS } from "../shared/contracts";
import { detectBrowserLabel, sanitizePageUrl } from "../shared/privacy";
import { SETTINGS_STORAGE_KEY } from "../platform/settings";
import { CaptureGenerationGuard } from "./capture-generation";
import { CONTENT_STYLES } from "./styles";

const HELP_TEXT_ID = "web-feedback-help-text";
const SELECTION_BOX_INSET = 4;

type Point = { x: number; y: number };

type PointerStart = {
  point: Point;
  elementRect: Rect | null;
};

type ControllerState = "idle" | "selecting" | "capturing" | "reporting" | "sending";

type CaptureItem = {
  dataUrl: string;
  blob: Blob;
  previewUrl: string;
  area: CaptureArea;
};

const IMAGE_MINUS_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M21 9v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7"/>' +
  '<line x1="16" x2="22" y1="5" y2="5"/>' +
  '<circle cx="9" cy="9" r="2"/>' +
  '<path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>' +
  "</svg>";

function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

export type FeedbackControllerDependencies = Readonly<{
  // payload に ExtensionRequest 型を付け、送信フィールドの取り違え（例:
  // screenshotDataUrl vs screenshotDataUrls）をコンパイル時に検出できるようにする。
  sendMessage: <T>(message: ExtensionRequest) => Promise<ExtensionResponse<T>>;
  nextFrame: () => Promise<void>;
  dataUrlToBlob: (dataUrl: string) => Promise<Blob>;
  randomUUID: () => string;
  createObjectURL: (blob: Blob) => string;
  revokeObjectURL: (url: string) => void;
}>;

const DEFAULT_DEPENDENCIES: FeedbackControllerDependencies = {
  sendMessage,
  nextFrame: nextAnimationFrame,
  dataUrlToBlob,
  randomUUID: () => crypto.randomUUID(),
  createObjectURL: (blob) => URL.createObjectURL(blob),
  revokeObjectURL: (url) => URL.revokeObjectURL(url),
};

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

function createPageContext(): PageContext {
  const sanitizedUrl = sanitizePageUrl(window.location.href);
  return {
    url: sanitizedUrl,
    title: document.title || "Untitled page",
    origin: window.location.origin,
    browser: detectBrowserLabel(navigator.userAgent),
    viewport: { width: window.innerWidth, height: window.innerHeight },
    devicePixelRatio: window.devicePixelRatio,
  };
}

/** 送信先の設定で使う形（origin + パス）で現在のページを表す。 */
function currentRouteLabel(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

async function sendMessage<T>(message: ExtensionRequest): Promise<ExtensionResponse<T>> {
  return chrome.runtime.sendMessage(message) as Promise<ExtensionResponse<T>>;
}

function rectFromElementAtPoint(x: number, y: number, overlay: HTMLElement): Rect | null {
  const previousPointerEvents = overlay.style.pointerEvents;
  let element: Element | null;
  overlay.style.pointerEvents = "none";
  try {
    element = document.elementFromPoint(x, y);
  } finally {
    overlay.style.pointerEvents = previousPointerEvents;
  }

  if (!(element instanceof Element)) {
    return null;
  }

  if (element instanceof HTMLIFrameElement) {
    const frameRect = element.getBoundingClientRect();
    try {
      const frameDocument = element.contentDocument;
      const nestedElement = frameDocument?.elementFromPoint(x - frameRect.left, y - frameRect.top);
      if (nestedElement) {
        const nestedRect = nestedElement.getBoundingClientRect();
        return {
          x: frameRect.left + nestedRect.left,
          y: frameRect.top + nestedRect.top,
          width: nestedRect.width,
          height: nestedRect.height,
        };
      }
    } catch {
      // Cross-origin frames are intentionally captured as one element.
    }
  }

  const rect = element.getBoundingClientRect();
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
}

export class FeedbackController {
  private readonly host: HTMLElement;
  private readonly shadow: ShadowRoot;
  private readonly selectionLayer: HTMLDivElement;
  private readonly selectionBox: HTMLDivElement;
  private readonly captureHint: HTMLDivElement;
  private readonly panel: HTMLElement;
  private readonly dependencies: FeedbackControllerDependencies;
  private readonly captureGeneration = new CaptureGenerationGuard();
  private state: ControllerState = "idle";
  private pointerStart: PointerStart | null = null;
  private currentElementRect: Rect | null = null;
  private currentArea: CaptureArea | null = null;
  private operationId = "";
  // 撮影順のキャプチャ（最大 MAX_SCREENSHOTS 枚）。previewUrl は各要素で個別に
  // createObjectURL し、削除時に revoke する。
  private captures: CaptureItem[] = [];
  private titleWasEdited = false;
  private issueCreated = false;
  // 一度でも送信した（＝サーバ側に retry record が作られうる）ら true。以降は
  // キャプチャの追加・削除 UI を凍結する。RETRY_REPORT は画像を送らないため、
  // 送信後にキャプチャを変えると本文と乖離する。それを防ぐための凍結。
  private reportSubmitted = false;
  private configuredRepository = "";
  // 送信先を最後に解決したページ（origin + パス）。SPA の遷移で変わったら送信前に引き直す。
  private repositorySettingsRoute = "";
  private repositorySettingsLoading = false;
  private repositorySettingsRequestId = 0;
  private repositorySettingsErrorVisible = false;
  private panelLeft = 0;
  private panelTop = 0;

  constructor(
    host: HTMLElement,
    dependencies: FeedbackControllerDependencies = DEFAULT_DEPENDENCIES,
  ) {
    this.host = host;
    this.dependencies = dependencies;
    this.shadow = host.attachShadow({ mode: "open" });
    this.shadow.innerHTML = `
      <style>${CONTENT_STYLES}</style>
      <div class="selection-layer" hidden>
        <div class="selection-box" aria-hidden="true"></div>
        <div class="capture-hint" role="status">クリックで要素を選択。ドラッグで自由範囲を選択。Escでパネルに戻ります。</div>
      </div>
      <aside class="report-panel" aria-labelledby="report-title" hidden>
        <div class="panel-rail" aria-hidden="true"></div>
        <header class="panel-header" tabindex="0" aria-label="報告パネルを移動。矢印キーでも移動できます">
          <div>
            <p class="eyebrow">WEB FEEDBACK</p>
            <h2 id="report-title">この箇所を報告</h2>
          </div>
          <button class="icon-button close-button" type="button" aria-label="報告を閉じる">×</button>
        </header>
        <form class="report-form" novalidate>
          <figure class="preview-frame">
            <div class="preview-caption-row">
              <span class="capture-caption">キャプチャ</span>
              <span class="help-anchor">
                <button class="help-button" type="button" aria-describedby="${HELP_TEXT_ID}" aria-label="キャプチャ操作の説明">?</button>
                <span class="help-tooltip" id="${HELP_TEXT_ID}" role="tooltip">
                  <span class="help-tooltip-title">キャプチャ操作</span>
                  <ul>
                    <li>要素にホバーで範囲が自動フィット</li>
                    <li>クリックでその要素を選択</li>
                    <li>ドラッグで自由範囲を選択</li>
                    <li>Escで選択を取り消してパネルに戻る</li>
                  </ul>
                </span>
              </span>
            </div>
            <div class="preview-body">
              <div class="preview-list" role="list"></div>
              <div class="capture-placeholder">
                <p>報告したい箇所のスクリーンショットを撮影します。</p>
                <button class="secondary-button capture-start-button" type="button">範囲をキャプチャ</button>
              </div>
              <button class="secondary-button add-capture-button" type="button" hidden>追加キャプチャ</button>
            </div>
          </figure>
          <fieldset class="kind-fieldset">
            <legend>指摘の種類</legend>
            <div class="kind-options"></div>
          </fieldset>
          <div class="field">
            <label for="feedback-description">指摘内容 <span aria-hidden="true">*</span></label>
            <textarea id="feedback-description" name="description" rows="4" maxlength="2000" required aria-errormessage="description-error"></textarea>
            <p class="field-error" id="description-error"><span aria-hidden="true">!</span> 指摘内容を入力してください。</p>
          </div>
          <div class="field">
            <label for="feedback-notes">補足 <span class="optional">任意</span></label>
            <textarea id="feedback-notes" name="notes" rows="2" maxlength="2000"></textarea>
          </div>
          <div class="repository-card">
            <span>送信先</span>
            <strong class="repository-value">確認中…</strong>
            <button class="text-button open-options-button" type="button">設定を開く</button>
          </div>
          <details class="advanced-options">
            <summary>高度なオプション</summary>
            <div class="field advanced-field">
              <label for="feedback-title">Issueタイトル</label>
              <input id="feedback-title" name="title" type="text" maxlength="120" required />
            </div>
          </details>
          <div class="status" aria-live="polite" aria-atomic="true"></div>
          <div class="error-banner" role="alert" hidden></div>
          <div class="result" hidden></div>
          <p class="data-disclosure">作成すると、画像・入力内容・ページURL・ページ名・ブラウザ情報を表示中の送信先GitHubリポジトリへ送信します。開発者のサーバーや外部画像ストレージには送信しません。</p>
          <div class="panel-actions">
            <button class="secondary-button cancel-button" type="button">破棄</button>
            <button class="primary-button submit-button" type="submit">GitHub Issueを作成</button>
          </div>
        </form>
      </aside>
    `;

    this.selectionLayer = this.requiredElement<HTMLDivElement>(".selection-layer");
    this.selectionBox = this.requiredElement<HTMLDivElement>(".selection-box");
    this.captureHint = this.requiredElement<HTMLDivElement>(".capture-hint");
    this.panel = this.requiredElement<HTMLElement>(".report-panel");
    this.bindEvents();
  }

  async begin(): Promise<void> {
    if (this.state === "sending") {
      return;
    }
    this.invalidateCapture();
    if (!(await this.discardCurrentOperation())) return;
    this.resetReport();
    this.openReportPanel();
  }

  private openReportPanel(): void {
    this.captureGeneration.start();
    this.state = "reporting";
    this.selectionLayer.hidden = true;
    this.selectionLayer.style.pointerEvents = "none";
    this.selectionBox.hidden = true;
    this.pointerStart = null;
    this.currentElementRect = null;
    this.showCapturePlaceholder();
    this.panel.hidden = false;
    this.panel.classList.remove("is-minimized");
    this.host.style.pointerEvents = "none";
    this.panel.style.pointerEvents = "auto";
    this.panelLeft = Math.max(16, window.innerWidth - 416);
    this.panelTop = 16;
    this.applyPanelPosition();

    this.seedReportFields();

    this.requiredElement<HTMLTextAreaElement>("#feedback-description").focus({
      preventScroll: true,
    });

    void this.refreshRepositorySettings();
  }

  /** 種類の選択肢を既定（最初の種類）で描き直し、タイトルを初期値にする。 */
  private seedReportFields(): void {
    const kindOptions = this.requiredElement<HTMLElement>(".kind-options");
    kindOptions.replaceChildren(
      ...ISSUE_TYPES.map((kind, index) => {
        const label = document.createElement("label");
        label.className = "kind-option";
        const input = document.createElement("input");
        input.type = "radio";
        input.name = "kind";
        input.value = kind;
        input.checked = index === 0;
        label.append(input, document.createTextNode(ISSUE_KIND_LABELS[kind]));
        return label;
      }),
    );

    const title = this.requiredElement<HTMLInputElement>("#feedback-title");
    title.value = generateIssueTitle("Bug", "指摘内容を入力してください");
  }

  private showCapturePlaceholder(): void {
    // captures は空の想定（report 開始時）。一覧・追加導線を初期状態へ。
    this.renderCaptureList();
  }

  private startCapture(): void {
    if (this.state !== "reporting") return;
    // 送信後はキャプチャ追加を凍結する。
    if (this.reportSubmitted) return;
    // 3 枚上限をコードでも強制する（追加導線は上限で隠れるが二重の防御）。
    if (this.captures.length >= MAX_SCREENSHOTS) return;
    this.invalidateCapture();
    this.captureGeneration.start();
    this.state = "selecting";
    this.panel.classList.add("is-minimized");
    this.selectionLayer.hidden = false;
    this.selectionLayer.style.pointerEvents = "auto";
    this.selectionBox.hidden = true;
    this.captureHint.hidden = false;
    this.pointerStart = null;
    this.currentElementRect = null;
  }

  private cancelCapture(): void {
    this.invalidateCapture();
    // 追加キャプチャの選択を Esc で取り消した場合、既存キャプチャと入力済みの
    // フォームを保持したままパネル表示へ戻す（フォームを再初期化しない）。
    // まだ 1 枚も無ければ従来どおり初期状態のパネルを開く。
    if (this.captures.length > 0) {
      this.restorePanelView();
      return;
    }
    this.openReportPanel();
  }

  /** フォーム内容を保持したまま、選択オーバーレイからパネル表示へ戻す。 */
  private restorePanelView(): void {
    this.captureGeneration.start();
    this.state = "reporting";
    this.selectionLayer.hidden = true;
    this.selectionLayer.style.pointerEvents = "none";
    this.selectionBox.hidden = true;
    this.captureHint.hidden = true;
    this.pointerStart = null;
    this.currentElementRect = null;
    this.panel.hidden = false;
    this.panel.classList.remove("is-minimized");
    this.host.style.pointerEvents = "none";
    this.panel.style.pointerEvents = "auto";
    this.renderCaptureList();
  }

  private requiredElement<T extends Element>(selector: string): T {
    const element = this.shadow.querySelector<T>(selector);
    if (!element) {
      throw new Error(`Missing content UI element: ${selector}`);
    }
    return element;
  }

  private bindEvents(): void {
    this.selectionLayer.addEventListener("pointermove", (event) => this.onPointerMove(event));
    this.selectionLayer.addEventListener("pointerdown", (event) => this.onPointerDown(event));
    this.selectionLayer.addEventListener("pointerup", (event) => void this.onPointerUp(event));
    this.selectionLayer.addEventListener("pointercancel", () => this.cancelPointer());

    this.requiredElement<HTMLButtonElement>(".help-button").addEventListener(
      "pointerdown",
      (event) => event.stopPropagation(),
    );
    this.requiredElement<HTMLButtonElement>(".capture-start-button").addEventListener(
      "click",
      () => this.startCapture(),
    );
    this.requiredElement<HTMLButtonElement>(".add-capture-button").addEventListener(
      "click",
      () => this.startCapture(),
    );
    this.requiredElement<HTMLButtonElement>(".close-button").addEventListener("click", () =>
      void this.close(),
    );
    this.requiredElement<HTMLButtonElement>(".cancel-button").addEventListener("click", () =>
      void this.close(),
    );
    this.requiredElement<HTMLButtonElement>(".open-options-button").addEventListener(
      "click",
      () => void this.openOptionsAndRefreshSettings(),
    );

    const form = this.requiredElement<HTMLFormElement>(".report-form");
    form.addEventListener("submit", (event) => void this.onSubmit(event));
    form.addEventListener("input", (event) => this.onFormInput(event));

    const header = this.requiredElement<HTMLElement>(".panel-header");
    header.addEventListener("pointerdown", (event) => this.onPanelPointerDown(event));
    header.addEventListener("keydown", (event) => this.onPanelKeyDown(event));
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || this.state === "idle" || this.state === "sending") {
        return;
      }
      event.preventDefault();
      if (this.state === "selecting" || this.state === "capturing") {
        this.cancelCapture();
        return;
      }
      void this.close();
    });

    this.watchSettingsChanges();
  }

  private watchSettingsChanges(): void {
    const storage = (globalThis as { chrome?: typeof chrome }).chrome?.storage;
    if (!storage?.onChanged) return;
    storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local" || !(SETTINGS_STORAGE_KEY in changes)) return;
      if (this.state === "idle" || this.state === "sending") return;
      void this.refreshRepositorySettings();
    });
  }

  private onPointerMove(event: PointerEvent): void {
    if (this.state !== "selecting") {
      return;
    }

    if (this.pointerStart) {
      const gesture = classifyPointerGesture(this.pointerStart.point, {
        x: event.clientX,
        y: event.clientY,
      });
      if (gesture.kind === "freeform") {
        this.drawRect(gesture.rect, true);
      }
      return;
    }

    const rect = rectFromElementAtPoint(event.clientX, event.clientY, this.selectionLayer);
    this.currentElementRect = rect;
    if (rect && rect.width > 0 && rect.height > 0) {
      this.drawRect(rect, false);
    }
  }

  private onPointerDown(event: PointerEvent): void {
    if (this.state !== "selecting" || event.button !== 0) {
      return;
    }
    event.preventDefault();
    this.selectionLayer.setPointerCapture(event.pointerId);
    this.pointerStart = {
      point: { x: event.clientX, y: event.clientY },
      elementRect: this.currentElementRect,
    };
  }

  private async onPointerUp(event: PointerEvent): Promise<void> {
    if (this.state !== "selecting" || !this.pointerStart) {
      return;
    }

    const start = this.pointerStart;
    this.pointerStart = null;
    if (this.selectionLayer.hasPointerCapture(event.pointerId)) {
      this.selectionLayer.releasePointerCapture(event.pointerId);
    }

    const gesture = classifyPointerGesture(start.point, {
      x: event.clientX,
      y: event.clientY,
    });
    const rect =
      gesture.kind === "freeform"
        ? gesture.rect
        : rectFromElementAtPoint(event.clientX, event.clientY, this.selectionLayer) ??
          start.elementRect;

    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return;
    }

    const area: CaptureArea = {
      mode: gesture.kind === "freeform" ? "freeform" : "element",
      ...rect,
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
    await this.capture(area);
  }

  private cancelPointer(): void {
    this.pointerStart = null;
  }

  private drawRect(rect: Rect, isFreeform: boolean): void {
    this.selectionBox.hidden = false;
    this.selectionBox.dataset.mode = isFreeform ? "freeform" : "element";
    // The visible box is padded ~4px outside the true element bounds for a
    // rounded, breathable outline; the capture crop area still uses `rect`.
    const inset = SELECTION_BOX_INSET;
    this.selectionBox.style.transform = `translate(${rect.x - inset}px, ${rect.y - inset}px)`;
    this.selectionBox.style.width = `${Math.max(0, rect.width) + inset * 2}px`;
    this.selectionBox.style.height = `${Math.max(0, rect.height) + inset * 2}px`;
  }

  private async capture(area: CaptureArea): Promise<void> {
    const generation = this.captureGeneration.start();
    // operationId は報告開始時（resetReport）に採番済み。複数キャプチャで共有する。
    const operationId = this.operationId || this.dependencies.randomUUID();
    this.operationId = operationId;
    this.state = "capturing";
    this.currentArea = area;
    this.host.style.visibility = "hidden";

    try {
      await this.dependencies.nextFrame();
      if (!this.captureGeneration.isCurrent(generation)) return;
      await this.dependencies.nextFrame();
      if (!this.captureGeneration.isCurrent(generation)) return;
      const response = await this.dependencies.sendMessage<CaptureSuccess>({
        type: "CAPTURE_REQUEST",
        operationId,
        area,
        page: createPageContext(),
      });
      if (!this.captureGeneration.isCurrent(generation)) return;
      if (!response.ok) {
        throw response;
      }
      const screenshotBlob = await this.dependencies.dataUrlToBlob(response.dataUrl);
      if (!this.captureGeneration.isCurrent(generation)) return;
      // 撮影順に追記する（上限 MAX_SCREENSHOTS）。上限に達していれば無視する。
      if (this.captures.length < MAX_SCREENSHOTS) {
        this.captures.push({
          dataUrl: response.dataUrl,
          blob: screenshotBlob,
          previewUrl: this.dependencies.createObjectURL(screenshotBlob),
          area,
        });
      }
    } catch (error) {
      if (!this.captureGeneration.isCurrent(generation)) return;
      this.state = "selecting";
      this.host.style.visibility = "visible";
      const failure = error as FailureResponse;
      this.showSelectionError(
        failure.error?.message ?? "スクリーンショットを取得できませんでした。",
      );
      return;
    } finally {
      if (this.captureGeneration.isCurrent(generation)) {
        this.host.style.visibility = "visible";
      }
    }

    if (!this.captureGeneration.isCurrent(generation)) return;
    await this.showReportPanel(generation);
  }

  private showSelectionError(message: string): void {
    this.captureHint.textContent = message;
    window.setTimeout(() => {
      this.captureHint.textContent =
        "クリックで要素を選択。ドラッグで自由範囲を選択。Escでパネルに戻ります。";
    }, 5_000);
  }

  private async showReportPanel(generation: number): Promise<void> {
    if (
      !this.captureGeneration.isCurrent(generation) ||
      !this.currentArea ||
      this.captures.length === 0
    ) {
      return;
    }
    this.state = "reporting";
    this.selectionLayer.hidden = true;
    this.selectionLayer.style.pointerEvents = "none";
    this.captureHint.hidden = true;
    this.panel.hidden = false;
    this.panel.classList.remove("is-minimized");
    this.host.style.pointerEvents = "none";
    this.panel.style.pointerEvents = "auto";
    this.panelLeft = Math.max(16, window.innerWidth - 416);
    this.panelTop = 16;
    this.applyPanelPosition();

    this.renderCaptureList();

    this.updateGeneratedTitle();
    this.requiredElement<HTMLTextAreaElement>("#feedback-description").focus({
      preventScroll: true,
    });
  }

  /**
   * キャプチャ一覧・プレースホルダ・追加導線・キャプションを現在の captures に
   * 合わせて描画する。0 枚ならプレースホルダへ戻す。各プレビューはホバーで
   * image-minus 削除ボタンを表示する。1 枚時は従来と同じ見え方を保つ。
   */
  private renderCaptureList(): void {
    const list = this.requiredElement<HTMLElement>(".preview-list");
    const placeholder = this.requiredElement<HTMLElement>(".capture-placeholder");
    const addButton = this.requiredElement<HTMLButtonElement>(".add-capture-button");
    const caption = this.requiredElement<HTMLElement>(".capture-caption");

    if (this.captures.length === 0) {
      list.replaceChildren();
      list.hidden = true;
      placeholder.hidden = false;
      addButton.hidden = true;
      caption.textContent = "キャプチャ";
      return;
    }

    list.hidden = false;
    placeholder.hidden = true;
    caption.textContent =
      this.captures.length === 1
        ? this.captures[0]?.area.mode === "element"
          ? "要素キャプチャ"
          : "自由範囲キャプチャ"
        : `キャプチャ ${this.captures.length}枚`;

    list.replaceChildren(
      ...this.captures.map((item, index) => {
        const figure = document.createElement("div");
        figure.className = "preview-item";
        figure.setAttribute("role", "listitem");

        const image = document.createElement("img");
        image.className = "preview";
        image.alt =
          this.captures.length === 1
            ? "選択した範囲のスクリーンショット"
            : `キャプチャ ${index + 1}枚目`;
        image.src = item.previewUrl;

        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "icon-button preview-remove-button";
        remove.setAttribute("aria-label", `キャプチャ ${index + 1}枚目を削除`);
        remove.innerHTML = IMAGE_MINUS_ICON_SVG;
        // 送信後は削除を凍結する（retry と本文の乖離防止）。
        remove.disabled = this.reportSubmitted;
        remove.addEventListener("click", () => this.removeCapture(index));

        figure.append(image, remove);
        return figure;
      }),
    );

    // 上限未満、かつ未送信のときだけ追加導線を出す（3 枚 or 送信後は無効化）。
    addButton.hidden = this.captures.length >= MAX_SCREENSHOTS || this.reportSubmitted;
  }

  /** 指定インデックスのキャプチャを取り除く。0 枚になったらプレースホルダへ戻す。 */
  private removeCapture(index: number): void {
    // 送信後は凍結（防御的に二重チェック）。
    if (this.reportSubmitted) return;
    const [removed] = this.captures.splice(index, 1);
    if (removed) {
      this.dependencies.revokeObjectURL(removed.previewUrl);
    }
    this.renderCaptureList();
  }

  private onFormInput(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
      return;
    }
    if (target.checkValidity()) {
      target.removeAttribute("aria-invalid");
    }
    if (target.id === "feedback-title") {
      this.titleWasEdited = true;
      return;
    }
    if (target.name === "description" || target.name === "kind") {
      this.updateGeneratedTitle();
    }
  }

  private updateGeneratedTitle(): void {
    if (this.titleWasEdited) {
      return;
    }
    const description = this.requiredElement<HTMLTextAreaElement>("#feedback-description").value;
    const selectedKind = this.shadow.querySelector<HTMLInputElement>('input[name="kind"]:checked');
    const title = this.requiredElement<HTMLInputElement>("#feedback-title");
    title.value = generateIssueTitle(
      (selectedKind?.value as IssueKind | undefined) ?? "Bug",
      description.trim() || "指摘内容を入力してください",
    );
  }

  private syncAriaInvalid(target: EventTarget | null): void {
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
      return;
    }
    if (target.checkValidity()) {
      target.removeAttribute("aria-invalid");
    } else {
      target.setAttribute("aria-invalid", "true");
    }
  }

  private async onSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const formElement = event.currentTarget as HTMLFormElement;
    // パネルを開いた後にページ内で移動していたら、今のページの送信先を引き直す。
    // 表示していた送信先と変わった時は送らずに止め、新しい送信先を見せてから押し直してもらう。
    if (!this.reportSubmitted && this.repositorySettingsRoute !== currentRouteLabel()) {
      const shownRepository = this.configuredRepository;
      await this.refreshRepositorySettings();
      if (
        shownRepository &&
        this.configuredRepository &&
        this.configuredRepository !== shownRepository
      ) {
        this.showError(
          `ページが移動したため、送信先が ${this.configuredRepository} に変わりました。確認して、もう一度作成してください。`,
          false,
        );
        return;
      }
    }
    const input = this.collectReportForm(formElement);
    if (!input) return;

    const representativeArea = this.captures.at(-1)?.area;
    if (!representativeArea || this.captures.length === 0) {
      this.showError("スクリーンショットが見つかりません。もう一度選択してください。", false);
      return;
    }

    // 送信＝サーバ側に retry record が作られうる。以降キャプチャの追加・削除を
    // 凍結する（RETRY_REPORT は画像を送らないため乖離を防ぐ）。
    this.reportSubmitted = true;
    this.requiredElement<HTMLElement>(".result").hidden = true;
    this.setSending(true, "GitHub Issueを作成しています…");
    const response = await this.dependencies.sendMessage<ReportSuccess>({
      type: "SUBMIT_REPORT",
      operationId: this.operationId,
      form: input,
      page: createPageContext(),
      // 残存キャプチャに対応する代表 area（最後の残存キャプチャ）を送る。
      area: representativeArea,
      // 撮影順の全キャプチャを送る（最大 MAX_SCREENSHOTS 枚）。
      screenshotDataUrls: this.captures.map((item) => item.dataUrl),
    }).catch((): FailureResponse => ({
      ok: false,
      error: {
        code: "UNKNOWN_ERROR",
        message: "Service Workerから応答がありません。再試行してください。",
        retryable: true,
      },
    }));

    this.setSending(false, "");
    this.handleReportResponse(response);
  }

  private collectReportForm(form: HTMLFormElement): ReportFormInput | null {
    const description = this.requiredElement<HTMLTextAreaElement>("#feedback-description");
    this.syncAriaInvalid(description);
    if (!form.checkValidity()) {
      form.reportValidity();
      const firstInvalid = form.querySelector<
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >(":invalid");
      const containingDetails = firstInvalid?.closest("details");
      if (containingDetails) containingDetails.open = true;
      firstInvalid?.focus();
      return null;
    }

    if (this.repositorySettingsLoading) {
      this.showError("送信先を確認中です。少し待ってからもう一度お試しください。", false);
      return null;
    }

    const repository = this.configuredRepository;
    if (!repository) {
      this.showError(
        `このページ（${currentRouteLabel()}）の送信先リポジトリを設定してください。`,
        false,
      );
      return null;
    }

    const selectedKind = this.requiredElement<HTMLInputElement>('input[name="kind"]:checked');
    return {
      kind: selectedKind.value as IssueKind,
      description: description.value.trim(),
      notes: this.requiredElement<HTMLTextAreaElement>("#feedback-notes").value.trim(),
      repository,
      title: this.requiredElement<HTMLInputElement>("#feedback-title").value.trim(),
    };
  }

  private handleReportResponse(response: ExtensionResponse<ReportSuccess>): void {
    if (response.ok) {
      this.state = "reporting";
      this.hideError();
      // 送信済みの報告を閉じ、同じパネルで次の指摘を書けるように入力欄を空にする。
      // 失敗時は入力を保つ（再試行のため）ので、この処理は成功時だけ行う。
      this.prepareNextReport();
      const result = this.requiredElement<HTMLElement>(".result");
      result.hidden = false;
      result.replaceChildren(document.createTextNode("作成しました。 "));
      const link = document.createElement("a");
      link.href = response.issueUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "Issueを開く";
      result.append(link);
      if (response.warnings.length > 0) {
        const warning = document.createElement("p");
        warning.textContent = response.warnings.join(" ");
        result.append(warning);
      }
      this.requiredElement<HTMLElement>(".status").textContent =
        "GitHub Issueを作成しました。続けて次の指摘を入力できます。";
      this.requiredElement<HTMLTextAreaElement>("#feedback-description").focus({
        preventScroll: true,
      });
      return;
    }

    this.state = "reporting";
    this.showError(response.error.message, response.error.retryable, response.error.issueUrl);
  }

  private showError(message: string, retryable: boolean, issueUrl?: string): void {
    const banner = this.requiredElement<HTMLElement>(".error-banner");
    banner.hidden = false;
    banner.replaceChildren(document.createTextNode(message));
    if (issueUrl) {
      this.issueCreated = true;
      const link = document.createElement("a");
      link.href = issueUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "作成済みIssueを開く";
      banner.append(document.createElement("br"), link);
    }
    if (retryable) {
      const retryButton = document.createElement("button");
      retryButton.type = "button";
      retryButton.className = "retry-button";
      retryButton.textContent = "同じIssueへ再試行";
      retryButton.addEventListener("click", () => void this.retry());
      banner.append(document.createElement("br"), retryButton);
    }
    this.applyIssueCreatedLock();
  }

  private hideError(): void {
    this.requiredElement<HTMLElement>(".error-banner").hidden = true;
    this.repositorySettingsErrorVisible = false;
  }

  private async retry(): Promise<void> {
    const formElement = this.requiredElement<HTMLFormElement>(".report-form");
    const form = this.collectReportForm(formElement);
    if (!form) return;
    this.setSending(true, "前回の続きから再試行しています…");
    const response = await this.dependencies.sendMessage<ReportSuccess>({
      type: "RETRY_REPORT",
      operationId: this.operationId,
      form,
    }).catch((): FailureResponse => ({
      ok: false,
      error: {
        code: "UNKNOWN_ERROR",
        message: "再試行の応答がありません。",
        retryable: true,
      },
    }));
    this.setSending(false, "");
    this.handleReportResponse(response);
  }

  private async openOptionsAndRefreshSettings(): Promise<void> {
    await this.dependencies.sendMessage<DiscardReportSuccess>({ type: "OPEN_OPTIONS" });
    let refreshed = false;
    const cleanup = () => {
      window.removeEventListener("focus", refreshOnReturn);
      document.removeEventListener("visibilitychange", refreshOnReturn);
    };
    const refreshOnReturn = () => {
      if (refreshed || document.visibilityState !== "visible") return;
      refreshed = true;
      cleanup();
      void this.refreshRepositorySettings();
    };
    window.addEventListener("focus", refreshOnReturn);
    document.addEventListener("visibilitychange", refreshOnReturn);
  }

  private async refreshRepositorySettings(): Promise<void> {
    const requestId = this.repositorySettingsRequestId + 1;
    this.repositorySettingsRequestId = requestId;
    this.repositorySettingsLoading = true;
    this.configuredRepository = "";
    this.repositorySettingsRoute = currentRouteLabel();
    const submitButton = this.requiredElement<HTMLButtonElement>(".submit-button");
    submitButton.disabled = true;
    const repositoryElement = this.requiredElement<HTMLElement>(".repository-value");
    repositoryElement.textContent = "確認中…";
    repositoryElement.dataset.repository = "";

    const settings = await this.dependencies.sendMessage<PageSettingsResponse>({
      type: "GET_PAGE_SETTINGS",
      url: window.location.href,
    }).catch((): FailureResponse => ({
      ok: false,
      error: {
        code: "UNKNOWN_ERROR",
        message: "設定を読み込めませんでした。",
        retryable: true,
      },
    }));

    if (requestId !== this.repositorySettingsRequestId) return;
    if (this.state === "idle") return;

    this.repositorySettingsLoading = false;
    if (settings.ok && settings.repository) {
      this.configuredRepository = settings.repository;
      repositoryElement.textContent = settings.repository;
      repositoryElement.dataset.repository = settings.repository;
      submitButton.disabled = false;
      if (this.repositorySettingsErrorVisible) this.hideError();
      return;
    }

    repositoryElement.textContent = "未設定";
    this.repositorySettingsErrorVisible = true;
    this.showError(
      `このページ（${currentRouteLabel()}）の送信先リポジトリを設定してください。`,
      false,
    );
  }

  private setSending(sending: boolean, status: string): void {
    this.state = sending ? "sending" : "reporting";
    this.shadow
      .querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement>(
        "input, textarea, button",
      )
      .forEach((control) => {
        control.disabled = sending;
      });
    const button = this.requiredElement<HTMLButtonElement>(".submit-button");
    button.textContent = sending ? "作成中…" : "GitHub Issueを作成";
    this.requiredElement<HTMLElement>(".status").textContent = status;
    if (!sending) {
      this.applyIssueCreatedLock();
      // 送信後は setSending(false) が全ボタンを再有効化するため、キャプチャの
      // 追加・削除の凍結を再適用する（reportSubmitted を尊重した再描画）。
      if (this.reportSubmitted && this.captures.length > 0) {
        this.renderCaptureList();
      }
    }
  }

  private onPanelPointerDown(event: PointerEvent): void {
    const target = event.target;
    if (event.button !== 0 || target instanceof HTMLButtonElement) {
      return;
    }
    const header = event.currentTarget as HTMLElement;
    const startX = event.clientX;
    const startY = event.clientY;
    const initialLeft = this.panelLeft;
    const initialTop = this.panelTop;
    header.setPointerCapture(event.pointerId);

    const move = (moveEvent: PointerEvent) => {
      this.panelLeft = initialLeft + moveEvent.clientX - startX;
      this.panelTop = initialTop + moveEvent.clientY - startY;
      this.applyPanelPosition();
    };
    const stop = () => {
      header.removeEventListener("pointermove", move);
      header.removeEventListener("pointerup", stop);
      header.removeEventListener("pointercancel", stop);
    };
    header.addEventListener("pointermove", move);
    header.addEventListener("pointerup", stop);
    header.addEventListener("pointercancel", stop);
  }

  private onPanelKeyDown(event: KeyboardEvent): void {
    const delta = event.shiftKey ? 20 : 8;
    if (event.key === "ArrowLeft") this.panelLeft -= delta;
    else if (event.key === "ArrowRight") this.panelLeft += delta;
    else if (event.key === "ArrowUp") this.panelTop -= delta;
    else if (event.key === "ArrowDown") this.panelTop += delta;
    else return;
    event.preventDefault();
    this.applyPanelPosition();
  }

  private applyPanelPosition(): void {
    const width = Math.min(400, window.innerWidth - 32);
    const height = Math.min(this.panel.offsetHeight || 640, window.innerHeight - 32);
    this.panelLeft = clamp(this.panelLeft, 16, Math.max(16, window.innerWidth - width - 16));
    this.panelTop = clamp(this.panelTop, 16, Math.max(16, window.innerHeight - height - 16));
    this.panel.style.left = `${this.panelLeft}px`;
    this.panel.style.top = `${this.panelTop}px`;
  }

  private async close(): Promise<void> {
    if (this.state === "sending") {
      return;
    }
    this.invalidateCapture();
    if (!(await this.discardCurrentOperation())) return;
    this.state = "idle";
    this.selectionLayer.hidden = true;
    this.captureHint.hidden = true;
    this.panel.hidden = true;
    this.panel.classList.remove("is-minimized");
    this.host.style.pointerEvents = "none";
    this.resetReport();
  }

  private invalidateCapture(): void {
    this.captureGeneration.invalidate();
    this.host.style.visibility = "visible";
  }

  private async discardCurrentOperation(): Promise<boolean> {
    if (!this.operationId) return true;
    this.setSending(true, "保存データを破棄しています…");
    const response = await this.dependencies.sendMessage<DiscardReportSuccess>({
      type: "DISCARD_REPORT",
      operationId: this.operationId,
    }).catch((): FailureResponse => ({
      ok: false,
      error: {
        code: "UNKNOWN_ERROR",
        message: "保存データを破棄できませんでした。もう一度お試しください。",
        retryable: true,
      },
    }));
    if (response.ok) return true;

    this.setSending(false, "");
    this.showError(response.error.message, false, response.error.issueUrl);
    return false;
  }

  private resetReport(): void {
    this.releaseCaptureData();
    this.reportSubmitted = false;
    // キャプチャ一覧を初期化してプレースホルダへ戻す。
    this.renderCaptureList();
    this.currentArea = null;
    // 1 報告につき 1 operationId を採番する（複数キャプチャで共有）。
    this.operationId = this.dependencies.randomUUID();
    this.configuredRepository = "";
    this.repositorySettingsRoute = "";
    this.repositorySettingsLoading = false;
    this.repositorySettingsRequestId += 1;
    this.repositorySettingsErrorVisible = false;
    this.titleWasEdited = false;
    this.issueCreated = false;
    this.shadow
      .querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement>(
        "input, textarea, button",
      )
      .forEach((control) => {
        control.disabled = false;
      });
    const form = this.shadow.querySelector<HTMLFormElement>(".report-form");
    form?.reset();
    this.shadow.querySelectorAll("[aria-invalid]").forEach((element) =>
      element.removeAttribute("aria-invalid"),
    );
    const result = this.shadow.querySelector<HTMLElement>(".result");
    if (result) result.hidden = true;
    const submit = this.shadow.querySelector<HTMLButtonElement>(".submit-button");
    if (submit) {
      submit.hidden = false;
      submit.textContent = "GitHub Issueを作成";
    }
    this.hideError();
  }

  /**
   * Issue 作成に成功した後、パネルを開いたまま次の報告へ移る。
   * キャプチャと入力欄を空にし、新しい operationId を採番する。送信先の解決結果と
   * パネルの位置は保つ（resetReport と違い、送信先を引き直さない）。
   */
  private prepareNextReport(): void {
    this.releaseCaptureData();
    this.reportSubmitted = false;
    this.currentArea = null;
    this.operationId = this.dependencies.randomUUID();
    this.titleWasEdited = false;
    this.issueCreated = false;
    // 再試行で作成済みIssueのロックが掛かっていた場合も、次の報告では入力できるようにする。
    this.shadow
      .querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement>(
        "input, textarea, button",
      )
      .forEach((control) => {
        control.disabled = false;
      });
    this.requiredElement<HTMLTextAreaElement>("#feedback-description").value = "";
    this.requiredElement<HTMLTextAreaElement>("#feedback-notes").value = "";
    this.seedReportFields();
    this.shadow.querySelectorAll("[aria-invalid]").forEach((element) =>
      element.removeAttribute("aria-invalid"),
    );
    this.renderCaptureList();
    const submit = this.requiredElement<HTMLButtonElement>(".submit-button");
    submit.hidden = false;
    submit.textContent = "GitHub Issueを作成";
    submit.disabled = this.repositorySettingsLoading || !this.configuredRepository;
  }

  private applyIssueCreatedLock(): void {
    if (!this.issueCreated) return;
    this.shadow
      .querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement>(
        ".report-form input, .report-form textarea, .submit-button",
      )
      .forEach((control) => {
        control.disabled = true;
      });
    this.requiredElement<HTMLElement>(".status").textContent =
      "Issueは作成済みです。内容の変更はGitHub上で行ってください。";
  }

  private releaseCaptureData(): void {
    for (const item of this.captures) {
      this.dependencies.revokeObjectURL(item.previewUrl);
    }
    this.captures = [];
  }
}
