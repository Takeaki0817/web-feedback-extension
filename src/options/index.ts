import { GITHUB_OAUTH_SCOPE } from "../config";
import { parseRepository } from "../github/github-api";
import {
  createDefaultSettings,
  getSettings,
  setSettings,
  type ExtensionSettings,
  type RepositoryTarget,
} from "../platform/settings";
import type {
  ExtensionResponse,
  FailureResponse,
  GithubAuthPollResponse,
  GithubAuthStartResponse,
  GithubAuthStatusResponse,
  IssueKind,
  RepositoryValidationResponse,
} from "../shared/contracts";
import { ISSUE_KIND_LABELS } from "../shared/contracts";
import { normalizeRepositoryInput, normalizeRouteInput } from "../shared/url-normalization";
import "./styles.css";

const app = document.querySelector<HTMLElement>("#app");
if (!app) throw new Error("Options root was not found");

app.innerHTML = `
  <section class="settings-shell" aria-labelledby="page-title">
    <div class="signature-rail" aria-hidden="true"></div>
    <header class="page-header">
      <p class="eyebrow">WEB FEEDBACK / SETTINGS</p>
      <h1 id="page-title">接続と送信先</h1>
      <p>指摘を送るGitHubアカウントと、Webページごとのリポジトリを設定します。</p>
    </header>

    <section class="settings-section auth-section" aria-labelledby="auth-title">
      <div class="section-heading">
        <div>
          <p class="step-label">CONNECTION</p>
          <h2 id="auth-title">GitHub</h2>
        </div>
        <span class="auth-status" data-state="checking">確認中</span>
      </div>
      <p class="auth-account"></p>
      <p class="section-help auth-permission-note"></p>
      <div class="auth-actions">
        <button class="primary-button connect-button" type="button">GitHubに接続</button>
        <button class="secondary-button logout-button" type="button" hidden>接続を解除</button>
      </div>
      <p class="auth-feedback" aria-live="polite" aria-atomic="true"></p>
      <div class="device-flow" hidden>
        <p>GitHubで次のコードを入力してください。</p>
        <div class="device-code-row">
          <code class="device-code"></code>
          <button class="secondary-button copy-code-button" type="button">コードをコピー</button>
        </div>
        <a class="verification-link" target="_blank" rel="noopener noreferrer">GitHubの認証ページを開く</a>
        <p class="device-status" aria-live="polite"></p>
      </div>
    </section>

    <form class="settings-form">
      <section class="settings-section" aria-labelledby="routes-title">
        <div class="section-heading">
          <div>
            <p class="step-label">ROUTING</p>
            <h2 id="routes-title">ページとリポジトリ</h2>
          </div>
          <button class="secondary-button add-route-button" type="button">送信先を追加</button>
        </div>
        <p class="section-help">ページのURL（例: https://app.example.com）と owner/repository を対応させます。パスまで入れると、その配下のページだけに使います（例: https://portal.example.com/docs は /docs 以下）。複数当てはまる時は、パスが最も長い設定を使います。</p>
        <div class="route-list"></div>
      </section>

      <section class="settings-section advanced-section" aria-labelledby="labels-title">
        <details class="advanced-options">
          <summary>
            <span class="step-label">ADVANCED</span>
            <span class="advanced-summary-title">高度なオプション</span>
          </summary>
          <div class="advanced-options-body">
            <div class="section-heading">
              <div>
                <p class="step-label">LABELS</p>
                <h2 id="labels-title">既存ラベルの対応</h2>
              </div>
            </div>
            <p class="section-help">GitHub側に存在するラベル名を入力します。存在しない場合もIssue作成は続行します。</p>
            <div class="label-grid"></div>
          </div>
        </details>
      </section>

      <div class="save-bar">
        <p class="save-status" aria-live="polite"></p>
        <button class="primary-button save-button" type="submit">設定を保存</button>
      </div>
    </form>
  </section>
`;

const ISSUE_KINDS: IssueKind[] = ["Bug", "UI", "Content", "Improvement"];
const settingsForm = requiredElement<HTMLFormElement>(".settings-form");
const routeList = requiredElement<HTMLElement>(".route-list");
const labelGrid = requiredElement<HTMLElement>(".label-grid");
let authPollTimer: number | null = null;
let deviceExpiresAt = 0;
let routeRowSequence = 0;

