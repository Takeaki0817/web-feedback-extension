import { ExtensionError } from "../shared/errors";
import { GITHUB_API_TIMEOUT_MS } from "../config";
import { OWNER_REPO_PATTERN } from "../shared/github-repository";

const GITHUB_API_BASE_URL = "https://api.github.com";
const GITHUB_API_VERSION = "2026-03-10";
const GITHUB_PAGE_SIZE = 100;
const GITHUB_MAX_PAGES = 100;

type GithubErrorBody = {
  message?: string;
};

export type RepositoryRef = {
  owner: string;
  repo: string;
};

export type GithubViewer = {
  login: string;
};

export type GithubRepository = {
  fullName: string;
  hasIssues: boolean;
  archived: boolean;
  canApplyLabels: boolean;
};

export type GithubIssue = {
  number: number;
  title: string;
  htmlUrl: string;
  apiUrl: string;
  body: string;
  labels: string[];
};

export function parseRepository(value: string): RepositoryRef {
  const match = OWNER_REPO_PATTERN.exec(value.trim());
  if (!match?.[1] || !match[2] || match[2].endsWith(".git")) {
    throw new ExtensionError(
      "REPOSITORY_INVALID",
      "送信先は owner/repository 形式で入力してください。",
    );
  }

  return { owner: match[1], repo: match[2] };
}