function requiredElement<T extends Element>(selector: string): T {
  const element = app?.querySelector<T>(selector);
  if (!element) throw new Error(`Missing options element: ${selector}`);
  return element;
}

function renderAuthPermissionNote(): void {
  const note = requiredElement<HTMLElement>(".auth-permission-note");
  const requestedScope = GITHUB_OAUTH_SCOPE.trim() || "repo";
  const scopes = new Set(requestedScope.split(/\s+/u));
  const scopeDescriptions: Record<string, string> = {
    repo: "公開・privateリポジトリへコードやIssue、Webhookなどを含む広範な読み書き",
    public_repo: "公開リポジトリへの読み書き",
    workflow: "GitHub Actionsワークフローの更新",
    user: "ユーザープロフィール情報へのアクセス",
    "user:email": "ユーザーのメールアドレスへのアクセス",
    read: "GitHubの認証画面に表示される読み取り範囲",
    write: "GitHubの認証画面に表示される書き込み範囲",
  };
  const description = [...scopes]
    .map((scope) => `${scope}: ${scopeDescriptions[scope] ?? "GitHubの認証画面に表示される権限"}`)
    .join("。 ");
  const scopeElement = document.createElement("code");
  scopeElement.textContent = requestedScope;
  note.replaceChildren(
    document.createTextNode("接続時にGitHub OAuthの"),
    scopeElement,
    document.createTextNode(
      `権限を要求します。この権限は${description}を許可します。この拡張が実際に使う操作は、アカウント確認、リポジトリ・ラベル・Issueの参照、Issueの作成・更新に限定されます。対象範囲はGitHubアカウントとOrganizationのOAuth／SSOポリシーに従います。`,
    ),
  );
}

renderAuthPermissionNote();

async function sendMessage<T>(message: unknown): Promise<ExtensionResponse<T>> {
  try {
    return (await chrome.runtime.sendMessage(message)) as ExtensionResponse<T>;
  } catch {
    return {
      ok: false,
      error: {
        code: "UNKNOWN_ERROR",
        message: "Service Workerへ接続できませんでした。拡張機能を再読み込みしてください。",
        retryable: true,
      },
    } satisfies FailureResponse;
  }
}

function showSaveStatus(message: string, isError = false): void {
  const status = requiredElement<HTMLElement>(".save-status");
  status.textContent = message;
  status.dataset.state = isError ? "error" : "success";
}

function showAuthFeedback(message: string, isError = false): void {
  const feedback = requiredElement<HTMLElement>(".auth-feedback");
  feedback.textContent = message;
  feedback.dataset.state = isError ? "error" : "success";
}

function createRouteRow(origin = "", repository = ""): HTMLElement {
  routeRowSequence += 1;
  const originId = `route-origin-${routeRowSequence}`;
  const repositoryId = `route-repository-${routeRowSequence}`;
  const row = document.createElement("div");
  row.className = "route-row";
  row.innerHTML = `
    <div class="field">
      <label for="${originId}">ページのURL（パスは任意）</label>
      <input id="${originId}" class="origin-input" type="url" inputmode="url" placeholder="https://app.example.com/docs" required />
    </div>
    <div class="route-arrow" aria-hidden="true">→</div>
    <div class="field">
      <label for="${repositoryId}">GitHubリポジトリ</label>
      <input id="${repositoryId}" class="repository-input" type="text" placeholder="owner/repository" required />
    </div>
    <div class="route-actions">
      <button class="text-button validate-button" type="button">接続テスト</button>
      <button class="icon-button remove-route-button" type="button" aria-label="この送信先を削除">×</button>
    </div>
    <p class="route-status" aria-live="polite"></p>
  `;
  row.querySelector<HTMLInputElement>(".origin-input")!.value = origin;
  row.querySelector<HTMLInputElement>(".repository-input")!.value = repository;
  row.querySelector<HTMLButtonElement>(".remove-route-button")!.addEventListener("click", () => {
    row.remove();
    if (routeList.childElementCount === 0) routeList.append(createRouteRow());
  });
  row.querySelector<HTMLButtonElement>(".validate-button")!.addEventListener("click", () =>
    void validateRoute(row),
  );
  return row;
}