export function formatRepository(repository: RepositoryRef): string {
  return `${repository.owner}/${repository.repo}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function readGithubError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as GithubErrorBody;
    return typeof body.message === "string" ? body.message : `HTTP ${response.status}`;
  } catch {
    return `HTTP ${response.status}`;
  }
}

/**
 * 403 応答がレート制限（primary / secondary）かどうかを判定する。
 * primary: `x-ratelimit-remaining: 0`。
 * secondary: `retry-after` ヘッダ、または本文メッセージに "rate limit" を含む。
 * これらは権限不足と異なり時間をおけば回復するため retryable として扱う。
 */
function isRateLimited(response: Response, message: string): boolean {
  if (response.headers.get("retry-after") !== null) return true;
  if (response.headers.get("x-ratelimit-remaining") === "0") return true;
  return /rate limit/iu.test(message);
}

export class GithubApi {
  constructor(
    private readonly token: string,
    private readonly fetchImplementation: typeof fetch = fetch,
  ) {}

  private async request(path: string, init: RequestInit = {}): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImplementation.call(
        globalThis,
        `${GITHUB_API_BASE_URL}${path}`,
        {
          ...init,
          signal: init.signal ?? AbortSignal.timeout(GITHUB_API_TIMEOUT_MS),
          headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${this.token}`,
            "X-GitHub-Api-Version": GITHUB_API_VERSION,
            ...init.headers,
          },
        },
      );
    } catch (error) {
      throw new ExtensionError("GITHUB_API_ERROR", "GitHub APIへ接続できませんでした。", {
        retryable: true,
        cause: error,
      });
    }

    if (!response.ok) {
      const message = await readGithubError(response);
      if (response.status === 401) {
        throw new ExtensionError(
          "GITHUB_NOT_AUTHENTICATED",
          "GitHub認証の有効期限が切れました。設定画面から再認証してください。",
        );
      }
      if (response.status === 403 && isRateLimited(response, message)) {
        throw new ExtensionError(
          "GITHUB_API_ERROR",
          "GitHubのレート制限に達しました。しばらく待ってから再試行してください。",
          { retryable: true, cause: message },
        );
      }
      if (response.status === 403 || response.status === 404) {
        throw new ExtensionError(
          "GITHUB_PERMISSION_DENIED",
          "リポジトリへアクセスできません。送信先とGitHub権限を確認してください。",
          { cause: message },
        );
      }
      throw new ExtensionError("GITHUB_API_ERROR", `GitHub APIが失敗しました（${response.status}）。`, {
        retryable: response.status >= 500 || response.status === 429,
        cause: message,
      });
    }

    if (response.status === 204) {
      return null;
    }
    return response.json();
  }

  async getViewer(): Promise<GithubViewer> {
    const body = await this.request("/user");
    if (!isRecord(body) || typeof body.login !== "string") {
      throw new ExtensionError("GITHUB_API_ERROR", "GitHubアカウント情報を確認できませんでした。", {
        retryable: true,
      });
    }
    return { login: body.login };
  }

  async getRepository(repository: RepositoryRef): Promise<GithubRepository> {
    const body = await this.request(
      `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.repo)}`,
    );
    if (
      !isRecord(body) ||
      typeof body.full_name !== "string" ||
      typeof body.has_issues !== "boolean" ||
      typeof body.archived !== "boolean"
    ) {
      throw new ExtensionError("GITHUB_API_ERROR", "リポジトリ情報の形式が不正です。", {
        retryable: true,
      });
    }
    return {
      fullName: body.full_name,
      hasIssues: body.has_issues,
      archived: body.archived,
      canApplyLabels: isRecord(body.permissions) && body.permissions.push === true,
    };
  }

  async listLabels(repository: RepositoryRef): Promise<string[]> {
    const labels: string[] = [];
    for (let page = 1; page <= GITHUB_MAX_PAGES; page += 1) {
      const body = await this.request(
        `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.repo)}/labels?per_page=${GITHUB_PAGE_SIZE}&page=${page}`,
      );
      if (!Array.isArray(body)) {
        throw new ExtensionError("GITHUB_API_ERROR", "GitHubラベル情報の形式が不正です。", {
          retryable: true,
        });
      }
      labels.push(
        ...body.flatMap((label) =>
          isRecord(label) && typeof label.name === "string" ? [label.name] : [],
        ),
      );
      if (body.length < GITHUB_PAGE_SIZE) return labels;
    }

    throw new ExtensionError(
      "GITHUB_API_ERROR",
      "GitHubラベルをすべて確認できなかったため、処理を中止しました。",
      { retryable: true },
    );
  }

  async findIssueByOperationMarker(
    repository: RepositoryRef,
    operationMarker: string,
    creatorLogin: string,
  ): Promise<GithubIssue | null> {
    for (let page = 1; page <= GITHUB_MAX_PAGES; page += 1) {
      const query = new URLSearchParams({
        state: "all",
        creator: creatorLogin,
        sort: "created",
        direction: "desc",
        per_page: String(GITHUB_PAGE_SIZE),
        page: String(page),
      });
      const body = await this.request(
        `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.repo)}/issues?${query.toString()}`,
      );
      if (!Array.isArray(body)) {
        throw new ExtensionError("GITHUB_API_ERROR", "GitHub Issue一覧の形式が不正です。", {
          retryable: true,
        });
      }

      for (const candidate of body) {
        if (!isRecord(candidate)) continue;
        if (
          typeof candidate.html_url === "string" &&
          typeof candidate.body === "string" &&
          candidate.body.includes(operationMarker)
        ) {
          let issueUrl: URL;
          try {
            issueUrl = new URL(candidate.html_url);
          } catch {
            continue;
          }
          if (
            issueUrl.origin === "https://github.com" &&
            /^\/[^/]+\/[^/]+\/issues\/\d+$/u.test(issueUrl.pathname)
          ) {
            return parseIssueResponse(candidate);
          }
        }

      }

      if (body.length < GITHUB_PAGE_SIZE) return null;
    }

    throw new ExtensionError(
      "GITHUB_API_ERROR",
      "重複Issueの確認範囲が上限に達したため、Issue作成を中止しました。",
      { retryable: true },
    );
  }

  async getIssue(repository: RepositoryRef, issueNumber: number): Promise<GithubIssue> {
    const body = await this.request(
      `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.repo)}/issues/${issueNumber}`,
    );
    return parseIssueResponse(body);
  }

  async createIssue(
    repository: RepositoryRef,
    input: { title: string; body: string; labels: string[] },
  ): Promise<GithubIssue> {
    const body = await this.request(
      `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.repo)}/issues`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
    return parseIssueResponse(body);
  }

  async updateIssueBody(
    repository: RepositoryRef,
    issueNumber: number,
    body: string,
  ): Promise<GithubIssue> {
    return this.updateIssue(repository, issueNumber, { body });
  }

  async updateIssue(
    repository: RepositoryRef,
    issueNumber: number,
    input: { title?: string; body?: string },
  ): Promise<GithubIssue> {
    const response = await this.request(
      `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.repo)}/issues/${issueNumber}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
    return parseIssueResponse(response);
  }
}

function parseIssueResponse(value: unknown): GithubIssue {
  if (
    !isRecord(value) ||
    typeof value.number !== "number" ||
    typeof value.title !== "string" ||
    typeof value.html_url !== "string" ||
    typeof value.url !== "string" ||
    typeof value.body !== "string" ||
    !Array.isArray(value.labels)
  ) {
    throw new ExtensionError("GITHUB_API_ERROR", "GitHub Issue情報の形式が不正です。", {
      retryable: true,
    });
  }

  return {
    number: value.number,
    title: value.title,
    htmlUrl: value.html_url,
    apiUrl: value.url,
    body: value.body,
    labels: value.labels.flatMap((label) => {
      if (typeof label === "string") return [label];
      return isRecord(label) && typeof label.name === "string" ? [label.name] : [];
    }),
  };
}