async function validateRoute(row: HTMLElement): Promise<void> {
  const originInput = row.querySelector<HTMLInputElement>(".origin-input")!;
  const repositoryInput = row.querySelector<HTMLInputElement>(".repository-input")!;
  const status = row.querySelector<HTMLElement>(".route-status")!;

  const originValue = originInput.value.trim();
  if (originValue.length > 0) {
    const normalizedOrigin = normalizeRouteInput(originValue);
    if (!normalizedOrigin) {
      originInput.setAttribute("aria-invalid", "true");
      status.textContent = "ページのURLは https://host または https://host/path の形式で入力してください。";
      status.dataset.state = "error";
      return;
    }
    originInput.value = normalizedOrigin;
    originInput.removeAttribute("aria-invalid");
  }

  const normalizedRepository = normalizeRepositoryInput(repositoryInput.value);
  if (!normalizedRepository) {
    repositoryInput.setAttribute("aria-invalid", "true");
    status.textContent = "送信先は owner/repository 形式で入力してください。";
    status.dataset.state = "error";
    return;
  }
  repositoryInput.value = normalizedRepository;
  status.textContent = "GitHubへ接続しています…";
  status.dataset.state = "checking";
  const response = await sendMessage<RepositoryValidationResponse>({
    type: "VALIDATE_REPOSITORY",
    repository: normalizedRepository,
  });
  if (!response.ok) {
    status.textContent = response.error.message;
    status.dataset.state = "error";
    return;
  }
  if (!response.hasIssues || !response.canWrite) {
    status.textContent = "Issuesが無効、または利用できないリポジトリです。";
    status.dataset.state = "error";
    return;
  }
  repositoryInput.value = response.repository;
  if (response.canApplyLabels) {
    status.textContent = `接続できました。ラベル ${response.labels.length}件を確認しました。`;
    status.dataset.state = "success";
  } else {
    status.textContent =
      `Issueを作成できます。ラベル ${response.labels.length}件を確認しましたが、付与にはpush権限が必要です。`;
    status.dataset.state = "warning";
  }
  repositoryInput.removeAttribute("aria-invalid");
}

function renderSettings(settings: ExtensionSettings): void {
  routeList.replaceChildren();
  const routes = Object.entries(settings.repositoryByOrigin);
  for (const [origin, target] of routes) {
    routeList.append(createRouteRow(origin, `${target.owner}/${target.repo}`));
  }
  if (routes.length === 0) routeList.append(createRouteRow());

  labelGrid.replaceChildren(
    ...ISSUE_KINDS.map((kind) => {
      const field = document.createElement("div");
      field.className = "field label-field";
      const label = document.createElement("label");
      label.htmlFor = `label-${kind.toLowerCase()}`;
      label.textContent = `${ISSUE_KIND_LABELS[kind]}（GitHubラベル）`;
      const input = document.createElement("input");
      input.id = label.htmlFor;
      input.name = `label-${kind}`;
      input.type = "text";
      input.placeholder = "GitHubで使うラベル名";
      input.value = settings.labelMapping[kind];
      field.append(label, input);
      return field;
    }),
  );
}

function collectSettings(): ExtensionSettings {
  const settings = createDefaultSettings();
  for (const row of routeList.querySelectorAll<HTMLElement>(".route-row")) {
    const originInput = row.querySelector<HTMLInputElement>(".origin-input")!;
    const repositoryInput = row.querySelector<HTMLInputElement>(".repository-input")!;
    const origin = normalizeRouteInput(originInput.value);
    if (!origin) {
      originInput.setAttribute("aria-invalid", "true");
      throw new Error("ページのURLは https://host または https://host/path の形式で入力してください。");
    }
    originInput.value = origin;
    originInput.removeAttribute("aria-invalid");
    const normalizedRepository = normalizeRepositoryInput(repositoryInput.value);
    if (!normalizedRepository) {
      repositoryInput.setAttribute("aria-invalid", "true");
      throw new Error("送信先は owner/repository 形式で入力してください。");
    }
    repositoryInput.value = normalizedRepository;
    repositoryInput.removeAttribute("aria-invalid");
    const repository: RepositoryTarget = parseRepository(normalizedRepository);
    settings.repositoryByOrigin[origin] = repository;
  }
  for (const kind of ISSUE_KINDS) {
    settings.labelMapping[kind] = requiredElement<HTMLInputElement>(
      `input[name="label-${kind}"]`,
    ).value.trim();
  }
  return settings;
}

function setAuthState(authenticated: boolean, login?: string): void {
  const status = requiredElement<HTMLElement>(".auth-status");
  const account = requiredElement<HTMLElement>(".auth-account");
  const connect = requiredElement<HTMLButtonElement>(".connect-button");
  const logout = requiredElement<HTMLButtonElement>(".logout-button");
  status.textContent = authenticated ? "接続済み" : "未接続";
  status.dataset.state = authenticated ? "connected" : "disconnected";
  account.textContent = authenticated && login ? `@${login} として接続しています。` : "";
  connect.hidden = authenticated;
  logout.hidden = !authenticated;
  if (authenticated) requiredElement<HTMLElement>(".device-flow").hidden = true;
}

async function refreshAuthStatus(): Promise<void> {
  const response = await sendMessage<GithubAuthStatusResponse>({ type: "GITHUB_AUTH_STATUS" });
  if (!response.ok) {
    setAuthState(false);
    showAuthFeedback(response.error.message, true);
    return;
  }
  setAuthState(response.authenticated, response.login);
}

async function startAuthentication(): Promise<void> {
  const button = requiredElement<HTMLButtonElement>(".connect-button");
  showAuthFeedback("");
  button.disabled = true;
  button.textContent = "接続を開始中…";
  const response = await sendMessage<GithubAuthStartResponse>({ type: "GITHUB_AUTH_START" });
  button.disabled = false;
  button.textContent = "GitHubに接続";
  if (!response.ok) {
    showAuthFeedback(response.error.message, true);
    return;
  }
  const flow = requiredElement<HTMLElement>(".device-flow");
  flow.hidden = false;
  requiredElement<HTMLElement>(".device-code").textContent = response.userCode;
  const link = requiredElement<HTMLAnchorElement>(".verification-link");
  link.href = response.verificationUri;
  deviceExpiresAt = Date.now() + response.expiresIn * 1_000;
  schedulePoll(response.deviceCode, response.interval);
}

function schedulePoll(deviceCode: string, interval: number): void {
  if (authPollTimer !== null) window.clearTimeout(authPollTimer);
  requiredElement<HTMLElement>(".device-status").textContent = "GitHubでの承認を待っています…";
  authPollTimer = window.setTimeout(async () => {
    if (Date.now() >= deviceExpiresAt) {
      requiredElement<HTMLElement>(".device-status").textContent =
        "コードの有効期限が切れました。もう一度接続してください。";
      return;
    }
    const response = await sendMessage<GithubAuthPollResponse>({
      type: "GITHUB_AUTH_POLL",
      deviceCode,
      interval,
    });
    if (!response.ok) {
      requiredElement<HTMLElement>(".device-status").textContent = response.error.message;
      return;
    }
    if (response.status === "authenticated") {
      setAuthState(true, response.login);
      showAuthFeedback("GitHubへ接続しました。", false);
      return;
    }
    schedulePoll(deviceCode, response.interval);
  }, interval * 1_000);
}

requiredElement<HTMLButtonElement>(".add-route-button").addEventListener("click", () =>
  routeList.append(createRouteRow()),
);
requiredElement<HTMLButtonElement>(".connect-button").addEventListener("click", () =>
  void startAuthentication(),
);
requiredElement<HTMLButtonElement>(".logout-button").addEventListener("click", async () => {
  const response = await sendMessage<{ ok: true }>({ type: "GITHUB_LOGOUT" });
  if (response.ok) {
    setAuthState(false);
    showAuthFeedback("GitHub接続を解除しました。", false);
  } else {
    showAuthFeedback(response.error.message, true);
  }
});
requiredElement<HTMLButtonElement>(".copy-code-button").addEventListener("click", async () => {
  const code = requiredElement<HTMLElement>(".device-code").textContent ?? "";
  try {
    await navigator.clipboard.writeText(code);
    requiredElement<HTMLElement>(".device-status").textContent = "コードをコピーしました。";
  } catch {
    requiredElement<HTMLElement>(".device-status").textContent =
      "コピーできませんでした。表示中のコードを選択してコピーしてください。";
  }
});

settingsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const settings = collectSettings();
    await setSettings(settings);
    showSaveStatus("設定を保存しました。", false);
  } catch (error) {
    showSaveStatus(error instanceof Error ? error.message : "設定を保存できませんでした。", true);
  }
});

void Promise.all([getSettings(), refreshAuthStatus()])
  .then(([settings]) => renderSettings(settings))
  .catch((error: unknown) => {
    renderSettings(createDefaultSettings());
    showSaveStatus(
      error instanceof Error ? error.message : "設定を読み込めませんでした。",
      true,
    );
  });
